// Linux dev check (Xvfb + xdotool + Playwright): drives the real Electron app.
// Run: xvfb-run -a node tools/e2e/<file> <screenshot-prefix>
const { _electron: electron } = require('playwright');
const fs = require('fs'); const os = require('os'); const path = require('path');
const { execSync } = require('child_process');
const ROOT = path.join(__dirname, '..', '..');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const cfgDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-hk-'));
  const { defaultConfig } = require(path.join(ROOT, 'src/main/defaults'));
  const c = defaultConfig(); c.overlayWindow.enabled = true;
  fs.writeFileSync(path.join(cfgDir, 'config.json'), JSON.stringify(c));
  const app = await electron.launch({ executablePath: ROOT + '/node_modules/electron/dist/electron', args: [ROOT, '--no-sandbox', '--background'], env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: cfgDir }) });
  await sleep(2500);
  const info = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().map((w) => ({ t: w.getTitle(), visible: w.isVisible(), focusable: w.isFocusable() })));
  console.log('start (--background, window enabled):', JSON.stringify(await info()));
  execSync('xdotool key ctrl+alt+shift+h'); await sleep(500);
  console.log('after hide hotkey:', JSON.stringify(await info()));
  execSync('xdotool key ctrl+alt+shift+h'); await sleep(500);
  console.log('after show hotkey:', JSON.stringify(await info()));
  execSync('xdotool key ctrl+alt+shift+e'); await sleep(500);
  console.log('after edit hotkey:', JSON.stringify(await info()));
  execSync('xdotool key ctrl+alt+shift+e'); await sleep(300);
  console.log('after edit off:', JSON.stringify(await info()));
  await app.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
