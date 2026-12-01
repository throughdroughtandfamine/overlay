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

test('mouse shape: silhouette and button corners are valid border-radius values', () => {
  const b = GKLayout.build(defaultLayout(), THEME);
  const radius = /^(\d+(\.\d+)?px ){3}\d+(\.\d+)?px \/ (\d+(\.\d+)?px ){3}\d+(\.\d+)?px$/;
  assert.match(b.panel.radius, radius);
  for (const p of b.items.filter((it) => it.kind === 'mbtn')) assert.match(p.radius, radius);
});

test('hiding buttons and movement leaves only what is shown', () => {
  const layout = defaultLayout();
  layout.mouse.buttons = { m1: true, m2: false, scroll: false };
  layout.mouse.movement.show = false;
  const b = GKLayout.build(layout, THEME);
  assert.deepStrictEqual(b.items.filter((it) => it.kind !== 'key').map((it) => it.codes[0]), ['m1']);
  assert.strictEqual(b.panel.move, null);
});
