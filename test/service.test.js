const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createCore } = require('../src/main/core');
const { createService } = require('../src/main/service');
const { defaultConfig } = require('../src/main/defaults');
const rpc = require('../src/main/rpc');

async function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-svc-'));
  const c = defaultConfig();
  c.server.port = 20000 + Math.floor(Math.random() * 2000);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  const core = createCore({ configDir: dir });
  await core.start({ withInput: false });
  const launches = [];
  const menus = [];
  const service = createService({ core, launchUi: (o) => launches.push(o), quit: () => {} });
  service.setShell({ menu: (m) => menus.push(m), hotkeys: () => {}, stop() {} });
  service.start();
  return { core, service, launches, menus };
}

test('settings start a UI process; the tray toggles the on-screen window', async () => {
  const { core, service, launches } = await setup();
  try {
    assert.strictEqual(launches.length, 0); // OBS mode: no UI at all
    service.onShell({ type: 'click' });
    assert.deepStrictEqual(launches, [{ settings: true, gpu: false }]);
    const [svcPeer, uiPeer] = rpc.localPair();
    const states = [];
    uiPeer.on('state', (s) => states.push(s));
    const opened = new Promise((r) => uiPeer.on('settings', r));
    service.attachUi(svcPeer);
    await opened;
    service.onShell({ type: 'menu', id: 3 }); // On-screen overlay
    assert.strictEqual(core.store.get().overlayWindow.enabled, true);
    await new Promise((r) => setTimeout(r, 20));
    assert.strictEqual(states[states.length - 1].config.overlayWindow.enabled, true);
    // UI process saves through RPC
    const c = JSON.parse(JSON.stringify(states[states.length - 1].config));
    c.profiles.Default.theme = 'frost';
    await uiPeer.request('save', c);
    assert.strictEqual(core.store.get().profiles.Default.theme, 'frost');
  } finally {
    await core.stop();
  }
});

test('the UI process is restarted if it dies while the on-screen window is wanted', async () => {
  const { core, service, launches } = await setup();
  try {
    const c = JSON.parse(JSON.stringify(core.store.get()));
    c.overlayWindow.enabled = true;
    core.save(c);
    assert.strictEqual(launches.length, 1);
    const [svcPeer] = rpc.localPair();
    service.attachUi(svcPeer);
    svcPeer.close(); // crash
    await new Promise((r) => setTimeout(r, 400));
    assert.strictEqual(launches.length, 2);
  } finally {
    await core.stop();
  }
});

test('profile pick from the tray menu', async () => {
  const { core, service, menus } = await setup();
  try {
    const c = JSON.parse(JSON.stringify(core.store.get()));
    c.profiles.Second = JSON.parse(JSON.stringify(c.profiles.Default));
    core.save(c);
    const sub = menus[menus.length - 1].find((m) => m.label === 'Profile').submenu;
    service.onShell({ type: 'menu', id: sub.find((s) => s.label === 'Second').id });
    assert.strictEqual(core.store.get().activeProfile, 'Second');
  } finally {
    await core.stop();
  }
});

test('next-profile hotkey goes round; a hotkey another app holds is reported', async () => {
  const { core, service } = await setup();
  try {
    const c = JSON.parse(JSON.stringify(core.store.get()));
    c.profiles.Second = JSON.parse(JSON.stringify(c.profiles.Default));
    core.save(c);
    service.onShell({ type: 'hotkey', id: 3 });
    assert.strictEqual(core.store.get().activeProfile, 'Second');
    service.onShell({ type: 'hotkey', id: 3 });
    assert.strictEqual(core.store.get().activeProfile, 'Default');
    const [svcPeer, uiPeer] = rpc.localPair();
    let last;
    uiPeer.on('state', (s) => (last = s));
    service.attachUi(svcPeer);
    service.onShell({ type: 'taken', id: 2 });
    await new Promise((r) => setTimeout(r, 20));
    assert.deepStrictEqual(last.status.taken, ['toggleOverlay']);
  } finally {
    await core.stop();
  }
});

test('an OBS source can stay on one profile, and gets only that layout\'s keys', async () => {
  const { core } = await setup();
  const WebSocket = require('ws');
  try {
    const c = JSON.parse(JSON.stringify(core.store.get()));
    c.profiles.Second = JSON.parse(JSON.stringify(c.profiles.Default));
    c.profiles.Second.layout.keys = [{ label: 'P', codes: ['p'], x: 0, y: 0, w: 1, h: 1 }];
    core.save(c);
    const open = async (q) => {
      const msgs = [];
      const ws = new WebSocket(`ws://127.0.0.1:${core.server.status().port}/${q}`);
      ws.on('message', (m) => msgs.push(JSON.parse(m)));
      await new Promise((r) => ws.on('open', r));
      return { ws, msgs };
    };
    const active = await open('');
    const pinned = await open('?profile=Second');
    const gone = await open('?profile=constructor');
    await new Promise((r) => setTimeout(r, 50));
    for (const k of ['w', 'p', 'z']) core.hub.key(k, true);
    await new Promise((r) => setTimeout(r, 60));
    const keys = (s) => s.msgs.flatMap((m) => m.e || []);
    assert.strictEqual(pinned.msgs[0].name, 'Second');
    assert.strictEqual(gone.msgs[0].name, 'Default');
    assert.deepStrictEqual([keys(active), keys(pinned)], [['+w'], ['+p']]);
    core.setHidden(true);
    await new Promise((r) => setTimeout(r, 60));
    core.hub.key('p', false);
    await new Promise((r) => setTimeout(r, 60));
    assert.deepStrictEqual(keys(pinned), ['+p']); // hidden: nothing is forwarded to anyone
    for (const s of [active, pinned, gone]) s.ws.close();
  } finally {
    await core.stop();
  }
});
