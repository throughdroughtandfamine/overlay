// Global keyboard and mouse capture. Adapted from KeyCast src/listener.js
// (GPL-3.0-or-later, https://github.com/yzRobo/KeyCast), changed for GlassKeys in 2026-11.
// 'raw' (Windows): Raw Input, no hooks, mouse moves never reach JS. 'hook': uiohook fallback.

const path = require('path');

const EVENT_MOUSE_MOVED = 9;
const EVENT_MOUSE_DRAGGED = 10;
const WARP_JUMP_PX = 220;
const RAW_SCALE = 0.5; // raw counts run hotter than cursor pixels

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
const OEM_VKS = Object.keys(VK_NAMES).map(Number);
for (let i = 13; i <= 24; i++) VK_NAMES[0x7c + i - 13] = 'f' + i; // their scan codes differ from uiohook's
for (let c = 0x30; c <= 0x39; c++) VK_NAMES[c] = String.fromCharCode(c);
for (let c = 0x41; c <= 0x5a; c++) VK_NAMES[c] = String.fromCharCode(c + 32);

// Virtual keys for asking Windows whether a key is still down. Raw Input reports
// Ctrl, Shift and Alt without a side, so those go by name.
const SIDED_VK = { lshift: 0xa0, rshift: 0xa1, lctrl: 0xa2, rctrl: 0xa3, lalt: 0xa4, ralt: 0xa5 };
const BUTTON_VK = [0, 0x01, 0x02, 0x04, 0x05, 0x06];
const HELD_CHECK_MS = 250;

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
  try {
    const mod = require(path.join(__dirname, '..', '..', 'native', 'rawinput', 'prebuilt', `win32-${process.arch}`, 'rawinput.node'));
    return typeof mod.start === 'function' ? mod : null;
  } catch (err) {
    return null;
  }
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

  // Held keys, checked while any is down: a release inside a UAC prompt, the lock
  // screen or an admin window never reaches us, and the key would stay lit.
  const held = new Map(); // name -> { vk, seen }
  let heldTimer = null;
  const timers = deps.timers || { setInterval, clearInterval };

  function trackHeld(name, vk, down) {
    if (typeof rawInput.keyState !== 'function') return;
    if (!down) held.delete(name);
    else if (!held.has(name)) held.set(name, { vk, seen: rawInput.keyState(vk) === 1 });
    if (held.size && !heldTimer) {
      heldTimer = timers.setInterval(checkHeld, HELD_CHECK_MS);
      if (heldTimer && heldTimer.unref) heldTimer.unref();
    } else if (!held.size) stopHeld();
  }

  function stopHeld() {
    held.clear();
    if (heldTimer) timers.clearInterval(heldTimer);
    heldTimer = null;
  }

  function checkHeld() {
    for (const [name, k] of [...held]) {
      const state = rawInput.keyState(k.vk);
      if (state === 1) k.seen = true;
      // A remapper (PowerToys, AutoHotkey) can hide a key from Windows while it is
      // really held, so "up" only counts for keys Windows has shown as down.
      else if (state === -1 || k.seen) {
        held.delete(name);
        handlers.onKey(name, false);
      }
    }
    if (!held.size) stopHeld();
  }

  const getHook = () => (hook = hook || deps.hook || require('uiohook-napi'));

  function onWake(kind) {
    try {
      if (kind === 2) {
        for (const v of rawInput.drain()) {
          const e = decodeRaw(v);
          if (!e) continue;
          if (e.type === 'key') {
            trackHeld(e.name, SIDED_VK[e.name] || (((v >>> 24) & 0xf) === 2 ? BUTTON_VK[v & 0xff] : (v >>> 9) & 0xff), e.down);
            handlers.onKey(e.name, e.down);
          } else handlers.onWheel(e.dir);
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
      for (const name of [...held.keys()]) handlers.onKey(name, false);
      stopHeld();
      rawInput.stop();
    } else {
      const { uIOhook } = getHook();
      uIOhook.removeAllListeners();
      uIOhook.stop();
    }
    mode = 'off';
  }

  // What the punctuation keys say in the user's keyboard layout (ü, ö, ñ…).
  function keyLabels() {
    const out = {};
    if (mode !== 'raw' || typeof rawInput.keyChar !== 'function') return out;
    for (const vk of OEM_VKS) {
      const c = rawInput.keyChar(vk);
      if (c > 32) out[VK_NAMES[vk]] = String.fromCharCode(c).toUpperCase();
    }
    return out;
  }

  return {
    start, stop, setMotion, readMotion, keyLabels,
    captureMode: () => mode,
    motionSource: () => motion
  };
}

module.exports = { createInput, decodeRaw, KEYCODES, loadRawInput };
