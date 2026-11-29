// input.js - global keyboard/mouse capture.
//
// Adapted from KeyCast src/listener.js (GPL-3.0-or-later,
// https://github.com/yzRobo/KeyCast). Changes for GlassKeys, 2026-11: events go
// to a per-frame batcher (hub.js) instead of being broadcast one by one,
// sided modifier names, wake-on-motion for the raw path, foreground lookup.
//
// PRIVACY: every callback turns one event into a short name and hands it to the
// hub, which forwards it to local overlay clients within one frame and then
// drops it. Nothing here is stored, logged, or written anywhere. The hook
// motion path keeps exactly one previous cursor position (needed to compute a
// delta); it is overwritten on every event and never leaves this module.

const path = require('path');

// libuiohook event numbers. Drags (moves while a button is held) are only
// dispatched on the generic 'input' event, so listen there for movement.
const EVENT_MOUSE_MOVED = 9;
const EVENT_MOUSE_DRAGGED = 10;
// Hook path: single-event jumps larger than this are cursor warps (games
// recentring a locked pointer), not movement.
const WARP_JUMP_PX = 220;
// Raw counts run hotter than cursor pixels; scale so both paths feel alike.
const RAW_SCALE = 0.5;

const SIDED = {
  Ctrl: 'lctrl', CtrlRight: 'rctrl',
  Shift: 'lshift', ShiftRight: 'rshift',
  Alt: 'lalt', AltRight: 'ralt',
  Meta: 'lmeta', MetaRight: 'rmeta',
  ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right'
};
const BUTTONS = { 1: 'm1', 2: 'm2', 3: 'm3', 4: 'm4', 5: 'm5' };

function buildKeyNames(UiohookKey) {
  const map = {};
  for (const [name, code] of Object.entries(UiohookKey)) {
    if (typeof code === 'number') map[code] = SIDED[name] || name.toLowerCase();
  }
  return map;
}

// The native module is optional: prebuilt for Windows x64, or built locally
// with `npm run build-native`. Anywhere else movement uses the hook path.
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
function createInput(handlers, deps = {}) {
  const { uIOhook, UiohookKey } = deps.hook || require('uiohook-napi');
  const rawInput = deps.rawInput !== undefined ? deps.rawInput : loadRawInput();
  const KEY_NAMES = buildKeyNames(UiohookKey);

  let running = false;
  let source = 'off';
  let lastX = null, lastY = null, accX = 0, accY = 0;

  const onKeyDown = (e) => { const n = KEY_NAMES[e.keycode]; if (n) handlers.onKey(n, true); };
  const onKeyUp = (e) => { const n = KEY_NAMES[e.keycode]; if (n) handlers.onKey(n, false); };
  const onMouseDown = (e) => { const n = BUTTONS[e.button]; if (n) handlers.onKey(n, true); };
  const onMouseUp = (e) => { const n = BUTTONS[e.button]; if (n) handlers.onKey(n, false); };
  const onWheel = (e) => {
    // Vertical only. uiohook reports positive rotation for scrolling down.
    if (e.direction === 4) return;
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
    if (running) return;
    uIOhook.on('keydown', onKeyDown);
    uIOhook.on('keyup', onKeyUp);
    uIOhook.on('mousedown', onMouseDown);
    uIOhook.on('mouseup', onMouseUp);
    uIOhook.on('wheel', onWheel);
    uIOhook.start();
    running = true;
  }

  // Movement capture is attached only while a profile shows the indicator.
  function setMotion(enabled) {
    const want = Boolean(enabled) && running;
    if (want === (source !== 'off')) return;
    if (want) {
      if (rawInput && rawInput.start(() => handlers.onMotion())) {
        source = 'raw';
      } else {
        uIOhook.on('input', onHookMove);
        source = 'hook';
      }
      return;
    }
    if (source === 'raw') rawInput.stop();
    else uIOhook.off('input', onHookMove);
    lastX = lastY = null;
    accX = accY = 0;
    source = 'off';
  }

  // Read and reset the motion summed since the last read (relative only).
  function readMotion() {
    if (source === 'raw') {
      const d = rawInput.getDelta();
      return { dx: d.dx * RAW_SCALE, dy: d.dy * RAW_SCALE };
    }
    const d = { dx: accX, dy: accY };
    accX = accY = 0;
    return d;
  }

  function stop() {
    if (!running) return;
    setMotion(false);
    uIOhook.removeAllListeners();
    uIOhook.stop();
    running = false;
  }

  function foregroundProcess() {
    return rawInput && rawInput.foregroundProcess ? rawInput.foregroundProcess() : null;
  }

  return {
    start, stop, setMotion, readMotion, foregroundProcess,
    hasForeground: Boolean(rawInput && rawInput.foregroundProcess),
    motionSource: () => source
  };
}

module.exports = { createInput, buildKeyNames };
