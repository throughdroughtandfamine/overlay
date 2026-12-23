const test = require('node:test');
const assert = require('node:assert');
const GKLayout = require('../src/shared/layout');
const { defaultLayout } = require('../src/main/defaults');

const THEME = { keySize: 56, gap: 6 };
const inside = (a, b) => a.x >= b.x - 1e-6 && a.y >= b.y - 1e-6 && a.x + a.w <= b.x + b.w + 1e-6 && a.y + a.h <= b.y + b.h + 1e-6;
const overlap = (a, b) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

for (const shape of ['mouse', 'panel']) {
  test(`${shape} shape: buttons and movement fit inside the mouse and never overlap`, () => {
    const layout = defaultLayout();
    layout.mouse.shape = shape;
    const b = GKLayout.build(layout, THEME);
    const parts = b.items.filter((it) => it.kind === 'mbtn' || it.kind === 'scroll');
    assert.strictEqual(parts.length, 3);
    for (const p of parts) assert.ok(inside(p, b.panel), `${p.codes} outside the mouse`);
    assert.ok(inside(b.panel.move, b.panel), 'movement area outside the mouse');
    for (const p of parts) assert.ok(!overlap(p, b.panel.move), `${p.codes} covers the movement area`);
    const [m1, m2] = parts.filter((p) => p.kind === 'mbtn');
    assert.ok(!overlap(m1, m2));
    for (const chev of b.items.filter((it) => it.kind.startsWith('chev'))) {
      assert.ok(inside(chev, parts.find((p) => p.kind === 'scroll')), 'wheel arrows outside the wheel');
    }
  });
}

test('every mouse style: valid outlines, parts inside the mouse and apart, ring clear of the buttons', () => {
  const path = /^M[-\d. ]+(C[-\d. ]+|H[-\d.]+|V[-\d.]+|A[-\d. ]+)+Z$/;
  for (const shape of ['mouse', 'pro', 'contour', 'panel']) {
    const layout = defaultLayout();
    Object.assign(layout.mouse, { shape, buttons: { m1: true, m2: true, scroll: true, side: true } });
    const b = GKLayout.build(layout, THEME);
    const P = b.panel;
    assert.match(P.body, path, shape);
    const parts = b.items.filter((it) => it.kind === 'mbtn' || it.kind === 'scroll');
    assert.ok(parts.length >= 5, shape);
    const e = 0.01;
    for (const it of parts) {
      assert.ok(it.x >= P.x - e && it.y >= P.y - e && it.x + it.w <= P.x + P.w + e && it.y + it.h <= P.y + P.h + e, `${shape} ${it.codes} inside`);
      if (it.clip) assert.match(it.clip, path, `${shape} ${it.codes} clip`);
    }
    for (let i = 0; i < parts.length; i++) {
      for (let j = i + 1; j < parts.length; j++) assert.ok(!overlap(parts[i], parts[j]), `${shape}: ${parts[i].codes} overlaps ${parts[j].codes}`);
    }
    for (const it of parts) assert.ok(!overlap(it, P.move), `${shape}: ring overlaps ${it.codes}`);
  }
});

test('auto-sized mouse: as tall as the keys beside it, 3 below, snug; manual sizes stay', () => {
  const layout = defaultLayout();
  GKLayout.fitMouse(layout);
  const m = layout.mouse;
  assert.deepStrictEqual([m.h, m.w, GKLayout.mouseSide(layout)], [3, 1.75, 'right']);
  const once = JSON.stringify(layout);
  assert.strictEqual(JSON.stringify(GKLayout.fitMouse(layout)), once, 'fitting twice changes nothing');
  m.shape = 'panel';
  GKLayout.fitMouse(layout);
  assert.strictEqual(m.w, 2.25);
  GKLayout.placeMouse(layout, 'below');
  GKLayout.fitMouse(layout);
  assert.strictEqual(m.h, 3);
  assert.strictEqual(GKLayout.mouseSide(layout), 'below');
  Object.assign(m, { size: 'manual', w: 4, h: 5 });
  GKLayout.fitMouse(layout);
  assert.deepStrictEqual([m.w, m.h], [4, 5]);
});

test('hiding buttons and movement leaves only what is shown', () => {
  const layout = defaultLayout();
  layout.mouse.buttons = { m1: true, m2: false, scroll: false };
  layout.mouse.movement.show = false;
  const b = GKLayout.build(layout, THEME);
  assert.deepStrictEqual(b.items.filter((it) => it.kind !== 'key').map((it) => it.codes[0]), ['m1']);
  assert.strictEqual(b.panel.move, null);
});

