// Deterministic smoothness harness for the animation core.
//
// Replays synthetic input through a simulated transport into the engine at
// 60 / 144 / 240 Hz display rates and measures:
//   * engine time per frame (p50 / p95)
//   * stepping: how far each frame's dot step deviates from the step an ideal
//     renderer would draw (1 kHz input, 1 kHz frames), relative to the mean
//     ideal step. 0 = perfectly even motion; visible stepping is >> 0.3.
//   * stalls: frames where the dot moves < 25% of the ideal step
//   * lag: p95 distance between the shown dot and the ideal dot
//   * rate independence: max distance between the dot paths at 60 vs 240 Hz
//
// Transport modes:
//   paced  - the main process sends once per display frame (the hub's target)
//   bursty - sends land on a 15.6 ms Windows timer tick (worst case)
const { createEngine } = require('../../src/overlay/anim.js');
const { defaultLayout } = require('../../src/main/defaults');

const RADIUS_PX = 54; // movement area radius in the default theme
const DURATION_MS = 3000;

// Mouse speed in px/s: slow aim, a fast flick, then a slow circle.
function mouseVelocity(t) {
  if (t < 800) return [300, 0];
  if (t < 1100) return [5200, -2600];
  if (t < 1400) return [0, 0];
  const a = ((t - 1400) / 1000) * Math.PI * 2;
  return [Math.cos(a) * 700, Math.sin(a) * 700];
}

function percentile(arr, p) {
  const s = Float64Array.from(arr).sort();
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))];
}

function run(hz, transport, style = 'spring') {
  const e = createEngine();
  e.setKeyCount(13);
  e.setAnimation({ preset: 'smooth' });
  e.setMouse(Object.assign({ enabled: true }, defaultLayout().mouse.movement, { style }));

  const frameMs = 1000 / hz;
  const sendEvery = transport === 'paced' ? frameMs : transport === 'ideal' ? 1 : 15.625;
  let pendX = 0, pendY = 0; // summed at 1000 Hz in the "main process"
  let nextSend = 0;
  const inflight = []; // [arrivalTime, dx, dy]
  let mouseT = 0;
  const frames = [];
  const work = [];

  for (let f = 0; f * frameMs <= DURATION_MS; f++) {
    const t = f * frameMs;
    // 1000 Hz mouse reports + sends up to this frame
    while (mouseT <= t) {
      const [vx, vy] = mouseVelocity(mouseT);
      pendX += vx / 1000;
      pendY += vy / 1000;
      if (mouseT >= nextSend) {
        if (pendX || pendY) inflight.push([mouseT + 0.3, pendX, pendY]);
        pendX = pendY = 0;
        nextSend = mouseT + sendEvery;
      }
      mouseT += 1;
    }
    while (inflight.length && inflight[0][0] <= t) {
      const [, dx, dy] = inflight.shift();
      e.addMotion(dx, dy);
    }
    // key taps every 150 ms
    if (f % Math.round(hz * 0.15) === 0) e.keyDown(f % 13);
    if (f % Math.round(hz * 0.15) === Math.round(hz * 0.05)) e.keyUp((f - Math.round(hz * 0.05)) % 13);

    const s = process.hrtime.bigint();
    e.frame(1000 + t);
    work.push(Number(process.hrtime.bigint() - s) / 1e6);
    frames.push([t, e.out.dotX * RADIUS_PX, e.out.dotY * RADIUS_PX]);
  }
  return { frames, work };
}

function stepping(frames, ideal, from, to) {
  const errs = [];
  const lags = [];
  const steps = [];
  let stalls = 0;
  for (let i = 1; i < frames.length; i++) {
    const [t, x, y] = frames[i];
    if (t < from || t > to) continue;
    const [px, py] = [frames[i - 1][1], frames[i - 1][2]];
    const a = sampleAt(ideal, frames[i - 1][0]);
    const b = sampleAt(ideal, t);
    const idx = b[0] - a[0], idy = b[1] - a[1];
    const ideal1 = Math.hypot(idx, idy);
    steps.push(ideal1);
    errs.push(Math.hypot(x - px - idx, y - py - idy));
    lags.push(Math.hypot(x - b[0], y - b[1]));
    if (Math.hypot(x - px, y - py) < 0.25 * ideal1) stalls++;
  }
  const mean = steps.reduce((s, v) => s + v, 0) / steps.length;
  return { p95: percentile(errs, 95) / mean, lag: percentile(lags, 95), stalls };
}

function sampleAt(frames, t) {
  let i = 1;
  while (i < frames.length - 1 && frames[i][0] < t) i++;
  const a = frames[i - 1], b = frames[i];
  const k = (t - a[0]) / (b[0] - a[0] || 1);
  return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

function main() {
  const rows = [];
  const results = {};
  const ideal = run(1000, 'ideal').frames;
  for (const transport of ['paced', 'bursty']) {
    for (const hz of [60, 144, 240]) {
      const r = run(hz, transport);
      results[transport + hz] = r;
      // moving phases: the dot travels while velocity changes (flick in/out, circle)
      const circle = stepping(r.frames, ideal, 1500, 2900);
      const flick = stepping(r.frames, ideal, 780, 1500);
      rows.push({
        transport, hz,
        'engine p50 ms': +percentile(r.work, 50).toFixed(4),
        'engine p95 ms': +percentile(r.work, 95).toFixed(4),
        'step err p95 circle': +circle.p95.toFixed(3),
        'step err p95 flick': +flick.p95.toFixed(3),
        'lag p95 px': +Math.max(circle.lag, flick.lag).toFixed(2),
        stalls: circle.stalls + flick.stalls
      });
    }
  }
  console.table(rows);
  for (const transport of ['paced', 'bursty']) {
    let maxDiff = 0;
    for (let t = 100; t < DURATION_MS; t += 1) {
      const a = sampleAt(results[transport + 60].frames, t);
      const b = sampleAt(results[transport + 240].frames, t);
      maxDiff = Math.max(maxDiff, Math.hypot(a[0] - b[0], a[1] - b[1]));
    }
    rows.push({ transport, independence: maxDiff });
    console.log(`rate independence (${transport}): max dot distance 60 Hz vs 240 Hz = ${maxDiff.toFixed(2)} px (radius ${RADIUS_PX} px)`);
  }
  return rows;
}

if (require.main === module) main();
module.exports = { run, stepping, main };
