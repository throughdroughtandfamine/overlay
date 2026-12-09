// Background mode (the Windows default) on Linux: plain-Node background process plus
// an on-demand Electron UI process. Checks that the overlay is served without any
// Chromium, that settings open and save through the pipe, that closing settings ends
// the UI process, and that a second start asks the running one for settings.
// Run: xvfb-run -a node tools/e2e/daemon.e2e.js
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const { spawn, execSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const ELECTRON = path.join(ROOT, 'node_modules/electron/dist/electron');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fail = (msg) => {
  console.log('FAIL:', msg);
  process.exitCode = 1;
};
const cmdline = (p) => { try { return fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').replace(/\0/g, ' '); } catch (e) { return ''; } };
const electronPids = () => fs.readdirSync('/proc').filter((p) => /^\d+$/.test(p) && cmdline(p).startsWith(path.dirname(ELECTRON) + '/')).map(Number);
const listProcs = () => electronPids().map((p) => p + ' ' + cmdline(p).slice(0, 140));
const pssMB = (pid) => Number((fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss:\s+(\d+)/m) || [0, 0])[1]) / 1024;
const anonMB = (pid) => Number((fs.readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8').match(/^Pss_Anon:\s+(\d+)/m) || [0, 0])[1]) / 1024;
const get = (url) => new Promise((resolve) => http.get(url, (r) => { r.resume(); resolve(r.statusCode); }).on('error', () => resolve(0)));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-daemon-'));
  const c = require(path.join(ROOT, 'src/main/defaults')).defaultConfig();
  c.server.port = 18000 + Math.floor(Math.random() * 1000);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  const env = Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir, GLASSKEYS_MODE: 'daemon' });

  // 1. Start like a user (launcher, --background): the launcher leaves, the background stays.
  const launcher = spawn(ELECTRON, [ROOT, '--no-sandbox', '--background'], { env, stdio: 'ignore' });
  await new Promise((r) => launcher.on('exit', r));
  await sleep(1500);
  const pids = electronPids();
  const daemonPid = Number(execSync(`pgrep -f "src/main/daemon.js" || true`).toString().trim().split('\n')[0]);
  console.log('launcher exit code:', launcher.exitCode, '| processes:', pids.length, '| background pid:', daemonPid);
  if (!daemonPid) return fail('no background process');
  if (pids.length !== 1) fail('Chromium processes are running in OBS mode: ' + listProcs().join(' | '));
  const status = await get(`http://127.0.0.1:${c.server.port}/`);
  console.log('overlay page:', status);
  if (status !== 200) fail('overlay page not served');
  console.log(`OBS mode memory: ${pssMB(daemonPid).toFixed(1)} MB PSS, ${anonMB(daemonPid).toFixed(1)} MB private`);

  // 2. Settings in a UI process (as the background would start it), saving through the pipe.
  const app = await electron.launch({ executablePath: ELECTRON, args: [ROOT, '--no-sandbox', '--ui', '--settings'], env });
  const win = await app.firstWindow();
  await win.waitForSelector('.ptabs', { timeout: 15000 });
  console.log('settings opened in the UI process');
  await sleep(400);
  const before = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).profiles.Default.theme;
  const tiles = win.locator('button.tile');
  await tiles.nth(3).click();
  await sleep(800);
  const after = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).profiles.Default.theme;
  console.log('theme saved through the pipe:', before, '->', after);
  if (before === after) fail('theme click did not save');
  // Save as theme: the UI process writes the file, the background picks it up and switches to it.
  await win.click('text=Save as theme…');
  await win.fill('#dlgInput', 'Pipe Look');
  await win.press('#dlgInput', 'Enter');
  await sleep(2000);
  const mine = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8')).profiles.Default.theme;
  console.log('save as theme through the pipe:', mine);
  if (mine !== 'pipe-look') fail('save as theme in background mode');
  const uiPid = app.process().pid;
  await win.close();
  await sleep(2500);
  let uiAlive = true;
  try { process.kill(uiPid, 0); } catch (err) { uiAlive = false; }
  console.log('UI process after closing settings:', uiAlive ? 'still running' : 'exited');
  if (uiAlive) fail('UI process kept running after settings closed');
  if (electronPids().length !== 1) fail('leftover Chromium processes');

  // 3. A second start asks the running background for settings, then leaves.
  const second = spawn(ELECTRON, [ROOT, '--no-sandbox'], { env, stdio: 'ignore' });
  await new Promise((r) => second.on('exit', r));
  await sleep(4000);
  const ui2 = execSync('pgrep -f -- "--ui" || true').toString().trim();
  console.log('second start: launcher left, settings UI started:', Boolean(ui2));
  if (!ui2) fail('second start did not open settings');

  // 4. Turning on the on-screen window (here by editing config.json, which hot-reloads)
  //    restarts the GPU-less UI process once, with settings reopened and the overlay shown.
  const uiBefore = execSync('pgrep -f -- "--ui" || true').toString().trim();
  const cfg = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
  cfg.overlayWindow.enabled = true;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
  await sleep(6000);
  const uiAfter = execSync('pgrep -f -- "--ui" || true').toString().trim();
  const wins = execSync('xdotool search --name "GlassKeys" getwindowname %@ 2>/dev/null || true').toString().trim().split('\n');
  console.log('on-screen window on: UI restarted:', uiBefore !== uiAfter && Boolean(uiAfter), '| windows:', JSON.stringify(wins));
  if (!wins.includes('GlassKeys Overlay')) fail('overlay window not shown');
  if (!wins.includes('GlassKeys')) fail('settings not reopened after the restart');

  // 5. Quit through the background (tray Quit does the same).
  process.kill(daemonPid, 'SIGTERM');
  await sleep(2500);
  console.log('after quit, processes left:', electronPids().length);
  if (electronPids().length) fail('processes left after quit: ' + listProcs().join(' | '));
  try { await app.close(); } catch (err) { /* already gone */ }
  if (!process.exitCode) console.log('PASS: background mode');
})();
