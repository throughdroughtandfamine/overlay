const test = require('node:test');
const assert = require('node:assert');
const { decodeRaw, KEYCODES, createInput } = require('../src/main/input');
const fs = require('fs');

// uiohook's key table, read from its source (loading the module needs a display).
function uiohookKeys() {
  const src = fs.readFileSync(require.resolve('uiohook-napi/dist/index.js'), 'utf8');
  const body = src.slice(src.indexOf('exports.UiohookKey = {') + 'exports.UiohookKey = '.length);
  return Function('return ' + body.slice(0, body.indexOf('};') + 1))();
}
const UiohookKey = uiohookKeys();
const GKKeys = require('../src/shared/keys');

// Pack an event the way native/rawinput.c does.
const key = (sc, vk, down, e0 = false) => (sc | (e0 ? 0x100 : 0) | (vk << 9) | (down ? 1 << 17 : 0) | (1 << 24)) >>> 0;
const btn = (b, down) => (b | (down ? 1 << 17 : 0) | (2 << 24)) >>> 0;
const wheel = (up) => ((up ? 1 : 2) | (1 << 17) | (3 << 24)) >>> 0;

test('raw keyboard events decode to the same names as the hook path', () => {
  const cases = [
    [key(0x11, 0x57, true), 'w', true],
    [key(0x11, 0x57, false), 'w', false],
    [key(0x10, 0x41, true), 'a', true], // AZERTY: physical Q position labelled A
    [key(0x2a, 0x10, true), 'lshift', true],
    [key(0x36, 0x10, true), 'rshift', true],
    [key(0x1d, 0x11, true), 'lctrl', true],
    [key(0x1d, 0x11, true, true), 'rctrl', true],
    [key(0x38, 0x12, true, true), 'ralt', true],
    [key(0x39, 0x20, true), 'space', true],
    [key(0x0f, 0x09, true), 'tab', true],
    [key(0x48, 0x26, true, true), 'up', true],
    [key(0x48, 0x26, true), 'numpad8', true], // numpad 8 with NumLock off
    [key(0x1c, 0x0d, true, true), 'numpadenter', true],
    [key(0x1c, 0x0d, true), 'enter', true],
    [key(0x5b, 0x5b, true, true), 'lmeta', true],
    [key(0x27, 0xba, true), 'semicolon', true],
    [key(0x64, 0x7c, true), 'f13', true],
    [key(0x76, 0x87, true), 'f24', true],
    [key(0x02, 0x31, true), '1', true]
  ];
  for (const [v, name, down] of cases) {
    assert.deepStrictEqual(decodeRaw(v), { type: 'key', name, down }, name);
  }
});

test('raw mouse buttons and wheel decode', () => {
  assert.deepStrictEqual(decodeRaw(btn(1, true)), { type: 'key', name: 'm1', down: true });
  assert.deepStrictEqual(decodeRaw(btn(5, false)), { type: 'key', name: 'm5', down: false });
  assert.deepStrictEqual(decodeRaw(wheel(true)), { type: 'wheel', dir: 'up' });
  assert.deepStrictEqual(decodeRaw(wheel(false)), { type: 'wheel', dir: 'down' });
  assert.strictEqual(decodeRaw(0), null);
});

test('every uiohook key code has a name, and every name is known to the editor', () => {
  for (const [prop, code] of Object.entries(UiohookKey)) {
    assert.ok(KEYCODES[code], `${prop} (${code}) is mapped`);
    assert.ok(GKKeys.KNOWN.includes(KEYCODES[code]), `${KEYCODES[code]} is listed in KNOWN`);
  }
});

test('raw capture mode never loads uiohook and forwards drained events', () => {
  let wake = null;
  const queue = [];
  const fake = {
    start(cb, keys) { wake = cb; return keys === true; },
    stop() {},
    setMotion() {},
    getDelta: () => ({ dx: 4, dy: -2 }),
    drain() { return queue.splice(0); }
  };
  const got = [];
  const input = createInput({
    onKey: (n, d) => got.push((d ? '+' : '-') + n),
    onWheel: (d) => got.push('*' + d),
    onMotion: () => got.push('motion')
  }, { rawInput: fake, hook: { get uIOhook() { throw new Error('uiohook must not load'); } } });
  input.start();
  assert.strictEqual(input.captureMode(), 'raw');
  queue.push(key(0x11, 0x57, true), key(0x11, 0x57, false), btn(2, true), wheel(false));
  wake(2);
  wake(1);
  input.setMotion(true);
  assert.deepStrictEqual(got, ['+w', '-w', '+m2', '*down', 'motion']);
  assert.deepStrictEqual(input.readMotion(), { dx: 2, dy: -1 });
});

