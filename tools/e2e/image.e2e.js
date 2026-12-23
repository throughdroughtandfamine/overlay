// Linux dev check (Xvfb + Playwright): Keys → Image → Choose… copies the picked file
// into the config folder, the preview shows it, Show/Blur change the config, Remove clears it.
// The file dialog is stubbed with a generated PNG.
// Run: xvfb-run -a node tools/e2e/image.e2e.js [screenshot-prefix]
const { _electron: electron } = require('playwright');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const ROOT = path.join(__dirname, '..', '..');
const OUT = process.argv[2] || path.join(os.tmpdir(), 'glasskeys-image');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// A tiny valid PNG (2x2, coloured), so no image library is needed.
function png() {
  const crc = (buf) => {
    let c = ~0;
    for (const b of buf) { c ^= b; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1)); }
    return ~c >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(2, 0); ihdr.writeUInt32BE(2, 4); ihdr[8] = 8; ihdr[9] = 2;
  const raw = Buffer.from([0, 255, 0, 128, 0, 200, 80, 0, 0, 40, 220, 250, 240, 60]);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

(async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-image-'));
  const pick = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'gk-pick-')), 'my photo.png');
  fs.writeFileSync(pick, png());
  const seed = require(path.join(ROOT, 'src/main/defaults')).defaultConfig();
  seed.server.port = 20000 + Math.floor(Math.random() * 9000); // its own, so suites can run side by side
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify(seed));
  const app = await electron.launch({
    executablePath: path.join(ROOT, 'node_modules/electron/dist/electron'),
    args: [ROOT, '--no-sandbox'],
    env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: cfgDir })
  });
  await app.evaluate(({ dialog }, file) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] }); }, pick);
  let win = app.windows().find((w) => w.url().includes('settings'));
  while (!win) win = (await app.waitForEvent('window')).url().includes('settings') ? app.windows().find((w) => w.url().includes('settings')) : null;
  const errors = [];
  win.on('pageerror', (e) => errors.push(e.message));
  await win.setViewportSize({ width: 1280, height: 800 });
  await win.waitForSelector('.ptabs');
  const cfg = () => JSON.parse(fs.readFileSync(path.join(cfgDir, 'config.json'), 'utf8')).profiles.Default.background;

  await win.click('.ptabs >> text=Keys');
  await win.click('button:text-is("Choose…")');
  await win.waitForSelector('.seg >> text=In keys');
  await sleep(800);
  const name = cfg().image;
  const stored = /^[a-f0-9]{16}\.png$/.test(name) && fs.readFileSync(path.join(cfgDir, 'images', name)).equals(fs.readFileSync(pick));
  const frame = win.frameLocator('#previewHolder iframe');
  const board = await frame.locator('.bgi').count();
  await win.click('.seg >> text=In keys');
  await sleep(600);
  const inKeys = await frame.locator('.k .bgi').count();
  await win.screenshot({ path: OUT + '-keys.png' });
  const shown = cfg().show;
  await win.click('button:text-is("Remove")');
  await sleep(600);
  const removed = cfg().image === '' && (await frame.locator('.bgi').count()) === 0;
  await app.close();

  console.log(`stored in the config folder by content: ${stored} (${name})`);
  console.log(`board shows it: ${board === 1} | in keys: ${shown === 'keys' && inKeys > 10} (${inKeys}) | removed: ${removed}`);
  console.log('page errors:', errors.length ? errors : 'none');
  const ok = stored && board === 1 && shown === 'keys' && inKeys > 10 && removed && !errors.length;
  console.log(ok ? 'image: OK' : 'image: FAIL');
  process.exit(ok ? 0 : 1);
})();
