// Electron entry: tray, hotkeys, settings window and optional overlay window
// around core.js. No telemetry, no update checks, no outbound connections.
const fs = require('fs');
const path = require('path');
const { app, BrowserWindow, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const { createCore } = require('./core');
const { createOverlayWindow } = require('./overlay-window');
const { registerIpc } = require('./ipc');

const ROOT = path.join(__dirname, '..', '..');
const ASSETS = path.join(__dirname, '..', 'assets');
const FIREWALL_SCRIPT = app.isPackaged
  ? path.join(process.resourcesPath, 'app.asar.unpacked', 'scripts', 'fix-firewall.ps1')
  : path.join(ROOT, 'scripts', 'fix-firewall.ps1');

// Tests point GLASSKEYS_CONFIG_DIR at a temp folder (config and Chromium data).
if (process.env.GLASSKEYS_CONFIG_DIR) app.setPath('userData', process.env.GLASSKEYS_CONFIG_DIR);

// Without an on-screen window OBS draws the overlay, so skip the GPU process (~65 MB).
// Turning the window on later relaunches the app with the GPU (see onChange).
function overlayWindowWanted() {
  try {
    return Boolean(JSON.parse(fs.readFileSync(path.join(app.getPath('userData'), 'config.json'), 'utf8')).overlayWindow.enabled);
  } catch (err) {
    return false;
  }
}
const gpuOff = !overlayWindowWanted();
if (gpuOff) app.disableHardwareAcceleration();

// A colour-key window is captured by OBS while covered; Chromium must keep painting it.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
app.commandLine.appendSwitch('disable-backgrounding-occluded-windows');

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId('com.glasskeys.app');
  app.on('second-instance', () => showSettings());
  app.whenReady().then(start);
  app.on('window-all-closed', () => { /* keep running in the tray */ });
}

let core = null;
let overlay = null;
let tray = null;
let settings = null;
let ipc = null;
let quitting = false;
let hotkeys = { toggleEdit: '', toggleOverlay: '' };

async function start() {
  core = createCore({ configDir: app.getPath('userData') });
  overlay = createOverlayWindow(core);
  core.events.on('change', onChange);
  core.events.on('error', () => pushState());
  await core.start();

  ipc = registerIpc(core, { firewallScript: FIREWALL_SCRIPT, setEdit });
  tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
  tray.setToolTip('GlassKeys');
  tray.on('click', () => showSettings());
  onChange();
  if (!process.argv.includes('--background')) showSettings();
}

function onChange() {
  if (gpuOff && core.store.get().overlayWindow.enabled) {
    app.relaunch({ args: process.argv.slice(1).filter((a) => a !== '--background') });
    return quit();
  }
  overlay.sync();
  registerHotkeys();
  buildTrayMenu();
  pushState();
}

let pushTimer = null;
function pushState() {
  if (!settings || settings.isDestroyed()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    if (settings && !settings.isDestroyed()) settings.webContents.send('state:changed', ipc.state());
  }, 30);
}

function setEdit(on) {
  core.setEdit(on);
  overlay.sync();
  buildTrayMenu();
  pushState();
  return core.isEdit();
}

function toggleOverlay() {
  core.setHidden(!core.isHidden());
}

function toggleEdit() {
  if (!core.store.get().overlayWindow.enabled) return showSettings();
  setEdit(!core.isEdit());
}

function registerHotkeys() {
  const want = core.store.get().hotkeys;
  if (want.toggleEdit === hotkeys.toggleEdit && want.toggleOverlay === hotkeys.toggleOverlay) return;
  globalShortcut.unregisterAll();
  hotkeys = Object.assign({}, want);
  for (const [accel, fn] of [[want.toggleEdit, toggleEdit], [want.toggleOverlay, toggleOverlay]]) {
    if (!accel) continue;
    try {
      globalShortcut.register(accel, fn);
    } catch (err) {
      // invalid accelerator text: ignored (Settings shows the field as is)
    }
  }
}

function buildTrayMenu() {
  if (!tray) return;
  const c = core.store.get();
  const active = core.profileName();
  const profileItems = Object.keys(c.profiles).map((name) => ({
    label: name,
    type: 'radio',
    checked: name === active,
    click: () => core.save(Object.assign({}, core.store.get(), { activeProfile: name }))
  }));
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: 'GlassKeys', enabled: false },
    { label: 'Profile', submenu: profileItems },
    { type: 'separator' },
    {
      label: 'On-screen overlay',
      type: 'checkbox',
      checked: c.overlayWindow.enabled,
      click: (item) => {
        const next = JSON.parse(JSON.stringify(core.store.get()));
        next.overlayWindow.enabled = item.checked;
        core.save(next);
      }
    },
    { label: 'Edit overlay position', type: 'checkbox', checked: core.isEdit(), enabled: c.overlayWindow.enabled && !core.keyColor(), accelerator: c.hotkeys.toggleEdit || undefined, click: (item) => setEdit(item.checked) },
    { label: 'Hide overlay', type: 'checkbox', checked: core.isHidden(), accelerator: c.hotkeys.toggleOverlay || undefined, click: () => toggleOverlay() },
    { type: 'separator' },
    { label: 'Settings…', click: () => showSettings() },
    { label: 'Quit', click: () => quit() }
  ]));
}

function showSettings() {
  if (settings && !settings.isDestroyed()) {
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
    backgroundColor: '#0f1115',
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
  settings.loadFile(path.join(__dirname, '..', 'settings', 'index.html'));
  settings.once('ready-to-show', () => settings.show());
  // Closing destroys the window (frees its renderer); the app stays in the tray.
  settings.on('closed', () => {
    settings = null;
    if (core.isEdit()) setEdit(false);
  });
}

async function quit() {
  quitting = true;
  globalShortcut.unregisterAll();
  overlay.destroy();
  await core.stop();
  app.quit();
}

app.on('before-quit', () => {
  if (!quitting && core) {
    quitting = true;
    globalShortcut.unregisterAll();
    core.stop();
  }
});