test('a release Windows never delivered still lets go of the key', () => {
  const queue = [];
  const down = new Set();
  let secure = false;
  let wake, tick = null;
  const fake = {
    start(cb) { wake = cb; return true; },
    stop() {}, setMotion() {}, getDelta: () => ({ dx: 0, dy: 0 }),
    drain: () => queue.splice(0),
    keyState: (vk) => (secure ? -1 : down.has(vk) ? 1 : 0),
    keyChar: (vk) => (vk === 0xba ? 0xfc : vk === 0xbb ? 0 : 0x2c)
  };
  const got = [];
  const timers = { setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = null; } };
  const input = createInput({ onKey: (n, d) => got.push((d ? '+' : '-') + n), onWheel() {}, onMotion() {} }, { rawInput: fake, timers });
  input.start();
  const send = (...ev) => { queue.push(...ev); wake(2); };
  assert.strictEqual(tick, null, 'no timer while nothing is held');

  send(key(0x11, 0x57, true), key(0x1d, 0x11, true, true), btn(5, true));
  down.add(0x57).add(0xa3).add(0x06); // right Ctrl and M5 by their own virtual keys
  tick();
  assert.deepStrictEqual(got.splice(0), ['+w', '+rctrl', '+m5'], 'held keys stay down');
  down.clear(); // released inside an admin window
  tick();
  assert.deepStrictEqual(got.splice(0), ['-w', '-rctrl', '-m5']);
  assert.strictEqual(tick, null, 'timer stops with the last key');

  send(key(0x3a, 0x14, true)); // Caps Lock remapped: Windows never shows it down
  tick();
  assert.deepStrictEqual(got.splice(0), ['+capslock'], 'a remapped key is not let go');
  secure = true; // Win+L or UAC
  tick();
  assert.deepStrictEqual(got.splice(0), ['-capslock']);
  assert.strictEqual(tick, null);

  assert.strictEqual(input.keyLabels().semicolon, 'Ü');
  assert.strictEqual(input.keyLabels().equal, undefined);
  input.stop();
});

test('compatibility mode uses hooks even when raw input exists', () => {
  let started = false;
  const hook = { uIOhook: { on() {}, off() {}, start() { started = true; }, stop() {}, removeAllListeners() {} } };
  const fake = { start: () => true, stop() {}, drain: () => [], setMotion() {}, getDelta: () => ({ dx: 0, dy: 0 }) };
  const input = createInput({ onKey() {}, onWheel() {}, onMotion() {} }, { rawInput: fake, hook, capture: 'hook' });
  input.start();
  assert.ok(started);
  assert.strictEqual(input.captureMode(), 'hook');
});

test('movement keeps flowing when the mouse moved before any overlay connected', async () => {
  const { createHub } = require('../src/main/hub');
  // Faithful fake of native/rawinput: wakes JS once, re-arms only on getDelta().
  let armed = true;
  let dx = 0;
  let wake;
  const raw = {
    start(cb) { wake = cb; return true; },
    setMotion() {},
    stop() {},
    drain: () => [],
    getDelta() { const d = { dx, dy: 0 }; dx = 0; armed = true; return d; }
  };
  const move = (x) => {
    dx += x;
    if (armed) {
      armed = false;
      wake(1);
    }
  };
  let input;
  const hub = createHub({ readMotion: () => input.readMotion() });
  hub.setFilter(['w']);
  input = createInput({ onKey: hub.key, onWheel: hub.wheel, onMotion: hub.motion }, { rawInput: raw });
  input.start();
  input.setMotion(true);
  move(10); // before OBS / the overlay window connects
  const got = [];
  const c = hub.addClient((m) => got.push(m));
  move(10);
  await new Promise((r) => setTimeout(r, 50));
  move(10);
  await new Promise((r) => setTimeout(r, 50));
  c.close();
  assert.ok(got.some((m) => m.m), 'overlay received movement');
});
