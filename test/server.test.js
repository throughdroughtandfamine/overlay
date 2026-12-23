const test = require('node:test');
const assert = require('node:assert');
const http = require('http');
const path = require('path');
const WebSocket = require('ws');
const { createServer, hostAllowed, originAllowed } = require('../src/main/server');
const { createHub } = require('../src/main/hub');

const SRC = path.join(__dirname, '..', 'src');

function get(port, urlPath, host) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port, path: urlPath, headers: host ? { host } : {} }, (res) => {
      let body = '';
      res.on('data', (d) => (body += d));
      res.on('end', () => resolve({ status: res.statusCode, body }));
    });
    req.on('error', reject);
  });
}

function connect(port, opts) {
  return new Promise((resolve) => {
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?role=overlay`, opts);
    const msgs = [];
    ws.on('message', (d) => msgs.push(JSON.parse(d)));
    ws.on('open', () => resolve({ ok: true, ws, msgs }));
    ws.on('unexpected-response', (req, res) => resolve({ ok: false, status: res.statusCode }));
    ws.on('error', () => resolve({ ok: false }));
  });
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('host and origin rules', () => {
  assert.ok(hostAllowed('127.0.0.1:8766', false));
  assert.ok(hostAllowed('localhost:8766', false));
  assert.ok(hostAllowed('[::1]:8766', false));
  assert.ok(!hostAllowed('evil.example:8766', false), 'DNS rebinding host');
  assert.ok(!hostAllowed('evil.example:8766', true), 'DNS rebinding host, LAN on');
  assert.ok(!hostAllowed('192.168.1.20:8766', false), 'LAN IP while LAN is off');
  assert.ok(hostAllowed('192.168.1.20:8766', true));
  assert.ok(originAllowed(undefined, '127.0.0.1:8766'));
  assert.ok(originAllowed('http://127.0.0.1:8766', '127.0.0.1:8766'));
  assert.ok(!originAllowed('https://evil.example', '127.0.0.1:8766'));
  assert.ok(!originAllowed('null', '127.0.0.1:8766'));
});

test('serves the overlay, blocks other files, binds to loopback', async () => {
  const hub = createHub({ readMotion: () => ({ dx: 0, dy: 0 }) });
  const server = createServer({ srcDir: SRC, hub, getConfigMessage: () => ({ t: 'config' }) });
  await server.start({ port: 0, lan: false });
  const { port } = server.status();
  try {
    const page = await get(port, '/');
    assert.strictEqual(page.status, 200);
    assert.match(page.body, /<html/i);
    assert.strictEqual((await get(port, '/shared/keys.js')).status, 200);
    assert.strictEqual((await get(port, '/main/server.js')).status, 404);
    assert.strictEqual((await get(port, '/overlay/../main/hub.js')).status, 404);
    assert.strictEqual((await get(port, '/', 'evil.example:' + port)).status, 403);
  } finally {
    await server.close();
  }
});

test('websocket: same-origin client gets config, state and input; web pages are refused', async () => {
  const hub = createHub({ readMotion: () => ({ dx: 0, dy: 0 }) });
  hub.setFilter(['w']);
  const server = createServer({ srcDir: SRC, hub, getConfigMessage: () => ({ t: 'config', v: 1 }) });
  await server.start({ port: 0, lan: false });
  const { port } = server.status();
  try {
    const evil = await connect(port, { origin: 'https://evil.example' });
    assert.strictEqual(evil.ok, false);
    const rebinding = await connect(port, { headers: { host: 'evil.example:' + port }, origin: 'http://evil.example:' + port });
    assert.strictEqual(rebinding.ok, false);

    const good = await connect(port, { origin: `http://127.0.0.1:${port}` });
    assert.ok(good.ok);
    good.ws.send(JSON.stringify({ t: 'hello', hz: 144 }));
    await wait(50);
    hub.key('w', true);
    hub.key('w', false);
    hub.key('x', true);
    await wait(50);
    assert.deepStrictEqual(good.msgs[0], { t: 'config', v: 1 });
    assert.deepStrictEqual(good.msgs[1], { t: 'state', down: [] });
    const keys = good.msgs.filter((m) => m.t === 'in').flatMap((m) => m.e);
    assert.deepStrictEqual(keys, ['+w', '-w']);

    // A config push (e.g. after un-hiding) is followed by who is held right now.
    hub.setFilter(['w', 'x']);
    good.msgs.length = 0;
    server.broadcastConfig();
    await wait(50);
    assert.deepStrictEqual(good.msgs, [{ t: 'config', v: 1 }, { t: 'state', down: ['x'] }]);
    good.ws.close();
  } finally {
    await server.close();
  }
});