test('placeMouse puts the mouse left, right or below the keys without overlap, starting at 0,0', () => {
  for (const side of ['left', 'right', 'below']) {
    const layout = GKLayout.placeMouse(defaultLayout(), side);
    const m = layout.mouse;
    const ks = layout.keys;
    for (const k of ks) assert.ok(!overlap(k, m), `${side}: ${k.label} overlaps the mouse`);
    const minX = Math.min(m.x, ...ks.map((k) => k.x)), minY = Math.min(m.y, ...ks.map((k) => k.y));
    assert.deepStrictEqual([minX, minY], [0, 0], side);
    const right = Math.max(...ks.map((k) => k.x + k.w)), bottom = Math.max(...ks.map((k) => k.y + k.h));
    if (side === 'left') assert.ok(m.x + m.w <= Math.min(...ks.map((k) => k.x)));
    if (side === 'right') assert.ok(m.x >= right);
    if (side === 'below') assert.ok(m.y >= bottom);
    assert.strictEqual(GKLayout.mouseSide(layout), side);
  }
});

test('align and distribute', () => {
  const box = () => [{ x: 0, y: 0, w: 1, h: 1 }, { x: 3, y: 2, w: 2, h: 1 }, { x: 7, y: 1, w: 1, h: 2 }];
  assert.deepStrictEqual(GKLayout.align(box(), 'left').map((i) => i.x), [0, 0, 0]);
  assert.deepStrictEqual(GKLayout.align(box(), 'right').map((i) => i.x), [7, 6, 7]);
  assert.deepStrictEqual(GKLayout.align(box(), 'center').map((i) => i.x), [3.5, 3, 3.5]);
  assert.deepStrictEqual(GKLayout.align(box(), 'bottom').map((i) => i.y), [2, 2, 1]);
  assert.deepStrictEqual(GKLayout.align(box(), 'middle').map((i) => i.y), [1, 1, 0.5]);
  // gaps: 0..1, then 2-wide, then 1-wide ending at 8 -> free space 4 split in two
  assert.deepStrictEqual(GKLayout.distribute(box(), 'x').map((i) => i.x), [0, 3, 7]);
  const uneven = [{ x: 0, y: 0, w: 1, h: 1 }, { x: 1, y: 0, w: 1, h: 1 }, { x: 9, y: 0, w: 1, h: 1 }];
  assert.deepStrictEqual(GKLayout.distribute(uneven, 'x').map((i) => i.x), [0, 4.5, 9]);
});

test('corner keys stay inside the board: round, pill and cut corners, any key style', () => {
  for (const board of ['rounded', 'pill', 'chamfered']) {
    for (const cap of ['glass', 'pill']) {
      for (const radius of [6, 14, 24]) {
        const th = { keySize: 56, gap: 6, radius, cap, board, plate: 'glass' };
        const b = GKLayout.build(defaultLayout(), th);
        const P = b.plate;
        const rk = cap === 'pill' ? 28 : Math.min(radius, 28);
        const R = board === 'pill' ? P.h / 2 : P.r;
        for (const it of b.items.filter((i) => i.kind === 'key')) {
          const r = Math.min(rk, it.w / 2, it.h / 2);
          // each corner's circle centre, folded into the top-left corner of the board
          for (const [x, y] of [[it.x + r, it.y + r], [it.x + it.w - r, it.y + r], [it.x + r, it.y + it.h - r], [it.x + it.w - r, it.y + it.h - r]]) {
            const fx = Math.min(x, P.w - x), fy = Math.min(y, P.h - y);
            const what = `${board} ${cap} r${radius} ${it.label}`;
            if (board === 'chamfered') assert.ok((fx + fy - 56 * 0.32) / Math.SQRT2 >= r - 0.5, what);
            else if (fx < R && fy < R) assert.ok(Math.hypot(R - fx, R - fy) <= R - r + 0.5, what);
          }
        }
      }
    }
  }
});

test('the overlay page sticks to what the Chromium of OBS 30 (103) can draw', () => {
  const fs = require('fs');
  const path = require('path');
  for (const f of ['overlay.css', 'overlay.js', 'anim.js']) {
    const src = fs.readFileSync(path.join(__dirname, '..', 'src', 'overlay', f), 'utf8').replace(/\/\/.*|\/\*[\s\S]*?\*\//g, '');
    const bad = src.match(f.endsWith('.css') ? /\(from |color-mix\(|:has\(|@container|^\s*(translate|scale|rotate):/m : /\(from |color-mix\(/);
    assert.ok(!bad, `${f}: ${bad && bad[0]}`);
  }
});
