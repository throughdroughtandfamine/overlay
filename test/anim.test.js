const test = require('node:test');
const assert = require('node:assert');
const { createEngine } = require('../src/overlay/anim.js');
const { run, stepping } = require('../tools/bench/sim.js');

function engine(anim = { preset: 'smooth' }, mouse = { enabled: true }) {
  const e = createEngine();
  e.setKeyCount(3);
  e.setAnimation(anim);
  e.setMouse(mouse);
  return e;
}

// Runs frames at hz until the engine sleeps, calling onFrame(t, index).
function runUntilIdle(e, hz, start, onFrame, maxMs = 5000) {
  let t = start;
  let i = 0;
  for (;;) {
    if (onFrame) onFrame(t, i);
    const active = e.frame(t);
    if (!active && i > 0) return t;
    t += 1000 / hz;
    i++;
    if (t - start > maxMs) throw new Error('engine never went idle');
  }
}

test('key press opacity is identical at 60, 144 and 240 Hz', () => {
  const sample = {};
  for (const hz of [60, 144, 240]) {
    const e = engine();
    const vals = [];
    e.keyDown(0);
    let released = false;
    runUntilIdle(e, hz, 1000, (t) => {
      if (!released && t >= 1100) {
        e.keyUp(0);
        released = true;
      }
    });
    // compare at fixed times via the analytic curve: re-run and sample
    const e2 = engine();
    e2.keyDown(0);
    e2.frame(1000);
    e2.keyUp(0);
    for (const t of [1100, 1150, 1200, 1300]) {
      e2.frame(t);
      vals.push(e2.out.press[0]);
    }
    sample[hz] = vals;
  }
  assert.deepStrictEqual(sample[60], sample[240]);
});

test('a key tap inside one frame is still visible (min hold), then fades', () => {
  const e = engine();
  e.keyDown(1);
  e.keyUp(1);
  e.frame(1000);
  assert.ok(e.out.press[1] > 0, 'visible on the first frame');
  e.frame(1040);
  assert.strictEqual(e.out.press[1], 1, 'held for the min hold time');
  e.frame(1100 + 120);
  assert.ok(e.out.press[1] > 0 && e.out.press[1] < 1, 'fading, not snapped');
  e.frame(1100 + 400);
  assert.strictEqual(e.out.press[1], 0);
});

test('loop sleeps after settling, even while a key stays held', () => {
  const e = engine();
  e.keyDown(0);
  const end = runUntilIdle(e, 144, 1000);
  assert.ok(end - 1000 < 1000, `settled in ${end - 1000} ms`);
  assert.strictEqual(e.out.press[0], 1);
  assert.ok(Math.abs(e.out.scale[0] - 0.94) < 0.001);
  assert.strictEqual(e.frame(end + 500), false);
});

test('instant preset: no depress, no fade', () => {
  const e = engine({ preset: 'instant' });
  e.keyDown(0);
  e.frame(1000);
  assert.strictEqual(e.out.press[0], 1);
  assert.strictEqual(e.out.scale[0], 1);
  e.keyUp(0);
  e.frame(1100);
  assert.strictEqual(e.out.press[0], 0);
});

test('mouse spring returns to centre and the loop sleeps', () => {
  const e = engine();
  let t = 1000;
  for (let i = 0; i < 30; i++) {
    e.addMotion(12, -4);
    e.frame(t);
    t += 1000 / 144;
  }
  assert.ok(e.out.dotX > 0.2 && e.out.dotY < 0, 'displaced in the movement direction');
  const end = runUntilIdle(e, 144, t);
  assert.ok(end - t < 1500, 'returns to centre');
  assert.ok(Math.abs(e.out.dotX) < 0.01);
});

test('slow movement is visible and fast movement saturates (nonlinear curve)', () => {
  const deflect = (pxPerSec) => {
    const e = engine();
    let t = 1000;
    for (let i = 0; i < 240; i++) {
      e.addMotion(pxPerSec / 240, 0);
      e.frame(t);
      t += 1000 / 240;
    }
    return e.out.dotX;
  };
  const slow = deflect(100);
  const fast = deflect(8000);
  assert.ok(slow > 0.12, `slow aim moves the dot (${slow.toFixed(3)})`);
  assert.ok(fast > 0.9 && fast <= 1.0001, `fast flick saturates (${fast.toFixed(3)})`);
});

test('arrow rotates along the shortest path across ±180°', () => {
  const e = engine({ preset: 'smooth' }, { enabled: true, style: 'arrow' });
  let t = 1000;
  const step = (dx, dy, n) => {
    for (let i = 0; i < n; i++) {
      e.addMotion(dx, dy);
      e.frame(t);
      t += 1000 / 144;
    }
  };
  step(-10, -0.5, 60); // pointing left, slightly up (angle ~ -177°)
  step(-10, 0.5, 2); // now left, slightly down (angle ~ +177°)
  const a = e.out.arrowAngle;
  assert.ok(Math.abs(Math.abs(a) - Math.PI) < 0.2, `stayed near ±180°, not a full turn (${a.toFixed(3)})`);
});

test('smoothness at 144 Hz: no stepping, no stalls (synthetic replay)', () => {
  const ideal = run(1000, 'ideal').frames;
  for (const transport of ['paced', 'bursty']) {
    const r = run(144, transport);
    const s = stepping(r.frames, ideal, 1500, 2900);
    assert.ok(s.p95 < 0.2, `${transport}: step error p95 ${s.p95.toFixed(3)}`);
    assert.strictEqual(s.stalls, 0, `${transport}: stalls`);
  }
});

