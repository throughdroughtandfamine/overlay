// Linux dev check (Xvfb + xdotool): runs the real app, types and clicks for a
// while (keys inside and outside the layout), then lists every file anywhere
// under $HOME, /tmp and the app's data folder that changed while typing, and
// searches them for the typed text. Expected: no input data in any file.
// Run: xvfb-run -a -s "-screen 0 1920x1080x24" node tools/e2e/privacy.e2e.js
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const SECRET = 'glasskeysprivacyprobe';

function walk(dir, since, out) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    return out;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isSymbolicLink()) continue;
    if (e.isDirectory()) {
      if (['node_modules', '.git', 'proc'].includes(e.name)) continue;
      walk(p, since, out);
    } else {
      try {
        if (fs.statSync(p).mtimeMs >= since) out.push(p);
      } catch (err) { /* vanished */ }
    }
  }
  return out;
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-privacy-'));
  const { defaultConfig } = require(path.join(ROOT, 'src', 'main', 'defaults'));
  const c = defaultConfig();
  c.overlayWindow.enabled = true;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  const app = spawn(path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron'), [ROOT, '--no-sandbox', '--background'], {
    env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir }), stdio: 'ignore'
  });
  await sleep(6000);
  const since = Date.now();
  await sleep(50);
  for (let round = 0; round < 3; round++) {
    execSync(`xdotool type --delay 15 ${SECRET}`);
    execSync('xdotool key w a s d space shift+w ctrl+a Tab');
    execSync('xdotool click 1 click 3 click 4 click 5');
    execSync('xdotool mousemove_relative -- 40 10 mousemove_relative -- -40 -10');
  }
  await sleep(4000); // give any lazy writer time to flush
  const changed = [os.homedir(), os.tmpdir(), dir].flatMap((d) => walk(d, since, []))
    .filter((p, i, a) => a.indexOf(p) === i)
    .filter((p) => !p.includes('claude-0')); // this tool's own scratch files
  const hits = changed.filter((p) => {
    try {
      return fs.readFileSync(p).includes(SECRET);
    } catch (err) {
      return false;
    }
  });
  app.kill();
  console.log(`files changed while typing: ${changed.length}`);
  for (const p of changed) console.log('  ' + p.replace(dir, '<app data>'));
  console.log(hits.length ? `INPUT FOUND IN: ${hits.join(', ')}` : 'typed text found in no file: OK');
  process.exit(hits.length ? 1 : 0);
})();
