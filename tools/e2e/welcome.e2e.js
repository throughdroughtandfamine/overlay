// Linux dev check (Xvfb + Playwright): a brand-new config opens the first-run setup;
// OBS, a layout and a theme are picked, Done saves them and opens Customise.
// Run: xvfb-run -a node tools/e2e/welcome.e2e.js [screenshot-prefix]
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ROOT = path.join(__dirname, '..', '..');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'glasskeys-welcome');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-welcome-'));
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: [ROOT, '--no-sandbox'],
    env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: cfgDir })
  });
  let win = app.windows().find((w) => w.url().includes('settings'));
  while (!win) win = (await app.waitForEvent('window')).url().includes('settings') ? app.windows().find((w) => w.url().includes('settings')) : null;
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.setViewportSize({ width: 1280, height: 800 });
  await win.waitForSelector('.welcome');
  await win.screenshot({ path: OUT + '-1.png' });
  await win.click('.choice >> text=OBS');
  await win.waitForSelector('text=Pick a layout');
  await win.screenshot({ path: OUT + '-2.png' });
  await win.click('.choice >> text=FPS Compact');
  await win.waitForSelector('text=Pick a look');
  await win.click('.tile >> text=Esports');
  await sleep(300);
  await win.screenshot({ path: OUT + '-3.png' });
  const href = await win.getAttribute('.dragobs', 'href');
  await win.click('button:text-is("Done")');
  await win.waitForSelector('.ptabs'); // Customise
  await sleep(500);
  const c = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
  const fps = JSON.parse(fs.readFileSync(path.join(ROOT, 'profiles/fps-compact.glasskeys.json'), 'utf8')).profile.layout;
  const p = c.profiles[c.activeProfile];
  const ok = c.welcome === false && !c.overlayWindow.enabled && p.theme === 'esports' &&
    JSON.stringify(p.layout.keys) === JSON.stringify(fps.keys) && /layer-width=\d+&layer-height=\d+/.test(href);
  console.log('first run:', ok ? 'OK' : 'FAIL ' + JSON.stringify({ welcome: c.welcome, theme: p.theme, href }));
  console.log('page errors:', errors.length ? errors : 'none');
  await app.close();
  process.exit(ok && !errors.length ? 0 : 1);
})().catch((e) => { console.error('E2E FAIL', e); process.exit(1); });
