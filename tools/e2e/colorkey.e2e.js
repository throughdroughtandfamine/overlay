// Linux dev check (Xvfb + xdotool + Playwright): colour-key window for OBS
// Window Capture + Color Key. Grabs the window's real pixels and checks the
// background is exactly the key colour, keys carry no key-colour tint, and the
// hide hotkey leaves only key colour. Writes <prefix>-colorkey.png.
// Run: xvfb-run -a -s "-screen 0 1920x1080x24" node tools/e2e/colorkey.e2e.js <prefix>
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');

const ROOT = path.join(__dirname, '..', '..');
const KEY = [0, 255, 0];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function grab(app, file) {
  const r = await app.evaluate(async ({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.getTitle() === 'GlassKeys Capture');
    const img = await w.webContents.capturePage();
    return { bgra: img.toBitmap().toString('base64'), png: img.toPNG().toString('base64') };
  });
  if (file) fs.writeFileSync(file, Buffer.from(r.png, 'base64'));
  return r;
}

// Share of pixels that are exactly the key colour, and of the rest, how many
// lean towards it (what a Color Key filter would leave as a tinted fringe).
function analyse({ bgra }) {
  const px = Buffer.from(bgra, 'base64');
  let key = 0, tinted = 0, other = 0;
  for (let i = 0; i < px.length; i += 4) {
    const b = px[i], g = px[i + 1], r = px[i + 2];
    if (Math.abs(r - KEY[0]) + Math.abs(g - KEY[1]) + Math.abs(b - KEY[2]) < 30) key++;
    else if (g > r + 40 && g > b + 40) tinted++;
    else other++;
  }
  const n = px.length / 4;
  return { keyShare: key / n, tintedShare: tinted / Math.max(1, tinted + other) };
}

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-key-'));
  const { defaultConfig } = require(path.join(ROOT, 'src', 'main', 'defaults'));
  const c = defaultConfig();
  c.overlayWindow.enabled = true;
  c.overlayWindow.keyColor = '#00ff00';
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: [ROOT, '--no-sandbox', '--background'],
    env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir })
  });
  for (let i = 0; i < 40 && !(await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.getTitle() === 'GlassKeys Capture'))); i++) await sleep(250);
  await sleep(1500); // page loaded and painted
  const failures = [];
  const props = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), top: w.isAlwaysOnTop(), focusable: w.isFocusable(), visible: w.isVisible() })));
  const win = props.find((p) => p.title === 'GlassKeys Capture');
  if (!win) failures.push('no window titled "GlassKeys Capture"');
  else if (win.top || !win.focusable || !win.visible) failures.push('capture window should be a normal, visible window: ' + JSON.stringify(win));

  execSync('xdotool keydown w');
  await sleep(400);
  const held = analyse(await grab(app, process.argv[2] ? process.argv[2] + '-colorkey.png' : null));
  execSync('xdotool keyup w');
  console.log(`key colour: ${(held.keyShare * 100).toFixed(1)} % of the window; tinted fringe: ${(held.tintedShare * 100).toFixed(2)} % of key pixels`);
  if (held.keyShare < 0.2) failures.push('background is not the key colour');
  if (held.tintedShare > 0.01) failures.push('keys are tinted by the key colour');

  execSync('xdotool key ctrl+alt+shift+h');
  await sleep(500);
  const hidden = analyse(await grab(app));
  const stillThere = (await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().some((w) => w.getTitle() === 'GlassKeys Capture' && w.isVisible())));
  console.log(`hidden: key colour ${(hidden.keyShare * 100).toFixed(1)} %, window still capturable: ${stillThere}`);
  if (hidden.keyShare < 0.999 || !stillThere) failures.push('hide hotkey should leave only key colour in a visible window');

  await app.close();
  console.log(failures.length ? 'FAIL:\n  ' + failures.join('\n  ') : 'colour-key window: OK');
  process.exit(failures.length ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
