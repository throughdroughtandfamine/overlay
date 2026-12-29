// Contact sheet: every theme (or the given ones) over a game-like backdrop, with W and
// Shift held, M1 clicked and the mouse moving. For reviewing looks; not a test.
// Usage: node tools/shots/sheet.js out.png [--layout file.glasskeys.json] [--set key=value ...] [themeId ...]
const fs = require('fs');
const path = require('path');
const { startFixture } = require('../bench/fixture');
const { defaultProfile } = require('../../src/main/defaults');
const { loadThemes, resolveTheme } = require('../../src/main/themes');
const GKLayout = require('../../src/shared/layout');
const { chromium } = require('playwright');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const args = process.argv.slice(2);
const out = args.shift() || 'sheet.png';
let profile = defaultProfile();
const sets = [];
const ids = [];
for (let i = 0; i < args.length; i++) {
  if (args[i] === '--layout') profile = JSON.parse(fs.readFileSync(args[++i], 'utf8')).profile;
  else if (args[i] === '--set') sets.push(args[++i]);
  else ids.push(args[i]);
}
for (const s of sets) {
  const [k, v] = s.split('=');
  const parts = k.split('.');
  let o = profile;
  while (parts.length > 1) o = o[parts.shift()];
  o[parts[0]] = JSON.parse(v);
}

// A bright sky over a dark field: legibility on both.
const BACKDROP = `linear-gradient(180deg, #6f9fd8 0%, #b9d3ec 38%, #e9d7b0 46%, #59703c 50%, #2e4423 72%, #1b2716 100%)`;

(async () => {
  const themes = loadThemes();
  const list = ids.length ? ids : Object.keys(themes).filter((id) => !themes[id].retired).sort();
  const browser = await chromium.launch();
  const shots = [];
  for (const id of list) {
    const p = JSON.parse(JSON.stringify(profile));
    p.theme = id;
    const theme = resolveTheme(themes, id, p.themeOverrides);
    const size = GKLayout.outerSize(p.layout, theme);
    const fx = await startFixture({ profile: p });
    const page = await browser.newPage({ viewport: size, deviceScaleFactor: 2 });
    await page.goto(`http://127.0.0.1:${fx.port}/?role=preview`);
    await page.addStyleTag({ content: `html { background: ${BACKDROP} !important; min-height: 100%; }` });
    await page.evaluate(() => document.fonts.ready);
    await sleep(700);
    for (const k of ['w', 'lshift', 'up']) fx.hub.key(k, true);
    fx.hub.key('m1', true);
    for (let i = 0; i < 12; i++) {
      fx.move(9, -5);
      await sleep(8);
    }
    fx.hub.wheel('up');
    await sleep(200);
    const file = path.join(path.dirname(path.resolve(out)), `.sheet-${id}.png`);
    await page.screenshot({ path: file });
    shots.push({ id, name: theme.name || id, file, w: size.width, h: size.height });
    await page.close();
    await fx.close();
  }
  const cols = Math.min(3, shots.length);
  const html = `<body style="margin:0;background:#0d0f14;font:600 13px system-ui;color:#c9cfdb">
    <div style="display:grid;grid-template-columns:repeat(${cols},auto);gap:14px;padding:14px">
    ${shots.map((s) => `<figure style="margin:0"><img src="data:image/png;base64,${fs.readFileSync(s.file).toString('base64')}" style="width:${s.w}px;height:${s.h}px;display:block;border-radius:6px"><figcaption style="padding:5px 2px">${s.name}</figcaption></figure>`).join('')}
    </div></body>`;
  const sheet = await browser.newPage({ viewport: { width: 400, height: 300 }, deviceScaleFactor: 1 });
  await sheet.setContent(html);
  await sleep(300);
  await sheet.screenshot({ path: out, fullPage: true });
  for (const s of shots) fs.rmSync(s.file);
  await browser.close();
  console.log(`${shots.length} themes -> ${out}`);
})();
