const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const rpc = require('../src/main/rpc');
const { parseAccelerator } = require('../src/main/accel');
const { serialize } = require('../src/main/shell-native');

test('local pair: requests, errors and events', async () => {
  const [a, b] = rpc.localPair();
  b.handle({ add: (x, y) => x + y, boom: () => { throw new Error('nope'); } });
  assert.strictEqual(await a.request('add', 2, 3), 5);
  await assert.rejects(a.request('boom'), /nope/);
  await assert.rejects(a.request('missing'), /unknown method/);
  const got = new Promise((r) => b.on('state', r));
  a.emit('state', { x: 1 });
  assert.deepStrictEqual(await got, { x: 1 });
});

test('an event sent before anyone listens is delivered on subscribe', async () => {
  const [a, b] = rpc.localPair();
  a.emit('state', 1);
  a.emit('state', 2);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  const got = await new Promise((r) => b.on('state', r));
  assert.strictEqual(got, 2); // only the latest
});

test('socket: only a client with the token gets through', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-rpc-'));
  const peers = [];
  const server = await rpc.listen(dir, (peer, role) => {
    peers.push(role);
    peer.handle({ ping: () => 'pong' });
  });
  try {
    const p = await rpc.connect(dir, 'ui');
    assert.ok(p);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(await p.request('ping'), 'pong');
    assert.deepStrictEqual(peers, ['ui']);
    p.close();
    fs.writeFileSync(path.join(dir, '.glasskeys-token'), 'wrong');
    assert.strictEqual(await rpc.connect(dir, 'ui'), null);
  } finally {
    server.close();
  }
});

test('accelerators map to RegisterHotKey modifiers and virtual keys', () => {
  assert.deepStrictEqual(parseAccelerator('CommandOrControl+Alt+Shift+E'), { mods: 7, vk: 0x45 });
  assert.deepStrictEqual(parseAccelerator('Super+F12'), { mods: 8, vk: 0x7b });
  assert.deepStrictEqual(parseAccelerator('Ctrl+num5'), { mods: 2, vk: 0x65 });
  assert.deepStrictEqual(parseAccelerator('Alt+Return'), { mods: 1, vk: 0x0d });
  assert.deepStrictEqual(parseAccelerator('Shift+/'), { mods: 4, vk: 0xbf });
  assert.strictEqual(parseAccelerator(''), null);
  assert.strictEqual(parseAccelerator('Ctrl+Alt'), null);
  assert.strictEqual(parseAccelerator('Ctrl+A+B'), null);
  assert.strictEqual(parseAccelerator('Ctrl+Nope'), null);
});

test('tray menu serializes for the native menu', () => {
  const lines = serialize([
    { id: 0, label: 'GlassKeys', enabled: false },
    { label: 'Profile', submenu: [{ id: 100, label: 'A\tb', radio: true, checked: true }] },
    { type: 'separator' },
    { id: 1, label: 'Settings…', bold: true }
  ]);
  assert.deepStrictEqual(lines, ['d\t0\tGlassKeys', '>\t0\tProfile', 'cr\t100\tA b', '<\t0\t', '-\t0\t', 'b\t1\tSettings…']);
});
