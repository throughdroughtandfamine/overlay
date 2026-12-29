// Electron entry. Three ways to run:
//   launcher (Windows default): starts the background process (plain Node, no
//     Chromium: see daemon.js) or asks a running one to show settings, then exits.
//   --ui: the UI process that daemon.js starts for settings and the on-screen window.
//   in-process: everything in this process (Linux, tests, or if the background can't start).
// --background: start in the tray without opening settings. --quit: stop a running GlassKeys.
// No telemetry. No outbound connections, except to GitHub once updates are turned on (updater.js).
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { app, Tray, Menu, nativeImage, globalShortcut } = require('electron');
const rpc = require('./rpc');
const updater = require('./updater');

const ROOT = path.join(__dirname, '..', '..');
const ASSETS = path.join(__dirname, '..', 'assets');
const FIREWALL_SCRIPT = app.isPackaged
  ? path.join(process.resourcesPath, 'app.asar.unpacked', 'scripts', 'fix-firewall.ps1')
  : path.join(ROOT, 'scripts', 'fix-firewall.ps1');

// Tests point GLASSKEYS_CONFIG_DIR at a temp folder (config and Chromium data).
if (process.env.GLASSKEYS_CONFIG_DIR) app.setPath('userData', process.env.GLASSKEYS_CONFIG_DIR);
const DIR = app.getPath('userData');
const argv = process.argv;

// Reopened by an update's installer (--updated): as it was before the update.
const background = argv.includes('--background') || (argv.includes('--updated') && Boolean((updater.readPending(DIR) || {}).background));

function savedConfig() {
  try {
    return JSON.parse(fs.readFileSync(path.join(DIR, 'config.json'), 'utf8')) || {};
  } catch (err) {
    return {};
  }
}
const overlayWindowWanted = () => Boolean((savedConfig().overlayWindow || {}).enabled);

function mode() {
  if (argv.includes('--ui')) return 'ui';
  const m = process.env.GLASSKEYS_MODE;
  if (m === 'inproc' || m === 'daemon') return m === 'daemon' ? 'launcher' : 'inproc';
  // The portable exe deletes its unpacked files when the launcher exits, so it can't leave a background process.
  if (process.env.PORTABLE_EXECUTABLE_DIR) return 'inproc';
  return process.platform === 'win32' ? 'launcher' : 'inproc';
}

const MODE = mode();
// Without an on-screen window nothing here draws to the screen, so skip the GPU process (~65 MB).
const gpuOff = MODE !== 'launcher' && !overlayWindowWanted();
if (gpuOff) app.disableHardwareAcceleration();
app.setAppUserModelId('com.glasskeys.app');

if (MODE === 'launcher') launcher();
else if (MODE === 'ui') uiProcess();
else inproc();

