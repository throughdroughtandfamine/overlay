// input.js - global keyboard/mouse capture.
//
// Adapted from KeyCast src/listener.js (GPL-3.0-or-later,
// https://github.com/yzRobo/KeyCast). Changes for GlassKeys, 2026-11: events go
// to a per-frame batcher (hub.js); on Windows keys, buttons, wheel and motion
// come from Raw Input (native/rawinput) with no hooks at all; uiohook is the
// fallback ("compatibility" capture and non-Windows); foreground lookup.
//
// Two capture modes:
//   raw   Windows Raw Input for everything. Passive: nothing is inserted into
//         the system input path (no low-level hooks, no added input latency),
//         and mouse moves never cross into JavaScript (summed natively, read
//         once per overlay frame).
//   hook  uiohook-napi low-level hooks (works everywhere; every mouse move is
//         delivered to JS). Motion still uses Raw Input when available.
//
// PRIVACY: every event becomes a short name handed to the hub, which forwards
// it to local overlay clients within one frame and drops it. Nothing here is
// stored, logged, or written anywhere. The hook motion path keeps exactly one
// previous cursor position (needed for a delta), overwritten on every event.

const path = require('path');

const EVENT_MOUSE_MOVED = 9;
const EVENT_MOUSE_DRAGGED = 10;
const WARP_JUMP_PX = 220;
const RAW_SCALE = 0.5; // raw counts run hotter than cursor pixels

// libuiohook key codes (scan-code based) -> GlassKeys names.
const KEYCODES = {
  1: 'escape', 2: '1', 3: '2', 4: '3', 5: '4', 6: '5', 7: '6', 8: '7', 9: '8', 10: '9', 11: '0', 12: 'minus', 13: 'equal',
  14: 'backspace', 15: 'tab', 16: 'q', 17: 'w', 18: 'e', 19: 'r', 20: 't', 21: 'y', 22: 'u', 23: 'i', 24: 'o', 25: 'p',
  26: 'bracketleft', 27: 'bracketright', 28: 'enter', 29: 'lctrl', 30: 'a', 31: 's', 32: 'd', 33: 'f', 34: 'g', 35: 'h',
  36: 'j', 37: 'k', 38: 'l', 39: 'semicolon', 40: 'quote', 41: 'backquote', 42: 'lshift', 43: 'backslash', 44: 'z', 45: 'x',
  46: 'c', 47: 'v', 48: 'b', 49: 'n', 50: 'm', 51: 'comma', 52: 'period', 53: 'slash', 54: 'rshift', 55: 'numpadmultiply',
  56: 'lalt', 57: 'space', 58: 'capslock', 59: 'f1', 60: 'f2', 61: 'f3', 62: 'f4', 63: 'f5', 64: 'f6', 65: 'f7', 66: 'f8',
  67: 'f9', 68: 'f10', 69: 'numlock', 70: 'scrolllock', 71: 'numpad7', 72: 'numpad8', 73: 'numpad9', 74: 'numpadsubtract',
  75: 'numpad4', 76: 'numpad5', 77: 'numpad6', 78: 'numpadadd', 79: 'numpad1', 80: 'numpad2', 81: 'numpad3', 82: 'numpad0',
  83: 'numpaddecimal', 87: 'f11', 88: 'f12', 91: 'f13', 92: 'f14', 93: 'f15', 99: 'f16', 100: 'f17', 101: 'f18', 102: 'f19',
  103: 'f20', 104: 'f21', 105: 'f22', 106: 'f23', 107: 'f24',
  3612: 'numpadenter', 3613: 'rctrl', 3637: 'numpaddivide', 3639: 'printscreen', 3640: 'ralt', 3655: 'home', 3657: 'pageup',
  3663: 'end', 3665: 'pagedown', 3666: 'insert', 3667: 'delete', 3675: 'lmeta', 3676: 'rmeta',
  57416: 'up', 57419: 'left', 57421: 'right', 57424: 'down',
  60999: 'numpad7', 61000: 'numpad8', 61001: 'numpad9', 61003: 'numpad4', 61005: 'numpad6', 61007: 'numpad1',
  61008: 'numpad2', 61009: 'numpad3', 61010: 'numpad0', 61011: 'numpaddecimal'
};
const BUTTONS = { 1: 'm1', 2: 'm2', 3: 'm3', 4: 'm4', 5: 'm5' };

// Layout-aware names for character keys (Windows virtual keys), like uiohook:
// on AZERTY the key labelled A reports "a".
const VK_NAMES = {
  0xba: 'semicolon', 0xbb: 'equal', 0xbc: 'comma', 0xbd: 'minus', 0xbe: 'period', 0xbf: 'slash', 0xc0: 'backquote',
  0xdb: 'bracketleft', 0xdc: 'backslash', 0xdd: 'bracketright', 0xde: 'quote'
};
for (let c = 0x30; c <= 0x39; c++) VK_NAMES[c] = String.fromCharCode(c);
for (let c = 0x41; c <= 0x5a; c++) VK_NAMES[c] = String.fromCharCode(c + 32);

// Raw scan code (+0x100 for the E0 prefix) -> libuiohook key code.
function scanToKeycode(code) {
  const sc = code & 0xff;
  if (code & 0x100) return [0x48, 0x4b, 0x4d, 0x50].includes(sc) ? 0xe000 | sc : 0x0e00 | sc;
  return sc;
}

