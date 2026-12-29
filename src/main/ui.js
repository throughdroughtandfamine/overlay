// The Electron side: settings window and on-screen overlay window. Talks to the
// background (core, tray) through an RPC peer: over a pipe from a separate UI
// process, or in-process. Separate process: it exits once neither window is wanted.
const os = require('os');
const path = require('path');
const fs = require('fs');
const { app, BrowserWindow, screen } = require('electron');
const { createMirror } = require('./mirror');
const { createOverlayWindow } = require('./overlay-window');
const { registerIpc } = require('./ipc');

const ASSETS = path.join(__dirname, '..', 'assets');
// Windows 11 rounds the window's corners itself; the page's edge light follows them.
const WIN11 = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22000;

function startUi({ peer, inproc, gpuOff, firewallScript, openSettings = false }) {
  const core = createMirror(peer);
  let settings = null;
  let overlay = null;
  let ipc = null;
  let leaving = false;

  const overlayWanted = () => Boolean(core.store.get().overlayWindow.enabled);

  function leave() {
    if (leaving) return;
    leaving = true;
    if (overlay) overlay.destroy();
    app.quit();
  }

  // Separate UI process: nothing left to show, so free all of Chromium.
  function maybeLeave() {
    if (!inproc && !overlayWanted() && !(settings && !settings.isDestroyed())) leave();
  }

  let pushTimer = null;
  function pushState() {
    if (!settings || settings.isDestroyed()) return;
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      if (settings && !settings.isDestroyed()) settings.webContents.send('state:changed', ipc.state());
    }, 30);
  }

  function onState() {
    if (gpuOff && overlayWanted()) {
      // The on-screen window needs the GPU process, which this process started without.
      if (inproc) {
        app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--background') });
        return core.quitAll();
      }
      const reopen = Boolean(settings && !settings.isDestroyed());
      return peer.request('restartUi', reopen).catch(() => {}).then(leave);
    }
    overlay.sync();
    pushState();
    maybeLeave();
  }

  // The settings window opens where it was left (if that spot is still on a screen).
  const boundsFile = () => path.join(path.dirname(core.store.file), 'settings-window.json');
  function savedBounds() {
    try {
      const b = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
      const onScreen = screen.getAllDisplays().some(({ workArea: w }) =>
        b.x < w.x + w.width - 100 && b.x + b.width > w.x + 100 && b.y >= w.y - 10 && b.y < w.y + w.height - 100);
      return onScreen && b.width >= 880 && b.height >= 640 ? b : null;
    } catch (err) {
      return null;
    }
  }

  function showSettings() {
    if (settings && !settings.isDestroyed()) {
      if (settings.isMinimized()) settings.restore();
      settings.show();
      settings.focus();
      return;
    }
    const last = savedBounds();
    settings = new BrowserWindow({
      width: last ? last.width : Math.min(1280, screen.getPrimaryDisplay().workArea.width - 40),
      height: last ? last.height : Math.min(860, screen.getPrimaryDisplay().workArea.height - 40),
      x: last ? last.x : undefined,
      y: last ? last.y : undefined,
      minWidth: 880,
      minHeight: 640,
      show: false,
      frame: false,
      backgroundColor: '#0c0c0e',
      title: 'GlassKeys',
      icon: path.join(ASSETS, 'icon.png'),
      autoHideMenuBar: true,
      webPreferences: {
        preload: path.join(__dirname, 'preload.js'),
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
        spellcheck: false
      }
    });
    settings.webContents.on('will-navigate', (e) => e.preventDefault());
    settings.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    settings.loadFile(path.join(__dirname, '..', 'settings', 'index.html'), WIN11 ? { query: { win11: '1' } } : undefined);
    for (const ev of ['maximize', 'unmaximize']) settings.on(ev, () => settings.webContents.send('win:maximized', ev === 'maximize'));
    settings.once('ready-to-show', () => {
      if (!settings) return;
      if (last && last.maximized) settings.maximize();
      settings.show();
    });
    settings.on('close', () => {
      try {
        fs.writeFileSync(boundsFile(), JSON.stringify(Object.assign(settings.getNormalBounds(), { maximized: settings.isMaximized() })));
      } catch (err) { /* only a convenience */ }
    });
    // Closing destroys the window (frees its renderer).
    settings.on('closed', () => {
      settings = null;
      if (core.isEdit()) core.setEdit(false).catch(() => {});
      maybeLeave();
    });
  }

  peer.on('settings', () => core.ready.then(showSettings));
  peer.on('quit', leave);
  peer.on('close', () => !inproc && leave()); // the background went away

  core.ready.then(() => {
    overlay = createOverlayWindow(core, { onMoved: pushState });
    ipc = registerIpc(core, { firewallScript, overlay });
    core.events.on('change', onState);
    if (openSettings) showSettings();
    onState();
  });

  return { showSettings: () => core.ready.then(showSettings) };
}

module.exports = { startUi };