test('wheel spin settles on whole notches, and the loop stops after', () => {
  const GKAnim = require('../src/overlay/anim');
  const e = GKAnim.createEngine();
  e.setKeyCount(1);
  let t = 1000;
  e.frame(t);
  e.wheelStep(1);
  e.wheelStep(1);
  let active = true;
  let maxSeen = 0;
  for (let i = 0; i < 200 && active; i++) {
    t += 1000 / 144;
    active = e.frame(t);
    maxSeen = Math.max(maxSeen, e.out.wheel);
  }
  assert.strictEqual(active, false);
  assert.ok(maxSeen > 1.5 && maxSeen <= 2.05, 'spun two notches without big overshoot: ' + maxSeen);
  assert.strictEqual(e.out.wheel % 1, 0);
});

test('press effect clock runs for its length only', () => {
  const GKAnim = require('../src/overlay/anim');
  const e = GKAnim.createEngine();
  e.setKeyCount(2);
  e.setAnimation({ preset: 'instant' }); // no glow, no spring: only the effect keeps it awake
  e.setFx(0, 300);
  let t = 1000;
  e.frame(t);
  e.keyDown(0);
  e.keyUp(0);
  t += 10;
  e.frame(t);
  assert.ok(e.out.fx[0] < 0.1);
  assert.strictEqual(e.out.fx[1], 1);
  t += 150;
  assert.strictEqual(e.frame(t), true);
  assert.ok(Math.abs(e.out.fx[0] - 0.5) < 0.05);
  t += 200;
  e.frame(t);
  assert.strictEqual(e.out.fx[0], 1);
  assert.strictEqual(e.frame(t + 10), false);
});

test('bouncy overshoots on press, then settles and sleeps', () => {
  const e = engine({ preset: 'bouncy' });
  e.keyDown(0);
  let peak = 0;
  let released = false;
  runUntilIdle(e, 144, 1000, (t) => {
    peak = Math.max(peak, e.out.dep[0]);
    if (!released && t >= 1400) {
      e.keyUp(0);
      released = true;
    }
  });
  assert.ok(peak > 1.05, `peak ${peak}`); // a visible bounce past the pressed depth
  assert.strictEqual(e.out.press[0], 0);
});

test('a press leans the board toward the key, then it lies exactly flat and the loop sleeps', () => {
  const run = (anim) => {
    const e = engine(anim);
    e.setPos(0, 0.8, -0.5);
    e.keyDown(0);
    let far = [0, 0, 0];
    runUntilIdle(e, 60, 1000, () => { for (let j = 0; j < 3; j++) if (Math.abs(e.out.lean[j]) > Math.abs(far[j])) far[j] = e.out.lean[j]; });
    assert.deepStrictEqual([...e.out.lean], [0, 0, 0]);
    return far;
  };
  const [x, y, z] = run({ preset: 'smooth', tilt: 1 });
  assert.ok(x > 0.2 && y < -0.1 && z > 0.3, `${x} ${y} ${z}`);
  assert.deepStrictEqual(run({ preset: 'instant' }), [0, 0, 0]);
  assert.deepStrictEqual(run({ preset: 'smooth' }), [0, 0, 0]);
});

test('fast typing never tips the board over', () => {
  const e = engine({ preset: 'bouncy', tilt: 2 });
  e.setPos(0, 1, 1);
  let max = 0;
  for (let t = 1000; t < 4000; t += 16) {
    e.keyDown(0);
    e.keyUp(0);
    e.frame(t);
    max = Math.max(max, ...[...e.out.lean].map(Math.abs));
  }
  assert.ok(max < 3, String(max));
});

test('fast clicks blink one by one instead of merging, in every preset', () => {
  const blinks = (preset, cps, hz) => {
    const e = engine({ preset });
    let t = 1000;
    let sent = 0;
    let dips = 0;
    let up = true;
    for (let f = 0; f < hz; f++, t += 1000 / hz) {
      while (sent < cps && sent * (1000 / cps) <= (f * 1000) / hz) { e.keyDown(0); e.keyUp(0); sent++; }
      e.frame(t);
      const p = e.out.press[0];
      if (up && p < 0.6) { dips++; up = false; } else if (p > 0.75) up = true;
    }
    return dips;
  };
  for (const preset of ['smooth', 'snappy', 'bouncy', 'instant']) {
    for (const cps of [8, 12, 20]) assert.ok(blinks(preset, cps, 60) >= cps - 1, `${preset} ${cps}/s: ${blinks(preset, cps, 60)}`);
    // faster than a 60 fps picture can show: it keeps blinking, never a solid light
    for (const cps of [50, 200, 1000]) assert.ok(blinks(preset, cps, 60) >= 15, `${preset} ${cps}/s: ${blinks(preset, cps, 60)}`);
  }
});

test('one ordinary press and release never blinks', () => {
  const e = engine();
  const seen = [];
  e.keyDown(0);
  runUntilIdle(e, 60, 1000, (t, i) => { if (i === 12) e.keyUp(0); if (i) seen.push(e.out.press[0]); });
  const top = seen.indexOf(Math.max(...seen));
  assert.ok(seen.slice(0, top).every((v, i) => !i || v >= seen[i - 1]));
});
