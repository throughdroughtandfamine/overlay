// Optional on-screen overlay: transparent, always on top, click-through except in
// edit mode, position remembered per monitor. Loads the same page OBS loads.
const { BrowserWindow, screen } = require('electron');
const GKLayout = require('../shared/layout');
const { ANCHORS, SNAP, anchorPos, snapTo, anchorOf, toFraction, fromFraction, keyOf, resolvePlacement } = require('./placement');

function createOverlayWindow(core, { onMoved = () => {} } = {}) {
  let win = null;
  let saveTimer = null;
  let loadedPort = null;
  let mapDrag = false; // settings is dragging the window: no snapping until it lets go

  const cfg = () => core.store.get().overlayWindow;

  function size() {
    return GKLayout.outerSize(core.profile().layout, core.theme());
  }

  // Windows can apply the old monitor's scaling to the size when a window crosses
  // onto a monitor with different DPI; setting the bounds again fixes it.
  function setBounds(b) {
    win.setBounds(b);
    const now = win.getBounds();
    if (now.width !== b.width || now.height !== b.height || now.x !== b.x || now.y !== b.y) win.setBounds(b);
  }

  function savePosition() {
    if (!win) return;
    const b = win.getBounds();
    const d = screen.getDisplayMatching(b);
    const p = Object.assign(toFraction(b, d.workArea), d.label ? { label: d.label } : {});
    Promise.resolve(core.savePosition(keyOf(d), p)).catch(() => {}).then(onMoved);
  }

  // Back to the remembered spot: after a monitor, resolution or scaling change.
  let quietUntil = 0; // our own moves are not user moves: don't save them
  function replace() {
    if (!win) return;
    quietUntil = Date.now() + 1000;
    const r = resolvePlacement(cfg().positions, screen.getAllDisplays(), screen.getPrimaryDisplay(), size());
    setBounds(r.bounds);
  }

  function displayById(id) {
    return screen.getAllDisplays().find((d) => d.id === id) || (win ? screen.getDisplayMatching(win.getBounds()) : screen.getPrimaryDisplay());
  }

  // Settings > Setup screen map. final: snap, save and stop the live drag.
  function moveTo(displayId, x, y, final) {
    if (!win || !Number.isFinite(x) || !Number.isFinite(y)) return null;
    const wa = displayById(displayId).workArea;
    const { width: w, height: h } = size();
    let pos = {
      x: Math.round(Math.min(Math.max(x, wa.x), wa.x + wa.width - w)),
      y: Math.round(Math.min(Math.max(y, wa.y), wa.y + wa.height - h))
    };
    // final 'key': an arrow-key step, saved but not snapped (a snap would undo a 10 px step)
    pos = snapTo(pos, wa, { width: w, height: h }, final === 'key' ? 0 : final ? SNAP * 2 : SNAP);
    mapDrag = !final;
    setBounds({ x: pos.x, y: pos.y, width: w, height: h });
    if (final) savePosition();
    return info();
  }

  function place(displayId, anchor) {
    if (!win || !ANCHORS.includes(anchor)) return null;
    const sz = size();
    setBounds(Object.assign(anchorPos(displayById(displayId).workArea, sz, anchor), sz));
    savePosition();
    return info();
  }

  function info() {
    const displays = screen.getAllDisplays().map((d, i) => ({ id: d.id, name: `Display ${i + 1}`, scale: d.scaleFactor, primary: d.id === screen.getPrimaryDisplay().id, workArea: d.workArea }));
    if (!win) return { displays, window: null };
    const b = win.getBounds();
    const d = screen.getDisplayMatching(b);
    return { displays, window: Object.assign({ displayId: d.id, anchor: anchorOf(b, d.workArea) }, b) };
  }

  function applyMouseMode() {
    if (!win) return;
    const editing = core.isEdit();
    win.setIgnoreMouseEvents(!editing && cfg().clickThrough, { forward: false });
    win.setFocusable(editing);
  }

  function create() {
    const sz = size();
    const pos = resolvePlacement(cfg().positions, screen.getAllDisplays(), screen.getPrimaryDisplay(), sz).bounds;
    win = new BrowserWindow({
      x: pos.x,
      y: pos.y,
      width: sz.width,
      height: sz.height,
      transparent: true,
      frame: false,
      resizable: false,
      maximizable: false,
      minimizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      focusable: false,
      hasShadow: false,
      show: false,
      alwaysOnTop: true,
      backgroundColor: '#00000000',
      title: 'GlassKeys Overlay',
      webPreferences: {
        backgroundThrottling: false, // never throttle rAF: the window is never focused
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    win.setAlwaysOnTop(true, 'screen-saver');
    win.webContents.on('will-navigate', (e) => e.preventDefault());
    win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    // Dragged on screen (edit mode): snap onto a corner or edge line when close, then save.
    win.on('moved', () => {
      if (mapDrag || !win || Date.now() < quietUntil) return;
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        if (!win) return;
        const b = win.getBounds();
        const p = snapTo(b, screen.getDisplayMatching(b).workArea, b, SNAP);
        if (p.x !== b.x || p.y !== b.y) win.setPosition(p.x, p.y);
        savePosition();
      }, 300);
    });
    win.on('closed', () => {
      win = null;
    });
    applyMouseMode();
    quietUntil = Date.now() + 1000;
    setBounds(pos); // the constructor can scale the size on a non-primary monitor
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
    if (win && loadedPort !== core.server.status().port) destroy(); // new port: reload
    if (!win) return create();
    const sz = size();
    const b = win.getBounds();
    if (b.width !== sz.width || b.height !== sz.height) {
      // New size (layout, theme, Size %): same relative spot, so a corner stays a corner.
      const wa = screen.getDisplayMatching(b).workArea;
      quietUntil = Date.now() + 1000;
      setBounds(Object.assign(fromFraction(toFraction(b, wa), wa, sz), sz));
    }
    if (core.isHidden()) win.hide();
    else if (!win.isVisible()) win.showInactive();
    applyMouseMode();
  }

  for (const ev of ['display-added', 'display-removed', 'display-metrics-changed']) {
    screen.on(ev, () => setTimeout(replace, 250)); // Windows settles the new layout first
  }

  return { sync, destroy, info, moveTo, place };
}

module.exports = { createOverlayWindow };