// ---- launcher -----------------------------------------------------------
async function launcher() {
  let running = await rpc.connect(DIR, 'cli');
  if (argv.includes('--quit')) {
    if (running) await running.request('quit').catch(() => {});
    return app.exit(0);
  }
  // Left running by another version or copy (an update, a moved exe): it would serve its own,
  // possibly missing, files. Replace it.
  if (running && (await running.request('build').catch(() => null)) !== app.getVersion() + '|' + process.execPath) {
    await running.request('quit').catch(() => {});
    running.close();
    running = null;
    for (let i = 0; i < 25 && (running = await rpc.connect(DIR, 'cli', 300)); i++) {
      running.close();
      running = null;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  if (running) {
    if (!background) await running.request('show').catch(() => {});
    return app.exit(0);
  }
  if (await installUpdate()) return;
  const passthrough = argv.filter((a) => a === '--no-sandbox');
  const uiCmd = [process.execPath].concat(app.isPackaged ? [] : [app.getAppPath()], passthrough);
  const env = Object.assign({}, process.env, {
    ELECTRON_RUN_AS_NODE: '1',
    GLASSKEYS_CONFIG_DIR: DIR,
    GLASSKEYS_UI_CMD: JSON.stringify(uiCmd)
  });
  const child = spawn(process.execPath, [path.join(__dirname, 'daemon.js')].concat(background ? [] : ['--settings']), {
    env, detached: true, stdio: 'ignore', windowsHide: true
  });
  child.on('error', () => {});
  child.unref();
  for (let i = 0; i < 40; i++) {
    await new Promise((r) => setTimeout(r, 200));
    const peer = await rpc.connect(DIR, 'cli', 500);
    if (peer) {
      peer.close();
      return app.exit(0);
    }
    if (child.exitCode !== null) break;
  }
  // The background process didn't come up: run everything in this process instead.
  try { child.kill(); } catch (err) { /* gone */ }
  inproc();
}

// An update downloaded earlier goes in now, before anything runs. The installer closes this
// process and opens the new version; if it ends and we are still here, it failed: carry on.
async function installUpdate() {
  const p = updater.readPending(DIR);
  if (!app.isPackaged || !p || p.tried || !updater.newer(p.version, app.getVersion()) || savedConfig().updates !== 'on') return false;
  const child = await updater.runInstaller(DIR, { background });
  if (!child) return false;
  if (!background) {
    await app.whenReady();
    const { BrowserWindow } = require('electron');
    new BrowserWindow({ width: 280, height: 90, frame: false, resizable: false, backgroundColor: '#0f1115', title: 'GlassKeys', icon: path.join(ASSETS, 'icon.png') })
      .loadURL('data:text/html,' + encodeURIComponent('<body style="margin:0;height:100vh;display:grid;place-items:center;font:14px Segoe UI,sans-serif;color:#e9edf3">Updating GlassKeys…'));
  }
  await new Promise((r) => {
    child.on('exit', r);
    setTimeout(r, 120000);
  });
  return false;
}

// ---- UI process -----------------------------------------------------------
async function uiProcess() {
  await app.whenReady();
  const peer = await rpc.connect(DIR, 'ui', 4000);
  if (!peer) return app.exit(1);
  const { startUi } = require('./ui');
  startUi({ peer, inproc: false, gpuOff, firewallScript: FIREWALL_SCRIPT, openSettings: argv.includes('--settings') });
  app.on('window-all-closed', () => { /* ui.js decides when to leave */ });
}

// ---- in-process -----------------------------------------------------------
function electronShell(onEvent) {
  const tray = new Tray(nativeImage.createFromPath(path.join(ASSETS, 'tray.png')));
  tray.setToolTip('GlassKeys');
  tray.on('click', () => onEvent({ type: 'click' }));
  const toTemplate = (items) => items.map((it) => {
    if (it.type === 'separator') return { type: 'separator' };
    if (it.submenu) return { label: it.label, submenu: toTemplate(it.submenu) };
    const t = { label: it.label, enabled: it.enabled !== false, click: () => onEvent({ type: 'menu', id: it.id }) };
    if (it.radio) Object.assign(t, { type: 'radio', checked: Boolean(it.checked) });
    else if (it.checked !== undefined) Object.assign(t, { type: 'checkbox', checked: Boolean(it.checked) });
    return t;
  });
  return {
    trayShown: true,
    menu: (items) => tray.setContextMenu(Menu.buildFromTemplate(toTemplate(items))),
    hotkeys(list) {
      globalShortcut.unregisterAll();
      for (const h of list) {
        try {
          if (!globalShortcut.register(h.accel, () => onEvent({ type: 'hotkey', id: h.id }))) onEvent({ type: 'taken', id: h.id });
        } catch (err) {
          // invalid accelerator text: ignored (Settings shows the field as is)
        }
      }
    },
    stop() {
      globalShortcut.unregisterAll();
      tray.destroy();
    }
  };
}

function inproc() {
  if (!app.requestSingleInstanceLock()) return app.quit();
  const { createCore } = require('./core');
  const { createService } = require('./service');
  const { startUi } = require('./ui');
  let core = null;
  let service = null;
  let shell = null;
  let quitting = false;

  async function quit() {
    if (quitting) return;
    quitting = true;
    service.stop();
    if (shell) shell.stop();
    await core.stop();
    app.quit();
  }

  app.on('window-all-closed', () => { /* keep running in the tray */ });
  app.on('second-instance', () => service && service.showSettings());
  app.on('before-quit', () => {
    if (!quitting && core) {
      quitting = true;
      if (shell) shell.stop();
      core.stop();
    }
  });

  app.whenReady().then(async () => {
    core = createCore({ configDir: DIR });
    await core.start();
    // The UI half lives in this process for good: the tray app is the Electron app.
    const [servicePeer, uiPeer] = rpc.localPair();
    service = createService({ core, quit, launchUi: () => {}, version: app.getVersion() });
    shell = electronShell((ev) => service.onShell(ev));
    service.setShell(shell);
    startUi({ peer: uiPeer, inproc: true, gpuOff, firewallScript: FIREWALL_SCRIPT, openSettings: !background });
    service.attachUi(servicePeer);
    service.start();
  });
}
