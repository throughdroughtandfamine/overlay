const test = require('node:test');
const assert = require('node:assert');
const { ANCHORS, anchorPos, snapTo, anchorOf, toFraction, fromFraction, keyOf, resolvePlacement } = require('../src/main/placement');

// A second monitor to the right of the primary, with a taskbar at the bottom.
const WA = { x: 1920, y: 0, width: 2560, height: 1400 };
const SZ = { width: 530, height: 224 };

test('every anchor lies inside the work area and is recognised again', () => {
  for (const a of ANCHORS) {
    const p = anchorPos(WA, SZ, a);
    assert.ok(p.x >= WA.x && p.x + SZ.width <= WA.x + WA.width, `${a} x`);
    assert.ok(p.y >= WA.y && p.y + SZ.height <= WA.y + WA.height, `${a} y`);
    assert.strictEqual(anchorOf(Object.assign({}, p, SZ), WA), a);
  }
  assert.strictEqual(anchorOf({ x: WA.x + 300, y: 400, width: SZ.width, height: SZ.height }, WA), null);
});

test('snapping pulls a near position onto the anchor lines and leaves far ones alone', () => {
  const br = anchorPos(WA, SZ, 'br');
  assert.deepStrictEqual(snapTo({ x: br.x - 15, y: br.y + 10 }, WA, SZ, 24), br);
  const free = { x: WA.x + 700, y: 500 };
  assert.deepStrictEqual(snapTo(free, WA, SZ, 24), free);
  // one axis near a line, the other free
  const tc = anchorPos(WA, SZ, 'tc');
  assert.deepStrictEqual(snapTo({ x: tc.x + 5, y: 300 }, WA, SZ, 24), { x: tc.x, y: 300 });
});

// Electron reports everything in DIP: a monitor's work area is its pixels divided by
// its scale. A typical mixed setup: primary 1920x1080 at 100 %, a 2560x1440 at 150 %
// to the right, a 1920x1200 at 125 % to the left (negative x), a 1280x1024 at 100 % above.
const display = (id, x, y, w, h, scale, label, taskbar = 48) => ({
  id, label, scaleFactor: scale,
  bounds: { x, y, width: Math.round(w / scale), height: Math.round(h / scale) },
  workArea: { x, y, width: Math.round(w / scale), height: Math.round(h / scale) - Math.round(taskbar / scale) }
});
const PRIMARY = display(1, 0, 0, 1920, 1080, 1, 'DELL P2419H');
const RIGHT = display(2, 1920, 0, 2560, 1440, 1.5, 'LG 27GL850');
const LEFT = display(3, -1536, -120, 1920, 1200, 1.25, 'BenQ GW2480');
const ABOVE = display(4, 0, -1024, 1280, 1024, 1, 'Old 1280');
const ALL = [PRIMARY, RIGHT, LEFT, ABOVE];

test('a fraction round-trips to the same position on every monitor and anchor', () => {
  for (const d of ALL) {
    for (const a of ANCHORS) {
      const p = anchorPos(d.workArea, SZ, a);
      const back = fromFraction(toFraction(Object.assign({}, p, SZ), d.workArea), d.workArea, SZ);
      assert.deepStrictEqual(back, p, `${d.label} ${a}`);
      assert.ok(back.x >= d.workArea.x && back.y >= d.workArea.y, `${d.label} ${a} inside (negative origins too)`);
    }
    // a free spot
    const free = { x: d.workArea.x + 123, y: d.workArea.y + 77, width: SZ.width, height: SZ.height };
    const f = toFraction(free, d.workArea);
    const back = fromFraction(f, d.workArea, SZ);
    assert.ok(Math.abs(back.x - free.x) <= 1 && Math.abs(back.y - free.y) <= 1, d.label);
  }
});

