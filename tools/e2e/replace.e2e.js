// Linux dev check: a background process left by another version or copy is replaced on the next start.
const fs = require('fs'), os = require('os'), path = require('path');
const { spawn, execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..'), ELECTRON = ROOT + '/node_modules/electron/dist/electron';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pids = () => execSync('pgrep -af "src/main/daemon.js" || true').toString().trim().split('\n').filter(Boolean).filter((l) => !l.includes('pgrep'));
(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-rep-'));
  const c = require(ROOT + '/src/main/defaults').defaultConfig();
  c.server.port = 19234; c.welcome = false;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  const env = Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir, GLASSKEYS_MODE: 'daemon' });
  // "old" background process: same code, but run by another binary
  const old = spawn(process.execPath, [ROOT + '/src/main/daemon.js'], { env: Object.assign({}, env, { GLASSKEYS_UI_CMD: '[]' }), stdio: 'ignore', detached: true });
  await sleep(2000);
  console.log('before:', pids());
  const l = spawn(ELECTRON, [ROOT, '--no-sandbox', '--background'], { env, stdio: 'ignore' });
  await new Promise((r) => l.on('exit', r));
  await sleep(1000);
  const after = pids();
  console.log('after:', after);
  const ok = old.exitCode !== null && after.length === 1 && !after[0].includes(String(old.pid));
  console.log('stale background replaced:', ok ? 'OK' : 'FAIL');
  if (!ok) process.exitCode = 1;
  // a second normal start keeps the same one
  const l2 = spawn(ELECTRON, [ROOT, '--no-sandbox', '--background'], { env, stdio: 'ignore' });
  await new Promise((r) => l2.on('exit', r));
  await sleep(800);
  console.log('same build kept:', JSON.stringify(pids()) === JSON.stringify(after) ? 'OK' : 'FAIL ' + JSON.stringify(pids()));
  try { execSync('pkill -f "src/main/daemon.js"'); } catch (e) {}
})();
