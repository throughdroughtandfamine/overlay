// Real-browser harness: serves the overlay from the real server/hub, replays
// synthetic input (1 kHz mouse circle, key taps, a held key) and records:
//   * rAF frame intervals (p50/p95/p99/max) and dropped frames
//   * per-frame overlay work (engine + DOM writes), p50/p95/p99
//   * layout / style / paint work during animation (Chromium trace)
//   * frames and main-thread CPU while idle (should be ~0)
// Usage: node tools/bench/browser.js [--uncapped] [--part 0/3] (part: only every third case, to split the run)
// Needs Playwright with Chromium (npm i -g playwright, or set NODE_PATH).
const { startFixture } = require('./fixture');
const { defaultProfile } = require('../../src/main/defaults');

let chromium;
try {
  ({ chromium } = require('playwright'));
} catch (err) {
  console.log('browser bench skipped: playwright is not installed (npm i -g playwright)');
  process.exit(0);
}

const uncapped = process.argv.includes('--uncapped');
const partArg = process.argv.indexOf('--part');
const [part, parts] = partArg > 0 ? process.argv[partArg + 1].split('/').map(Number) : [0, 1];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const pct = (a, p) => {
  const s = Float64Array.from(a).sort();
  return s.length ? s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] : 0;
};

async function runStyle(browser, style, theme, mutate) {
  const profile = defaultProfile();
  profile.layout.mouse.movement.style = style;
  if (theme) profile.theme = theme;
  if (mutate) mutate(profile);
  const fx = await startFixture({ profile, imagesDir: profile.imagesDir });
  delete profile.imagesDir;
  const page = await browser.newPage({ viewport: { width: 600, height: 280 } });
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(`http://127.0.0.1:${fx.port}/?role=preview&bench=1`);
  await sleep(1200); // let the refresh-rate probe finish
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Performance.enable');
  const metrics = async () => Object.fromEntries((await cdp.send('Performance.getMetrics')).metrics.map((m) => [m.name, m.value]));

  // ---- animation phase: 3 s of input ----
  await page.evaluate(() => window.__gkBench.reset());
  await browser.startTracing(page, { categories: ['devtools.timeline', 'disabled-by-default-devtools.timeline'] });
  const m0 = await metrics();
  const keys = ['q', 'e', 'r', 'a', 's', 'd', 'f', 'space', 'm1', 'm2'];
  fx.hub.key('w', true);
  let tick = 0;
  const start = Date.now();
  const iv = setInterval(() => {
    const t = (Date.now() - start) / 1000;
    const a = t * Math.PI * 2;
    fx.move(Math.cos(a) * 0.9, Math.sin(a) * 0.9); // ~700 px/s circle, reported at ~1 kHz
    if (++tick % 120 === 0) {
      const k = keys[(tick / 120) % keys.length];
      fx.hub.key(k, true);
      setTimeout(() => fx.hub.key(k, false), 45);
    }
  }, 1);
  await sleep(3000);
  clearInterval(iv);
  fx.hub.key('w', false);
  await sleep(1200); // settle
  const m1 = await metrics();
  const trace = JSON.parse((await browser.stopTracing()).toString());
  const anim = await page.evaluate(() => window.__gkBench.read());

  // ---- idle phase: 3 s, nothing happening ----
  await page.evaluate(() => window.__gkBench.reset());
  const m2 = await metrics();
  await sleep(3000);
  const m3 = await metrics();
  const idle = await page.evaluate(() => window.__gkBench.read());

  await page.close();
  await fx.close();

  const iv1 = [];
  for (let i = 1; i < anim.ts.length; i++) iv1.push(anim.ts[i] - anim.ts[i - 1]);
  const med = pct(iv1, 50);
  const counts = {};
  for (const ev of trace.traceEvents) {
    if (ev.ph !== 'X' && ev.ph !== 'B') continue;
    if (['Layout', 'UpdateLayoutTree', 'Paint', 'PrePaint'].includes(ev.name)) counts[ev.name] = (counts[ev.name] || 0) + 1;
  }
  return {
    case: style + (theme ? ' / ' + theme : '') + (mutate ? ' ' + mutate.toString().replace(/.*p\.layout\.|=.*/g, '') : ''),
    frames: anim.ts.length,
    'interval p50': +med.toFixed(2),
    'interval p95': +pct(iv1, 95).toFixed(2),
    'interval p99': +pct(iv1, 99).toFixed(2),
    dropped: iv1.filter((d) => d > med * 1.5).length,
    'work p50 ms': +pct(anim.work, 50).toFixed(3),
    'work p95 ms': +pct(anim.work, 95).toFixed(3),
    'work p99 ms': +pct(anim.work, 99).toFixed(3),
    layouts: m1.LayoutCount - m0.LayoutCount,
    'style recalcs': m1.RecalcStyleCount - m0.RecalcStyleCount,
    paints: counts.Paint || 0,
    'idle frames': idle.ts.length,
    'idle main-thread %': +(((m3.TaskDuration - m2.TaskDuration) / 3) * 100).toFixed(3),
    errors: errors.length
  };
}

(async () => {
  const args = uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [];
  const browser = await chromium.launch({ args });
  const cases = [];
  const rows = [];
  for (const style of ['spring', 'arrow', 'trail']) cases.push([style]);
  // every press effect, cap and plate (theme), and the combo caption
  for (const theme of ['smoke-glass', 'onyx', 'aurora', 'steel', 'frost', 'glacier', 'blueprint', 'outline', 'esports', 'neon-glass']) cases.push(['spring', theme]);
  cases.push(['spring', 'retro', (p) => { p.layout.caption = true; }]);
  cases.push(['spring', 'lava', (p) => { p.themeOverrides = { idleKeys: 0.4, board: 'floating' }; p.layout.keys[0].color = '#22e6ff'; }]);
  cases.push(['spring', 'prism', (p) => { p.animation = { preset: 'bouncy', tilt: 1, lean: 1 }; p.layout.mouse.shape = 'pro'; }]);
  cases.push(['spring', 'carbon', (p) => { p.animation = { preset: 'soft' }; p.layout.mouse.shape = 'contour'; }]);
  cases.push(['spring', 'retro', (p) => { p.layout.mouse.buttons.side = true; }]);
  for (const shape of ['mouse', 'contour', 'panel']) cases.push(['spring', 'clear-glass', (p) => { p.layout.mouse.shape = shape; p.layout.mouse.buttons.side = true; }]);
  cases.push(['spring', 'mono-line', (p) => { p.layout.mouse.click = 'seam'; p.layout.mouse.buttons.side = true; }]);
  // a user background image, in each place it can show
  const imagesDir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'gk-img-'));
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAFklEQVR4nGP4z8DAwMDAxMDAwMDAAAANHQEDK+mmyAAAAABJRU5ErkJggg==', 'base64');
  const image = require('../../src/main/images').saveImage(imagesDir, png);
  for (const show of ['board', 'keys', 'pressed']) cases.push(['spring', 'clear-glass', (p) => { p.imagesDir = imagesDir; p.background = { image, show, mouse: true, blur: 6, dim: 0.2 }; }]);
  for (let i = part; i < cases.length; i += parts) rows.push(await runStyle(browser, ...cases[i]));
  await browser.close();
  console.log(uncapped ? 'Browser bench (uncapped frame rate)' : 'Browser bench (vsync, headless Chromium)');
  console.table(rows);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
