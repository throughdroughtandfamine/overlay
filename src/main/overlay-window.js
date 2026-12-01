// Optional on-screen overlay, position remembered per monitor; loads the page OBS loads.
// No key colour: transparent, always on top, click-through except in edit mode.
// Key colour: a normal solid-colour window for OBS Window Capture + Color Key.
const { BrowserWindow, screen } = require('electron');
const GKLayout = require('../shared/layout');

function displayKey(d) {
  const b = d.bounds;
  return `${b.x},${b.y},${b.width}x${b.height}`;
}

function createOverlayWindow(core) {
  let win = null;
  let saveTimer = null;
  let builtFor = null; // key colour the window was created with (transparency is fixed at creation)
  let loadedPort = null;

  const cfg = () => core.store.get().overlayWindow;

  function size() {
    return GKLayout.outerSize(core.profile().layout, core.theme());
  }

  function clampTo(display, pos, sz) {
    const wa = display.workArea;
    return {
      x: Math.min(Math.max(pos.x, wa.x - sz.width + 40), wa.x + wa.width - 40),
      y: Math.min(Math.max(pos.y, wa.y), wa.y + wa.height - 40)
    };
  }

  // Most recently saved position whose monitor is still connected.
  function initialPosition(sz) {
    const positions = cfg().positions;
    const displays = screen.getAllDisplays();
    for (const k of Object.keys(positions).reverse()) {
      const d = displays.find((x) => displayKey(x) === k);
      if (d) return clampTo(d, positions[k], sz);
    }
    const wa = screen.getPrimaryDisplay().workArea;
    return { x: wa.x + wa.width - sz.width - 40, y: wa.y + wa.height - sz.height - 80 };
  }

  function savePosition() {
    if (!win) return;
    const [x, y] = win.getPosition();
    const k = displayKey(screen.getDisplayMatching(win.getBounds()));
    const c = JSON.parse(JSON.stringify(core.store.get()));
    delete c.overlayWindow.positions[k]; // re-insert so it becomes the most recent
    c.overlayWindow.positions[k] = { x, y };
    core.saveQuiet(c);
  }

  function applyMouseMode() {
    if (!win || builtFor) return;
    const editing = core.isEdit();
    win.setIgnoreMouseEvents(!editing && cfg().clickThrough, { forward: false });
    win.setFocusable(editing);
  }

  function create() {
    const sz = size();
    const pos = initialPosition(sz);
    const key = core.keyColor();
    builtFor = key;
    win = new BrowserWindow({
      x: pos.x,
      y: pos.y,
      width: sz.width,
      height: sz.height,
      transparent: !key,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: !key, // OBS Window Capture only lists taskbar windows
      focusable: Boolean(key),
      hasShadow: false,
      show: false,
      alwaysOnTop: !key,
      backgroundColor: key || '#00000000',
      title: key ? 'GlassKeys Capture' : 'GlassKeys Overlay',
      webPreferences: {
        backgroundThrottling: false, // never throttle rAF: the window is never focused
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    if (!key) win.setAlwaysOnTop(true, 'screen-saver');
    win.on('page-title-updated', (e) => e.preventDefault()); // keep the title OBS was pointed at
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    win.on('moved', () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(savePosition, 300);
    });
    win.on('closed', () => {
      win = null;
    });
    applyMouseMode();
    loadedPort = core.server.status().port;
    win.loadURL(`http://127.0.0.1:${loadedPort}/?role=window`);
    win.once('ready-to-show', () => win && win.showInactive());
  }

  function destroy() {
    if (win) win.destroy();
    win = null;
  }

  // Called after every config/edit/visibility change.
  function sync() {
    const wanted = cfg().enabled && core.server.status().listening;
    if (!wanted) return destroy();
    if (win && (builtFor !== core.keyColor() || loadedPort !== core.server.status().port)) destroy(); // new port: reload
    if (!win) return create();
    const sz = size();
    const [w, h] = win.getSize();
    if (w !== sz.width || h !== sz.height) {
      const [x, y] = win.getPosition();
      win.setBounds({ x, y, width: sz.width, height: sz.height });
    }
    if (core.isHidden() && !builtFor) win.hide(); // a capture window stays; the page hides the keys
    else if (!win.isVisible()) win.showInactive();
    applyMouseMode();
  }

  return { sync, destroy };
}

module.exports = { createOverlayWindow };
