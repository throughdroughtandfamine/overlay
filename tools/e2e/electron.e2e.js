// Linux dev check (Xvfb + xdotool + Playwright): drives the real Electron app.
// Run: xvfb-run -a node tools/e2e/<file> <screenshot-prefix>
// Drives the real GlassKeys Electron app: settings window, overlay window,
// live config, key capture, tabs. Screenshots go to argv[2] (default: the temp folder).
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execSync } = require('child_process');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'glasskeys-e2e'); // screenshot prefix
const ROOT = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-e2e-'));
  // Start with the on-screen window on: turning it on from settings restarts the app (GPU).
  const seed = require(path.join(ROOT, 'src', 'main', 'defaults')).defaultConfig();
  seed.overlayWindow.enabled = true;
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify(seed));
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: [ROOT, '--no-sandbox'],
    env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: cfgDir })
  });
  const logs = [];
  app.process().stdout.on('data', (d) => logs.push(String(d)));
  app.process().stderr.on('data', (d) => logs.push(String(d)));
  let win = app.windows().find((w) => w.url().includes('settings'));
  while (!win) win = (await app.waitForEvent('window')).url().includes('settings') ? app.windows().find((w) => w.url().includes('settings')) : null;
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  win.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await win.setViewportSize({ width: 1080, height: 720 });
  await win.waitForSelector('.setup-head'); // opens on Setup
  await win.click('.side >> text=Layout');
  await win.waitForSelector('.editor .ek');
  await sleep(500);
  await win.screenshot({ path: OUT + '-layout.png' });
  console.log('keys in editor:', await win.locator('.editor .ek').count());

  // select W, drag it right by one unit
  const w = win.locator('.editor .ek', { hasText: /^W$/ });
  const box = await w.boundingBox();
  await win.mouse.move(box.x + 20, box.y + 20);
  await win.mouse.down();
  await win.mouse.move(box.x + 20 + 52 * 2, box.y + 20 + 52 * 3, { steps: 6 });
  await win.mouse.up();
  await sleep(600);
  const saved = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
  const wKey = saved.profiles.Default.layout.keys.find((k) => k.label === 'W');
  console.log('W after drag (saved):', wKey.x, wKey.y);

  // + Key with key capture (xdotool presses "g")
  await win.click('text=+ Key');
  await sleep(300);
  execSync('xdotool key g');
  await sleep(600);
  const saved2 = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
  console.log('added key:', JSON.stringify(saved2.profiles.Default.layout.keys.slice(-1)[0]));
  await win.screenshot({ path: OUT + '-layout2.png' });

  for (const tab of ['Setup', 'Look', 'Mouse', 'Animation', 'Games', 'Advanced']) {
    await win.click(`.side >> text=${tab}`);
    await sleep(800);
    await win.screenshot({ path: OUT + '-' + tab.toLowerCase() + '.png' });
  }

  // enable the on-screen overlay window from Output
  await win.click('.side >> text=Setup');
  await sleep(300);
  await sleep(1500);
  const windows = app.windows();
  console.log('windows:', windows.map((p) => p.url()));
  const ov = windows.find((p) => p.url().includes('role=window'));
  if (ov) {
    execSync('xdotool keydown w keydown space');
    await sleep(250);
    await ov.screenshot({ path: OUT + '-overlaywin.png' });
    execSync('xdotool keyup w keyup space');
    const bounds = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ title: w.getTitle(), b: w.getBounds(), top: w.isAlwaysOnTop(), focusable: w.isFocusable() })));
    console.log('bounds:', JSON.stringify(bounds));
  }
  // hot reload from file: change theme
  const file = path.join(cfgDir, 'config.json');
  const c = JSON.parse(fs.readFileSync(file, 'utf8'));
  c.profiles.Default.theme = 'neon-glass';
  fs.writeFileSync(file, JSON.stringify(c, null, 2));
  await sleep(800);
  if (ov) await ov.screenshot({ path: OUT + '-overlaywin-neon.png' });
  console.log('page errors:', errors.length ? errors : 'none');
  await app.close();
  console.log('main log:', logs.join('').split('\n').filter((l) => l && !/dbus|Fontconfig|libva|gpu_|viz_main|ERROR:.*(bus|sandbox)/i.test(l)).slice(0, 10).join('\n'));
})().catch((e) => { console.error('E2E FAIL', e); process.exit(1); });
