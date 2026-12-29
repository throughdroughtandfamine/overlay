// Background process, run as plain Node inside the GlassKeys binary
// (ELECTRON_RUN_AS_NODE): config, input, overlay server, tray and hotkeys, and no
// Chromium. Settings and the on-screen window run in a separate Electron UI process
// that starts on demand and exits when they close.
//   env GLASSKEYS_CONFIG_DIR: config folder; GLASSKEYS_UI_CMD: JSON [exe, ...args] for the UI.
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { createCore } = require('./core');
const { createService } = require('./service');
const { loadRawInput } = require('./input');
const { createNativeShell } = require('./shell-native');
const rpc = require('./rpc');

const dir = process.env.GLASSKEYS_CONFIG_DIR;
const uiCmd = JSON.parse(process.env.GLASSKEYS_UI_CMD || '[]');
const ICON = path.join(__dirname, '..', 'assets', 'tray.ico');
// Which GlassKeys this is: a launcher from another version or copy replaces it.
const BUILD = require('../../package.json').version + '|' + process.execPath;

async function listenOnce() {
  try {
    return await rpc.listen(dir, onPeer);
  } catch (err) {
    if (err.code !== 'EADDRINUSE') throw err;
    // Another instance answers: it shows settings, this one leaves.
    const other = await rpc.connect(dir, 'cli');
    if (other) {
      await other.request('show').catch(() => {});
      process.exit(0);
    }
    if (process.platform !== 'win32') fs.rmSync(rpc.pipePath(dir), { force: true }); // stale socket file
    return rpc.listen(dir, onPeer);
  }
}

let service = null;
let core = null;
let shell = null;

function onPeer(peer, role) {
  if (role === 'ui') return service.attachUi(peer);
  // The launcher of a second start: it asks for settings, then hangs up.
  peer.handle({
    show: () => (service.showSettings(), true),
    quit: () => (setImmediate(quit), true),
    ping: () => true,
    build: () => BUILD
  });
}

function launchUi({ settings }) {
  if (!uiCmd.length) return;
  const env = Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir });
  delete env.ELECTRON_RUN_AS_NODE;
  const args = uiCmd.slice(1).concat('--ui', settings ? ['--settings'] : []);
  const child = spawn(uiCmd[0], args, { env, stdio: 'ignore', windowsHide: false });
  child.on('error', () => {});
}

let quitting = false;
async function quit() {
  if (quitting) return;
  quitting = true;
  service.stop();
  if (shell) shell.stop();
  await core.stop();
  setTimeout(() => process.exit(0), 200); // let the UI read its "quit"
}

(async () => {
  core = createCore({ configDir: dir });
  await core.start();
  service = createService({ core, launchUi, quit, version: require('../../package.json').version });
  const native = loadRawInput();
  shell = createNativeShell(native, { icon: ICON, onEvent: (ev) => service.onShell(ev) });
  service.setShell(shell);
  await listenOnce();
  service.start();
  if (process.argv.includes('--settings')) service.showSettings();
})().catch(() => process.exit(1));

process.on('SIGTERM', quit);
process.on('SIGINT', quit);
