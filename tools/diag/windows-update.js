// Windows check of the real installer: install, open with a downloaded update waiting,
// expect a silent update that comes back by itself (in the tray, as it was started) and
// isn't run a second time, then uninstall. Uses this PC's real GlassKeys install and
// settings: for CI. Run: node tools/diag/windows-update.js dist/GlassKeys-Setup.exe
const { spawn, spawnSync } = require('child_process');
const fs = require('fs');
const path = require('path');
const http = require('http');
const u = require('../../src/main/updater');
const { defaultConfig } = require('../../src/main/defaults');

if (!process.env.CI) throw new Error('Only for CI: it replaces the installed GlassKeys and its settings.');
const setup = path.resolve(process.argv[2]);
const dir = path.join(process.env.APPDATA, 'GlassKeys');
const RUN = 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run';
const PORT = 19555;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const reg = (...a) => spawnSync('reg.exe', a, { encoding: 'utf8' });
const up = () => new Promise((resolve) => http.get({ host: '127.0.0.1', port: PORT, timeout: 1000 }, (r) => (r.resume(), resolve(r.statusCode === 200))).on('error', () => resolve(false)).on('timeout', function () { this.destroy(); }));
const procs = () => spawnSync('powershell.exe', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process | ? { $_.Name -like 'GlassKeys*' } | % { \"$($_.ProcessId) $($_.CommandLine)\" }"], { encoding: 'utf8' }).stdout.trim();
function check(ok, what) {
  console.log((ok ? 'ok   ' : 'FAIL ') + what);
  if (!ok) {
    console.log('processes:', procs());
    process.exit(1);
  }
}

(async () => {
  let t = Date.now();
  check(spawnSync(setup, ['/S'], { timeout: 180000 }).status === 0, `silent install (${Date.now() - t} ms)`);
  const where = /InstallLocation\s+REG_SZ\s+(.+)/.exec(reg('query', `HKCU\\Software\\${u.APP_GUID}`, '/v', 'InstallLocation').stdout || '');
  check(where, 'per-user install, under the key the updater knows');
  const exe = path.join(where[1].trim(), 'GlassKeys.exe');

  fs.mkdirSync(u.folder(dir), { recursive: true });
  const c = Object.assign(defaultConfig(), { updates: 'on' });
  c.server.port = PORT;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  fs.copyFileSync(setup, u.setupFile(dir, '99.0.0'));
  u.writePending(dir, { version: '99.0.0', sha256: await u.sha256(setup) });
  reg('add', RUN, '/v', 'com.glasskeys.app', '/d', `"${exe}" --background`, '/f');
  // The new files must replace this one.
  const probe = path.join(path.dirname(exe), 'LICENSE.electron.txt');
  const original = fs.readFileSync(probe, 'utf8');
  fs.appendFileSync(probe, 'old');

  t = Date.now();
  spawn(exe, ['--background'], { detached: true, stdio: 'ignore' }).unref();
  while (!(await up()) && Date.now() - t < 150000) await sleep(500);
  check(await up(), `running again after the update (${Date.now() - t} ms)`);
  check(fs.readFileSync(probe, 'utf8') === original, 'files were replaced');
  check(u.readPending(dir).tried === true, 'marked as tried');
  await sleep(3000);
  check(!/--ui/.test(procs()), 'came back in the tray, without opening settings');
  check(reg('query', RUN, '/v', 'com.glasskeys.app').status === 0, 'Start with Windows survives an update');

  // 99.0.0 is still "newer": starting again must open the app, not the installer.
  spawnSync(exe, ['--quit'], { timeout: 20000 });
  await sleep(1500);
  t = Date.now();
  spawn(exe, ['--background'], { detached: true, stdio: 'ignore' }).unref();
  while (!(await up()) && Date.now() - t < 30000) await sleep(250);
  check(await up(), `next start opens GlassKeys (${Date.now() - t} ms)`);

  spawnSync(exe, ['--quit'], { timeout: 20000 });
  await sleep(1500);
  spawnSync(path.join(path.dirname(exe), 'Uninstall GlassKeys.exe'), ['/S'], { timeout: 60000 });
  for (let i = 0; i < 60 && fs.existsSync(exe); i++) await sleep(500); // it hands over to a copy of itself
  check(!fs.existsSync(exe), 'uninstalled');
  check(reg('query', RUN, '/v', 'com.glasskeys.app').status !== 0, 'uninstalling removes Start with Windows');
  console.log('PASS: install, update, restart, uninstall');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