test('background images: only stored names from the images folder, checked by content', async () => {
  const fs = require('fs');
  const os = require('os');
  const { saveImage, sniff } = require('../src/main/images');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-img-'));
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 7)]);
  assert.strictEqual(sniff(png), 'png');
  assert.strictEqual(sniff(Buffer.from('<svg onload=alert(1)>')), null);
  assert.throws(() => saveImage(dir, Buffer.from('GIF89a........')), /PNG, JPG or WebP/);
  assert.throws(() => saveImage(dir, Buffer.alloc(8 * 1024 * 1024 + 1)), /8 MB/);
  const name = saveImage(dir, png);
  assert.match(name, /^[a-f0-9]{16}\.png$/);
  assert.strictEqual(saveImage(dir, png), name, 'same image, same name');
  fs.writeFileSync(path.join(dir, 'notes.txt'), 'private');

  const hub = createHub({ readMotion: () => ({ dx: 0, dy: 0 }) });
  const server = createServer({ srcDir: SRC, imagesDir: dir, hub, getConfigMessage: () => ({ t: 'config' }) });
  await server.start({ port: 0, lan: false });
  const { port } = server.status();
  try {
    assert.strictEqual((await get(port, '/img/' + name)).status, 200);
    assert.strictEqual((await get(port, '/img/notes.txt')).status, 404);
    assert.strictEqual((await get(port, '/img/..%2Fnotes.txt')).status, 404);
    assert.strictEqual((await get(port, '/img/0000000000000000.png')).status, 404);
    assert.strictEqual((await get(port, '/img/' + name, 'evil.example:' + port)).status, 403);
  } finally {
    await server.close();
  }
});

test('a NUL in the path is refused, and an idle connection does not hold up a close', async () => {
  const hub = createHub({ readMotion: () => ({ dx: 0, dy: 0 }) });
  const server = createServer({ srcDir: SRC, hub, getConfigMessage: () => ({ t: 'config' }) });
  await server.start({ port: 0, lan: false });
  const { port } = server.status();
  assert.strictEqual((await get(port, '/overlay/%00')).status, 400);
  const idle = require('net').connect(port, '127.0.0.1'); // connected, never sends a request
  idle.on('error', () => {});
  await new Promise((r) => idle.on('connect', r));
  await wait(50);
  assert.ok(await Promise.race([server.close().then(() => true), wait(1500).then(() => false)]), 'closed');
  idle.destroy();
});

test('unused images go after a month; anything a config file mentions stays', () => {
  const fs = require('fs');
  const { pruneImages, saveImage } = require('../src/main/images');
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'gk-prune-'));
  const images = path.join(dir, 'images');
  fs.mkdirSync(images);
  const [used, backup, recent, old] = ['a', 'b', 'c', 'd'].map((c) => c.repeat(16) + '.png');
  const long = new Date(Date.now() - 40 * 24 * 3600 * 1000);
  for (const n of [used, backup, recent, old, 'mine.png']) {
    fs.writeFileSync(path.join(images, n), 'x');
    if (n !== recent) fs.utimesSync(path.join(images, n), long, long);
  }
  fs.writeFileSync(path.join(dir, 'config.json'), `{"image":"${used}"}`);
  fs.writeFileSync(path.join(dir, 'config.json.bad'), backup);
  pruneImages(images, dir);
  assert.deepStrictEqual(fs.readdirSync(images).sort(), [used, backup, recent, 'mine.png'].sort());

  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(60)]);
  const name = saveImage(images, png);
  fs.truncateSync(path.join(images, name), 10); // cut short by a crash
  saveImage(images, png);
  assert.strictEqual(fs.statSync(path.join(images, name)).size, png.length, 'picked again: repaired');
});