test('anchors are exact fractions: corners 0/1, centre 0.5', () => {
  const wa = RIGHT.workArea;
  assert.deepStrictEqual(toFraction(Object.assign(anchorPos(wa, SZ, 'tl'), SZ), wa), { fx: 0, fy: 0 });
  assert.deepStrictEqual(toFraction(Object.assign(anchorPos(wa, SZ, 'br'), SZ), wa), { fx: 1, fy: 1 });
  const mc = toFraction(Object.assign(anchorPos(wa, SZ, 'mc'), SZ), wa);
  assert.ok(Math.abs(mc.fx - 0.5) < 0.002 && Math.abs(mc.fy - 0.5) < 0.002);
});

test('changing a monitor from 150 % to 100 % keeps the overlay in its corner', () => {
  const at150 = RIGHT.workArea;
  const at100 = display(2, 1920, 0, 2560, 1440, 1, 'LG 27GL850').workArea;
  for (const a of ANCHORS) {
    const f = toFraction(Object.assign(anchorPos(at150, SZ, a), SZ), at150);
    const got = fromFraction(f, at100, SZ);
    const want = anchorPos(at100, SZ, a);
    assert.ok(Math.abs(got.x - want.x) <= 1 && Math.abs(got.y - want.y) <= 1, a); // centre lines may round 1 px apart
  }
});

test('a resized overlay keeps its corner (and the centre stays centred)', () => {
  const bigger = { width: 800, height: 340 };
  for (const a of ANCHORS) {
    const p = anchorPos(WA, SZ, a);
    const next = fromFraction(toFraction(Object.assign({}, p, SZ), WA), WA, bigger);
    const want = anchorPos(WA, bigger, a);
    assert.ok(Math.abs(next.x - want.x) <= 1 && Math.abs(next.y - want.y) <= 1, a);
  }
});

test('an overlay bigger than the monitor is pinned to its top-left line, never off screen', () => {
  const wa = ABOVE.workArea;
  const huge = { width: 2000, height: 1500 };
  assert.deepStrictEqual(fromFraction({ fx: 1, fy: 1 }, wa, huge), { x: wa.x + 8, y: wa.y + 8 });
});

test('resolvePlacement: newest connected monitor wins, by id, then by name, then old key', () => {
  const f = { fx: 1, fy: 0 };
  // newest last: RIGHT was used last
  let r = resolvePlacement({ [keyOf(PRIMARY)]: { fx: 0, fy: 0 }, [keyOf(RIGHT)]: f }, ALL, PRIMARY, SZ);
  assert.strictEqual(r.display, RIGHT);
  assert.deepStrictEqual({ x: r.bounds.x, y: r.bounds.y }, anchorPos(RIGHT.workArea, SZ, 'tr'));
  // RIGHT unplugged: back to the primary's saved spot
  r = resolvePlacement({ [keyOf(PRIMARY)]: { fx: 0, fy: 0 }, [keyOf(RIGHT)]: f }, [PRIMARY, LEFT], PRIMARY, SZ);
  assert.strictEqual(r.display, PRIMARY);
  assert.deepStrictEqual({ x: r.bounds.x, y: r.bounds.y }, anchorPos(PRIMARY.workArea, SZ, 'tl'));
  // the monitor came back with a new id (other port): matched by its name
  const moved = Object.assign({}, RIGHT, { id: 99 });
  r = resolvePlacement({ [keyOf(RIGHT)]: Object.assign({ label: RIGHT.label }, f) }, [PRIMARY, moved], PRIMARY, SZ);
  assert.strictEqual(r.display, moved);
  // a position saved by 0.3 or older (bounds key, absolute px) is still honoured, kept on screen
  r = resolvePlacement({ '1920,0,1707x960': { x: 99999, y: 100 } }, ALL, PRIMARY, SZ);
  assert.strictEqual(r.display, RIGHT);
  assert.strictEqual(r.bounds.x, RIGHT.workArea.x + RIGHT.workArea.width - SZ.width - 8);
  // nothing saved: bottom-right of the primary
  r = resolvePlacement({}, ALL, PRIMARY, SZ);
  assert.deepStrictEqual({ x: r.bounds.x, y: r.bounds.y }, anchorPos(PRIMARY.workArea, SZ, 'br'));
  assert.strictEqual(r.bounds.width, SZ.width);
});
