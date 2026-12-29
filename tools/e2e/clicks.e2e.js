// Linux dev check (Xvfb + Playwright): clicks every switch and option button in
// every settings tab of the real app and checks that config.json changes, then
// creates a profile by typing a name and pressing Enter.
// Run: xvfb-run -a -s "-screen 0 1920x1080x24" node tools/e2e/clicks.e2e.js
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-clicks-'));
  const file = path.join(dir, 'config.json');
  // Start with the on-screen window on: turning it on from settings restarts the app (GPU).
  const seed = require(path.join(ROOT, 'src', 'main', 'defaults')).defaultConfig();
  seed.overlayWindow.enabled = true;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(seed));
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: [ROOT, '--no-sandbox'],
    env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir })
  });
  let win = app.windows().find((w) => w.url().includes('settings'));
  while (!win) win = (await app.waitForEvent('window')).url().includes('settings') ? app.windows().find((w) => w.url().includes('settings')) : null;
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.setViewportSize({ width: 1280, height: 800 });
  await win.waitForSelector('.ptabs'); // opens on Customise
  await win.click('#modeSeg >> text=Advanced'); // every control shows
  const read = () => fs.readFileSync(file, 'utf8');
  const failures = [];
  // the profile menu opens above the preview; Escape closes it
  await win.click('#profileMenuBtn');
  await win.waitForTimeout(350); // it fades in and out
  const reachable = await win.evaluate(() => [...document.querySelectorAll('#profileMenu button')].every((b) => {
    const r = b.getBoundingClientRect();
    return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b;
  }));
  await win.keyboard.press('Escape');
  await win.waitForTimeout(350);
  if (!reachable || !(await win.locator('#profileMenu').isHidden())) failures.push('profile menu');
  let checked = 0;

  async function clickAndCheck(locator, label) {
    const before = read();
    await locator.click();
    await sleep(450);
    checked++;
    if (read() === before) failures.push(label);
  }

  // panel sections of Customise, then the Setup and Advanced tabs
  const go = async (name) => {
    if (['Setup', 'Advanced', 'Customise'].includes(name)) await win.click(`.side >> text=${name}`);
    else {
      await win.click('.side >> text=Customise');
      await win.click(`.ptabs >> text=${name}`);
    }
    await sleep(400);
  };
  for (const tab of ['Theme', 'Keys', 'Mouse', 'Motion', 'Setup', 'Advanced']) {
    await go(tab);
    await sleep(100);
    await win.evaluate(() => document.querySelectorAll('main details').forEach((d) => (d.open = true)));
    const switches = await win.locator('main .switch input').count();
    for (let i = 0; i < switches; i++) {
      const sw = win.locator('main .switch input').nth(i);
      const label = await win.locator('main .row:has(.switch)').nth(i).locator('label').innerText();
      if (process.env.DEBUG_CLICKS) console.log('clicking', tab, label);
      await clickAndCheck(sw, `${tab} > switch "${label}"`);
      await clickAndCheck(win.locator('main .switch input').nth(i), `${tab} > switch "${label}" (back)`);
    }
    const segs = win.locator('main .card .seg button:not(.on)');
    const n = await segs.count();
    for (let i = 0; i < n; i++) {
      const b = win.locator('main .card .seg button:not(.on)').first();
      const text = await b.innerText();
      await clickAndCheck(b, `${tab} > option "${text}"`);
    }
  }

  // Idle fade survives a preset change.
  await go('Motion');
  const fade = win.locator('main .row', { hasText: 'Fade after' }).locator('input[type=number]');
  await fade.fill('5');
  await fade.press('Tab');
  await sleep(500);
  await win.locator('main .seg button:not(.on)', { hasText: 'Snappy' }).click();
  await sleep(500);
  checked++;
  const anim = JSON.parse(read()).profiles.Default.animation;
  if (anim.idleFadeSec !== 5 || anim.preset !== 'snappy') failures.push('Animation > idle fade kept across presets');

  // Theme: a theme tile and the See-through slider.
  await go('Theme');
  await win.locator('.tile:not(.sel)').first().click();
  await sleep(500);
  checked++;
  if (JSON.parse(read()).profiles.Default.theme === 'clear-glass') failures.push('Look > theme tile');
  const see = win.locator('main .row', { hasText: 'See-through' }).first().locator('input[type=number]');
  await see.fill('100');
  await see.press('Tab');
  await sleep(500);
  checked++;
  if (JSON.parse(read()).profiles.Default.themeOverrides.fill !== 0) failures.push('Look > See-through 100%');

  // Accent dot, then the colour picker's hex field.
  await win.locator('.dots .dot:not(.sel):not(.custom)').nth(2).click();
  await sleep(500);
  checked++;
  if (!/gradient/.test((JSON.parse(read()).profiles.Default.themeOverrides.colors || {}).pressed || '')) failures.push('Look > accent colour');
  await win.locator('.crow', { hasText: 'Key border' }).locator('.csw').click();
  await win.locator('.pk-hex').fill('#22e6ff');
  await win.locator('.pk-hex').press('Enter');
  await sleep(500);
  checked++;
  if (!/34, 230, 255|#22e6ff/.test(JSON.parse(read()).profiles.Default.themeOverrides.colors.idleBorder)) failures.push('Look > colour picker hex');
  await win.keyboard.press('Escape');

  // Setup > NVIDIA: click a spot on the screen map.
  await win.click('.side >> text=Setup');
  await win.click('.setup-head .seg >> text=NVIDIA');
  await win.waitForSelector('.smap .ov');
  await win.locator('.smap .anchor.a-tl').click();
  await sleep(500);
  checked++;
  const pos = Object.values(JSON.parse(read()).overlayWindow.positions)[0] || {};
  if (pos.fx !== 0 || pos.fy !== 0) failures.push('Setup > NVIDIA > top-left spot');

  // Two slider edits in a row, then typing a key label one character at a time.
  await go('Theme');
  for (const v of ['60', '66']) {
    const box = win.locator('main .row', { hasText: 'Key size' }).locator('input[type=number]');
    await box.fill(v);
    await box.press('Tab');
    await sleep(500);
    checked++;
    if (JSON.parse(read()).profiles.Default.themeOverrides.keySize !== Number(v)) failures.push(`Theme > Key size = ${v}`);
  }
  await go('Layout');
  await win.click('#editBtn');
  await sleep(500);
  await win.locator('#editLayer .ek[title="Q"]').click();
  await sleep(400);
  await win.locator('#inspLabel').fill('');
  await win.locator('#inspLabel').pressSequentially('ABIL', { delay: 120 });
  await sleep(600);
  checked++;
  if (!JSON.parse(read()).profiles.Default.layout.keys.some((k) => k.label === 'ABIL')) failures.push('Layout > typing a key label');

  // Undo brings the label back; a template replaces the layout (no dialog, an Undo toast).
  await win.locator('#undoBtn').click();
  await sleep(500);
  checked++;
  if (!JSON.parse(read()).profiles.Default.layout.keys.some((k) => k.label === 'Q')) failures.push('Layout > Undo');
  await win.locator('select[aria-label="Start from a layout"]').selectOption({ label: 'WASD Minimal' });
  await sleep(600);
  checked++;
  if (JSON.parse(read()).profiles.Default.layout.keys.length !== 5) failures.push('Layout > Start from WASD Minimal');
  await win.locator('#toast button', { hasText: 'Undo' }).click();
  await sleep(600);
  checked++;
  if (JSON.parse(read()).profiles.Default.layout.keys.length === 5) failures.push('Layout > toast Undo');

  // Hotkey recorder: click the field, press the combination.
  await win.click('.side >> text=Advanced');
  await sleep(400);
  await win.locator('.hk').first().click();
  await win.keyboard.press('Control+Alt+K');
  await sleep(500);
  checked++;
  if (JSON.parse(read()).hotkeys.toggleEdit !== 'CommandOrControl+Alt+K') failures.push('Advanced > record hotkey');

  // New profile: type a name and press Enter.
  await win.click('#profileMenuBtn');
  await win.click('#profileMenu >> text=New profile');
  await win.fill('#dlgInput', 'Typed Name');
  await win.press('#dlgInput', 'Enter');
  await sleep(600);
  checked++;
  if (!JSON.parse(read()).profiles['Typed Name']) failures.push('New profile: Enter in the name box');

  await app.close();
  console.log(`controls checked: ${checked}`);
  console.log(failures.length ? 'NO EFFECT:\n  ' + failures.join('\n  ') : 'every click changed the config: OK');
  console.log('page errors:', errors.length ? errors : 'none');
  process.exit(failures.length || errors.length ? 1 : 0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
