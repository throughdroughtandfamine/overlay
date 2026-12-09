// The Electron side: settings window and on-screen overlay window. Talks to the
// background (core, tray) through an RPC peer: over a pipe from a separate UI
// process, or in-process. Separate process: it exits once neither window is wanted.
const os = require('os');
const path = require('path');
const { app, BrowserWindow } = require('electron');
const { createMirror } = require('./mirror');
const { createOverlayWindow } = require('./overlay-window');
const { registerIpc } = require('./ipc');

const ASSETS = path.join(__dirname, '..', 'assets');
// Windows 11 22H2+ (build 22621) draws acrylic behind a window; older Windows keeps the solid colour.
const ACRYLIC = process.platform === 'win32' && Number(os.release().split('.')[2]) >= 22621;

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

  function showSettings() {
    if (settings && !settings.isDestroyed()) {
      if (settings.isMinimized()) settings.restore();
      settings.show();
      settings.focus();
      return;
    }
    settings = new BrowserWindow({
      width: 1100,
      height: 860,
      minWidth: 880,
      minHeight: 640,
      show: false,
      backgroundColor: ACRYLIC ? '#00000000' : '#0f1115',
      backgroundMaterial: ACRYLIC ? 'acrylic' : undefined,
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
    settings.loadFile(path.join(__dirname, '..', 'settings', 'index.html'), ACRYLIC ? { query: { acrylic: '1' } } : undefined);
    settings.once('ready-to-show', () => settings && settings.show());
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