// Decode one packed event from the native queue (see rawinput.c).
function decodeRaw(v) {
  const kind = (v >>> 24) & 0xf;
  const down = (v & (1 << 17)) !== 0;
  if (kind === 1) {
    const vk = (v >>> 9) & 0xff;
    const name = VK_NAMES[vk] || KEYCODES[scanToKeycode(v & 0x1ff)];
    return name ? { type: 'key', name, down } : null;
  }
  if (kind === 2) return BUTTONS[v & 0xff] ? { type: 'key', name: BUTTONS[v & 0xff], down } : null;
  if (kind === 3) return { type: 'wheel', dir: (v & 0xff) === 1 ? 'up' : 'down' };
  return null;
}

function loadRawInput() {
  if (process.platform !== 'win32' || process.env.GLASSKEYS_NO_RAWINPUT) return null;
  const dir = path.join(__dirname, '..', '..', 'native', 'rawinput');
  for (const file of [path.join(dir, 'build', 'Release', 'rawinput.node'),
                      path.join(dir, 'prebuilt', `win32-${process.arch}`, 'rawinput.node')]) {
    try {
      const mod = require(file);
      if (typeof mod.start === 'function') return mod;
    } catch (err) { /* try the next one */ }
  }
  return null;
}

// handlers: { onKey(name, down), onWheel('up'|'down'), onMotion() }
// options.capture: 'auto' (raw input on Windows when available) | 'hook'
function createInput(handlers, deps = {}) {
  const rawInput = deps.rawInput !== undefined ? deps.rawInput : loadRawInput();
  const wantRaw = (deps.capture || 'auto') !== 'hook' && rawInput && typeof rawInput.drain === 'function';
  let hook = null; // uiohook, loaded only when needed
  let mode = 'off'; // 'raw' | 'hook'
  let motion = 'off'; // 'raw' | 'hook' | 'off'
  let lastX = null, lastY = null, accX = 0, accY = 0;

  const getHook = () => (hook = hook || deps.hook || require('uiohook-napi'));

  function onWake(kind) {
    try {
      if (kind === 2) {
        for (const v of rawInput.drain()) {
          const e = decodeRaw(v);
          if (!e) continue;
          if (e.type === 'key') handlers.onKey(e.name, e.down);
          else handlers.onWheel(e.dir);
        }
      } else {
        handlers.onMotion();
      }
    } catch (err) {
      // never let an exception escape into the native callback
    }
  }

  const onKeyDown = (e) => { const n = KEYCODES[e.keycode]; if (n) handlers.onKey(n, true); };
  const onKeyUp = (e) => { const n = KEYCODES[e.keycode]; if (n) handlers.onKey(n, false); };
  const onMouseDown = (e) => { const n = BUTTONS[e.button]; if (n) handlers.onKey(n, true); };
  const onMouseUp = (e) => { const n = BUTTONS[e.button]; if (n) handlers.onKey(n, false); };
  const onWheel = (e) => {
    if (e.direction === 4) return; // vertical only; positive rotation = down
    handlers.onWheel(e.rotation > 0 ? 'down' : 'up');
  };
  const onHookMove = (e) => {
    if (!e || (e.type !== EVENT_MOUSE_MOVED && e.type !== EVENT_MOUSE_DRAGGED)) return;
    if (lastX === null) { lastX = e.x; lastY = e.y; return; }
    const dx = e.x - lastX, dy = e.y - lastY;
    lastX = e.x; lastY = e.y;
    if (Math.abs(dx) > WARP_JUMP_PX || Math.abs(dy) > WARP_JUMP_PX) return;
    accX += dx; accY += dy;
    handlers.onMotion();
  };

  function start() {
    if (mode !== 'off') return;
    if (wantRaw && rawInput.start(onWake, true)) {
      mode = 'raw';
      rawInput.setMotion(false);
      return;
    }
    const { uIOhook } = getHook();
    uIOhook.on('keydown', onKeyDown);
    uIOhook.on('keyup', onKeyUp);
    uIOhook.on('mousedown', onMouseDown);
    uIOhook.on('mouseup', onMouseUp);
    uIOhook.on('wheel', onWheel);
    uIOhook.start();
    mode = 'hook';
  }

  // Motion capture runs only while a profile shows the indicator.
  function setMotion(enabled) {
    const want = Boolean(enabled) && mode !== 'off';
    if (want === (motion !== 'off')) return;
    if (mode === 'raw') {
      rawInput.setMotion(want);
      motion = want ? 'raw' : 'off';
      return;
    }
    if (want) {
      if (rawInput && rawInput.start(onWake, false)) {
        if (rawInput.setMotion) rawInput.setMotion(true);
        motion = 'raw';
      } else {
        getHook().uIOhook.on('input', onHookMove);
        motion = 'hook';
      }
      return;
    }
    if (motion === 'raw') rawInput.stop();
    else getHook().uIOhook.off('input', onHookMove);
    lastX = lastY = null;
    accX = accY = 0;
    motion = 'off';
  }

  function readMotion() {
    if (motion === 'raw') {
      const d = rawInput.getDelta();
      return { dx: d.dx * RAW_SCALE, dy: d.dy * RAW_SCALE };
    }
    const d = { dx: accX, dy: accY };
    accX = accY = 0;
    return d;
  }

  function stop() {
    if (mode === 'off') return;
    setMotion(false);
    if (mode === 'raw') {
      rawInput.stop();
    } else {
      const { uIOhook } = getHook();
      uIOhook.removeAllListeners();
      uIOhook.stop();
    }
    mode = 'off';
  }

  return {
    start, stop, setMotion, readMotion,
    foregroundProcess: () => (rawInput && rawInput.foregroundProcess ? rawInput.foregroundProcess() : null),
    hasForeground: Boolean(rawInput && rawInput.foregroundProcess),
    captureMode: () => mode,
    motionSource: () => motion
  };
}

module.exports = { createInput, decodeRaw, scanToKeycode, KEYCODES };
