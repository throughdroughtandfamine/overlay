const test = require('node:test');
const assert = require('node:assert');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const u = require('../src/main/updater');
const { update } = require('../src/main/update-worker');
const pkg = require('../package.json');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'gk-upd-'));
const hex = (b) => crypto.createHash('sha256').update(b).digest('hex');
const EXE = Buffer.from('pretend installer');

// A stand-in for GitHub; counts downloads.
async function github({ tag = 'v2.0.0', digest = 'sha256:' + hex(EXE), url } = {}) {
  const hits = { exe: 0 };
  const server = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${server.address().port}/`;
    if (req.url === '/api') return res.end(JSON.stringify({ tag_name: tag, assets: [{ name: 'GlassKeys-Setup.exe', digest, browser_download_url: url || base + 'dl/x.exe' }] }));
    hits.exe++;
    res.end(EXE);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}/`;
  const run = async (dir, version = '1.0.0', canInstall = true) => {
    const states = [];
    await update({ dir, version, canInstall, api: base + 'api', files: base + 'dl/', report: (s) => states.push(s) });
    return states;
  };
  return { run, hits, close: () => (server.closeAllConnections(), server.close()) };
}

test('versions compare as numbers; anything else is never newer', () => {
  assert.ok(u.newer('0.14.0', '0.9.9'));
  assert.ok(!u.newer('0.14.0', '0.14.0'));
  assert.ok(!u.newer('0.13.9', '0.14.0'));
  for (const bad of ['latest', '', '1.2', '../../1.0.0', '1.0.0-beta']) assert.ok(!u.newer(bad, '0.0.1'), bad);
});

test('a new version is downloaded once and kept', async () => {
  const gh = await github();
  const dir = tmp();
  try {
    assert.deepStrictEqual(await gh.run(dir), [{ state: 'downloading', version: '2.0.0' }, { state: 'ready', version: '2.0.0' }]);
    assert.deepStrictEqual(fs.readFileSync(u.setupFile(dir, '2.0.0')), EXE);
    assert.deepStrictEqual(await gh.run(dir), [{ state: 'ready', version: '2.0.0' }]);
    assert.strictEqual(gh.hits.exe, 1);
    assert.deepStrictEqual(await gh.run(dir, '2.0.0'), [{ state: 'current' }]);
  } finally {
    gh.close();
  }
});

test('a download that does not match its checksum is thrown away', async () => {
  const gh = await github({ digest: 'sha256:' + hex('something else') });
  const dir = tmp();
  try {
    await assert.rejects(gh.run(dir), /checksum/);
    assert.strictEqual(u.readPending(dir), null);
    assert.deepStrictEqual(fs.readdirSync(u.folder(dir)), []);
  } finally {
    gh.close();
  }
});

test('no checksum, a foreign address or a portable copy: only says there is a version', async () => {
  for (const [opts, can] of [[{ digest: null }, true], [{ url: 'http://example.com/x.exe' }, true], [{}, false]]) {
    const gh = await github(opts);
    try {
      assert.deepStrictEqual(await gh.run(tmp(), '1.0.0', can), [{ state: 'available', version: '2.0.0' }]);
      assert.strictEqual(gh.hits.exe, 0);
    } finally {
      gh.close();
    }
  }
});

function make(updates, version = '1.0.0', dir = tmp()) {
  const runs = [];
  const up = u.createUpdater({ dir, version, enabled: () => updates === 'on', onChange() {}, worker: (d, v, cb) => (runs.push(cb), { kill() {} }) });
  return { up, runs, dir };
}

test('nothing is requested unless updates are on', () => {
  for (const mode of ['ask', 'off']) {
    const { up, runs } = make(mode);
    up.opened();
    assert.strictEqual(runs.length, 0);
  }
  const { up, runs } = make('on');
  up.opened();
  up.opened(); // settings opened again soon after
  assert.strictEqual(runs.length, 1);
  up.stop();
});

test('a worker that dies reports an error and frees the next check', () => {
  const { up, runs } = make('off');
  up.check();
  runs[0](null);
  assert.strictEqual(up.status().state, 'error');
  up.check();
  assert.strictEqual(runs.length, 2);
});

test('a download already tried waits for a click; an installed one is cleaned up', () => {
  const dir = tmp();
  fs.mkdirSync(u.folder(dir));
  u.writePending(dir, { version: '2.0.0', sha256: hex(EXE), tried: true });
  assert.deepStrictEqual(make('on', '1.0.0', dir).up.status(), { state: 'failed', version: '2.0.0' });
  assert.strictEqual(make('on', '2.0.0', dir).up.status().state, 'idle');
  assert.ok(!fs.existsSync(u.folder(dir)));
});

test('the all-users check looks at the key the installer writes', () => {
  const { UUID } = require('builder-util-runtime');
  assert.strictEqual(u.APP_GUID, UUID.v5(pkg.build.appId, UUID.parse('50e065bc-3134-11e6-9bab-38c9862bdaf3')));
  assert.strictEqual(pkg.build.nsis.guid, undefined);
});
