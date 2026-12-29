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
  await win.setViewportSize({ width: 1280, height: 800 });
  await win.waitForSelector('.ptabs'); // opens on Customise
  await sleep(800);
  await win.screenshot({ path: OUT + '-customise.png' });
  await win.click('#editBtn');
  await win.waitForSelector('#editLayer .ek');
  await sleep(300);
  await win.screenshot({ path: OUT + '-layout.png' });
  console.log('keys in editor:', await win.locator('#editLayer .ek[data-i]').count());

  // select W, drag it right by two units and down by three (one unit = Q to W on screen)
  const w = win.locator('#editLayer .ek[title="W"]');
  const box = await w.boundingBox();
  const unit = box.x - (await win.locator('#editLayer .ek[title="Q"]').boundingBox()).x;
  await win.mouse.move(box.x + 10, box.y + 10);
  await win.mouse.down();
  await win.mouse.move(box.x + 10 + unit * 2, box.y + 10 + unit * 3, { steps: 6 });
  await win.mouse.up();
  await sleep(600);
  const saved = JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
  const wKey = saved.profiles.Default.layout.keys.find((k) => k.label === 'W');
  console.log('W after drag (saved):', wKey.x, wKey.y);

  // + Key: each press adds a key side by side until Esc; double-click renames; pressed colour per key
  {
    const keysNow = () => JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8')).profiles.Default.layout.keys;
    const n0 = keysNow().length;
    await win.click('text=+ Key');
    for (const k of ['g', 'h', 'Escape']) {
      await sleep(400);
      execSync('xdotool key ' + k);
    }
    await sleep(700);
    const added = keysNow().slice(n0);
    await win.locator('#editLayer .ek[title="G"]').dblclick();
    await sleep(200);
    await win.keyboard.press('Control+a');
    await win.keyboard.type('GO');
    await win.keyboard.press('Enter');
    await sleep(600);
    const renamed = keysNow().some((k) => k.label === 'GO');
    await win.locator('#editLayer .ek[title="GO"]').click();
    await sleep(300);
    await win.click('.row[data-k^="pressed colour"] .dot[title="#ff5f6d"]');
    await sleep(600);
    const colored = keysNow().find((k) => k.label === 'GO').color;
    const fr = win.frames().find((f) => f.url().includes('role=preview'));
    const press = await fr.evaluate(() => [...document.querySelectorAll('.k')].find((k) => k.textContent.includes('GO'))?.style.getPropertyValue('--press'));
    await win.screenshot({ path: OUT + '-layout2.png' });
    const ok = added.length === 2 && added[0].codes[0] === 'g' && added[1].x === added[0].x + 1 && added[1].y === added[0].y && renamed && colored === '#ff5f6d' && /#ff5f6d/.test(press);
    console.log('add, rename, colour:', ok ? 'OK' : 'FAIL ' + JSON.stringify({ added, renamed, colored, press }));
  }

  // Editor: marquee picks keys, Align top lines them up, arrows move the group, guides show while dragging
  {
    const keysNow = () => JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8')).profiles.Default.layout.keys;
    const q = await win.$('#editLayer .ek[data-i="1"]'); // Q
    const qb = await q.boundingBox();
    // a box from empty space above-left of Q down through the second row
    await win.mouse.move(qb.x - 4, qb.y - 4);
    await win.mouse.down();
    await win.mouse.move(qb.x + qb.width * 3.2, qb.y + qb.height * 1.6, { steps: 6 });
    await win.mouse.up();
    const n = await win.$$eval('.ek.sel', (x) => x.length);
    await win.click('button:text-is("Top")');
    await sleep(400);
    await win.screenshot({ path: OUT + '-multi.png' });
    const picked = await win.$$eval('.ek.sel', (x) => x.map((e) => +e.dataset.i));
    const ys = new Set(keysNow().filter((k, i) => picked.includes(i)).map((k) => k.y));
    await win.focus('#editLayer');
    const before = keysNow().filter((k, i) => picked.includes(i)).map((k) => k.x);
    await win.keyboard.press('ArrowRight');
    await sleep(500);
    const after = keysNow().filter((k, i) => picked.includes(i)).map((k) => k.x);
    await win.keyboard.press('Control+z');
    await win.keyboard.press('Control+z');
    await sleep(400);
    await win.keyboard.press('Control+a');
    const all = await win.$$eval('.ek.sel', (x) => x.length);
    await win.keyboard.press('Escape');
    // drag W (row 0) a little: it lines up with Q's top edge, so a guide shows
    const w = await (await win.$('.ek[data-i="2"]')).boundingBox();
    await win.mouse.move(w.x + 10, w.y + 10);
    await win.mouse.down();
    await win.mouse.move(w.x + 10 + 70, w.y + 10, { steps: 5 });
    const guidesShown = await win.$$eval('.guide', (x) => x.length);
    await win.mouse.up();
    await win.keyboard.press('Control+z');
    const ok = n >= 4 && ys.size === 1 && after.every((x, i) => x === before[i] + 0.25) && all === keysNow().length && guidesShown > 0;
    console.log('editor multi-select:', ok ? 'OK' : 'FAIL ' + JSON.stringify({ n, ys: [...ys], before, after, all, guidesShown }));
  }

  await win.click('#editBtn'); // done editing
  // Customise: click the mouse on the preview -> Mouse section; star a theme -> first tile;
  // own screenshot as backdrop; Compare doesn't save anything; Size buttons scale.
  {
    const cfgNow = () => JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8'));
    await sleep(400);
    await win.click('#editLayer .hit.mouse');
    await sleep(300);
    const jumped = await win.getAttribute('.ptabs button.on', 'data-s');
    await win.click('.mstyle[title="Pro"]');
    await sleep(500);
    const shape = cfgNow().profiles.Default.layout.mouse.shape;
    await win.click('.ptabs >> text=Theme');
    await sleep(300);
    const tile = win.locator('.tile', { hasText: 'Terminal' });
    await tile.hover();
    await tile.locator('.star').click();
    await sleep(300);
    const firstTile = await win.locator('.tile .tname').first().textContent(); // may be off screen
    await win.setInputFiles('#bdFile', path.join(ROOT, 'docs', 'hero.png'));
    await sleep(800);
    const bd = await win.getAttribute('#preview', 'class');
    const before = JSON.stringify(cfgNow());
    const cb = await win.locator('#compareBtn').boundingBox();
    await win.mouse.move(cb.x + 10, cb.y + 10);
    await win.mouse.down();
    await sleep(300);
    await win.screenshot({ path: OUT + '-compare.png' });
    await win.mouse.up();
    await sleep(300);
    const unchanged = JSON.stringify(cfgNow()) === before;
    await win.click('.row[data-k^="size"] .seg >> text=L');
    await sleep(500);
    const scale = cfgNow().profiles.Default.themeOverrides.scale;
    const ok = jumped === 'mouse' && shape === 'pro' && firstTile === 'Terminal' && /bd-image/.test(bd) && unchanged && scale === 1.3;
    console.log('customise:', ok ? 'OK' : 'FAIL ' + JSON.stringify({ jumped, shape, firstTile, bd, unchanged, scale }));
  }
  for (const sec of ['Theme', 'Keys', 'Layout', 'Mouse', 'Motion']) {
    await win.click(`.ptabs >> text=${sec}`);
    await sleep(500);
    await win.screenshot({ path: OUT + '-' + sec.toLowerCase() + '.png' });
  }
  for (const tab of ['Setup', 'Advanced']) {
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
  // Look -> Save as theme: writes a user theme and switches the profile to it
  await win.click('.side >> text=Customise');
  await win.click('.ptabs >> text=Theme');
  await win.click('text=Save as theme…');
  await win.fill('#dlgInput', 'My Look');
  await win.press('#dlgInput', 'Enter');
  await sleep(1200);
  const themeFile = fs.existsSync(path.join(cfgDir, 'themes', 'my-look.json'));
  const now = JSON.parse(fs.readFileSync(file, 'utf8')).profiles.Default;
  console.log('save as theme:', themeFile && now.theme === 'my-look' && !Object.keys(now.themeOverrides || {}).length ? 'OK' : 'FAIL ' + JSON.stringify({ themeFile, theme: now.theme }));
  // A preview that never draws says so instead of staying blank.
  {
    const fine = await win.locator('#previewNote').innerText();
    const nErr = errors.length;
    await win.route('**/overlay.js', (r) => r.abort());
    await win.frames().find((f) => f.url().includes('role=preview')).evaluate(() => location.reload());
    await sleep(6500);
    const stuck = await win.locator('#previewNote').innerText();
    await win.unroute('**/overlay.js');
    errors.splice(nErr); // the blocked request's error is expected
    console.log('preview not loading note:', fine === '' && /not loading/.test(stuck) ? 'OK' : 'FAIL ' + JSON.stringify({ fine, stuck }));
  }
  console.log('page errors:', errors.length ? errors : 'none');
  await app.close();
  console.log('main log:', logs.join('').split('\n').filter((l) => l && !/dbus|Fontconfig|libva|gpu_|viz_main|ERROR:.*(bus|sandbox)/i.test(l)).slice(0, 10).join('\n'));
})().catch((e) => { console.error('E2E FAIL', e); process.exit(1); });
