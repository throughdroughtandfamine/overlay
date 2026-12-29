// Opt-in updates (config "updates": ask | on | off; nothing is requested until the user
// turns it on or clicks "Check now"). Plain Node, no Electron.
//   check and download: update-worker.js, a short-lived process, so the background
//     process never loads the TLS stack.
//   install: on the next start (launcher in main.js) or from Settings. Never by itself
//     while GlassKeys is running: it could be in the middle of a stream.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const REPO = 'throughdroughtandfamine/overlay';
const PAGE = `https://github.com/${REPO}/releases/latest`;
// HKLM key electron-builder writes for an all-users install (UUID v5 of the appId).
const APP_GUID = 'a61c9faf-f843-5853-9050-c14f981dd28b';
const VERSION = /^\d{1,5}\.\d{1,5}\.\d{1,5}$/;
const EVERY_MS = 60 * 60 * 1000; // opening Settings again within the hour doesn't ask again
const RETRY_MS = 2 * 60 * 1000; // started with Windows, before the network was up

function newer(a, b) {
  if (!VERSION.test(a) || !VERSION.test(b)) return false;
  const x = a.split('.').map(Number);
  const y = b.split('.').map(Number);
  const i = x.findIndex((n, j) => n !== y[j]);
  return i >= 0 && x[i] > y[i];
}

const folder = (dir) => path.join(dir, 'updates');
const setupFile = (dir, version) => path.join(folder(dir), `GlassKeys-Setup-${version}.exe`);
const pendingFile = (dir) => path.join(folder(dir), 'pending.json');

// { version, sha256, tried, background } of a downloaded installer, or null.
function readPending(dir) {
  try {
    const p = JSON.parse(fs.readFileSync(pendingFile(dir), 'utf8'));
    return VERSION.test(p.version) && /^[0-9a-f]{64}$/.test(p.sha256) ? p : null;
  } catch (err) {
    return null;
  }
}

function writePending(dir, p) {
  fs.writeFileSync(pendingFile(dir), JSON.stringify(p));
}

function sha256(file) {
  return new Promise((resolve) => {
    const h = crypto.createHash('sha256');
    fs.createReadStream(file).on('error', () => resolve(null)).on('data', (d) => h.update(d)).on('end', () => resolve(h.digest('hex')));
  });
}

// Only a per-user installed copy updates itself: the portable exe has no installer, and
// an all-users install would need admin rights.
function installable() {
  if (process.platform !== 'win32' || process.env.PORTABLE_EXECUTABLE_DIR) return false;
  if (!fs.existsSync(path.join(path.dirname(process.execPath), 'Uninstall GlassKeys.exe'))) return false;
  const r = spawnSync('reg.exe', ['query', `HKLM\\Software\\${APP_GUID}`, '/v', 'InstallLocation'], { stdio: 'ignore', windowsHide: true });
  return r.status === 1; // 1: no such key
}

// Runs the downloaded installer silently; it closes GlassKeys and opens the new version.
// Resolves with its process, or null if it can't run.
async function runInstaller(dir, { background = false } = {}) {
  const p = readPending(dir);
  if (!p || !installable()) return null;
  const file = setupFile(dir, p.version);
  if ((await sha256(file)) !== p.sha256) {
    fs.rmSync(folder(dir), { recursive: true, force: true });
    return null;
  }
  writePending(dir, Object.assign({}, p, { tried: true, background })); // first: a failing installer must not run on every start
  const env = Object.assign({}, process.env);
  for (const k of Object.keys(env)) if (k === 'ELECTRON_RUN_AS_NODE' || k.startsWith('GLASSKEYS_')) delete env[k];
  return new Promise((resolve) => {
    const child = spawn(file, ['/S', '--updated', '--force-run'], { env, detached: true, stdio: 'ignore' });
    child.on('error', () => resolve(null));
    child.on('spawn', () => {
      child.unref();
      resolve(child);
    });
  });
}

function spawnWorker(dir, version, onLine) {
  const env = Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' });
  const child = spawn(process.execPath, [path.join(__dirname, 'update-worker.js'), dir, version], { env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
  let text = '';
  child.stdout.setEncoding('utf8');
  child.stdout.on('data', (d) => {
    const lines = (text + d).split('\n');
    text = lines.pop();
    for (const l of lines) onLine(JSON.parse(l));
  });
  child.on('error', () => {
    onLine({ state: 'error' });
    onLine(null); // it never started, so no 'close'
  });
  child.on('close', () => onLine(null));
  return child;
}

// status: { state: idle | checking | current | downloading | ready | failed | available | error, version }
function createUpdater({ dir, version, enabled, onChange, worker = spawnWorker }) {
  let status = { state: 'idle' };
  let child = null;
  let last = -Infinity;
  let retry = null;

  const pending = readPending(dir);
  if (pending && newer(pending.version, version)) status = { state: pending.tried ? 'failed' : 'ready', version: pending.version };
  else fs.rmSync(folder(dir), { recursive: true, force: true }); // installed, or left half done

  function set(s) {
    status = s;
    onChange();
  }

  function check() {
    if (child) return;
    last = Date.now();
    clearTimeout(retry);
    const before = status;
    set({ state: 'checking' });
    child = worker(dir, version, (msg) => {
      if (msg) return set(msg);
      child = null;
      if (status.state === 'checking' || status.state === 'downloading') set({ state: 'error' }); // the worker died
      if (status.state === 'error' && before.state === 'ready') set(before); // offline: the download is still good
    });
  }

  return {
    status: () => status,
    check,
    // GlassKeys was opened (started, or its settings shown).
    opened() {
      if (!enabled() || Date.now() - last < EVERY_MS) return;
      const first = last === -Infinity;
      check();
      if (!first) return;
      retry = setTimeout(() => status.state === 'error' && enabled() && check(), RETRY_MS);
      retry.unref();
    },
    install: () => runInstaller(dir),
    stop() {
      clearTimeout(retry);
      if (child) child.kill();
    }
  };
}

module.exports = { REPO, PAGE, APP_GUID, VERSION, newer, folder, setupFile, readPending, writePending, sha256, installable, runInstaller, createUpdater };
