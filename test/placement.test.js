const test = require('node:test');
const assert = require('node:assert');
const { ANCHORS, anchorPos, snapTo, anchorOf, keepSide } = require('../src/main/placement');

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

test('a resized overlay keeps its corner', () => {
  const bigger = { width: 800, height: 340 };
  for (const a of ANCHORS) {
    const p = anchorPos(WA, SZ, a);
    const next = keepSide(Object.assign({}, p, SZ), bigger, WA);
    assert.deepStrictEqual(next, anchorPos(WA, bigger, a), a);
  }
});
