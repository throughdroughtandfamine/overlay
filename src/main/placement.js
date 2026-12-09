// Where the on-screen overlay sits on a monitor: nine anchors, snapping, resizing in place.
// Pure functions (positions in screen px) so they can be tested without Electron.
const MARGIN = 8; // window edge to screen edge at an anchor (the window has its own padding)
const SNAP = 24; // a drag that ends this close to an anchor line snaps onto it
const ANCHORS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

// Anchor lines of a work area for a window of size sz: x for l/c/r, y for t/m/b.
function lines(wa, sz) {
  return {
    l: wa.x + MARGIN, c: wa.x + Math.round((wa.width - sz.width) / 2), r: wa.x + wa.width - sz.width - MARGIN,
    t: wa.y + MARGIN, m: wa.y + Math.round((wa.height - sz.height) / 2), b: wa.y + wa.height - sz.height - MARGIN
  };
}

function anchorPos(wa, sz, a) {
  const L = lines(wa, sz);
  return { x: L[a[1]], y: L[a[0]] };
}

function snapTo(pos, wa, sz, dist) {
  const L = lines(wa, sz);
  const near = (v, keys) => keys.map((k) => L[k]).reduce((best, c) => (Math.abs(c - v) < Math.abs(best - v) ? c : best), Infinity);
  const x = near(pos.x, ['l', 'c', 'r']);
  const y = near(pos.y, ['t', 'm', 'b']);
  return { x: Math.abs(x - pos.x) <= dist ? x : pos.x, y: Math.abs(y - pos.y) <= dist ? y : pos.y };
}

function anchorOf(b, wa) {
  return ANCHORS.find((a) => {
    const p = anchorPos(wa, b, a);
    return Math.abs(p.x - b.x) <= 1 && Math.abs(p.y - b.y) <= 1;
  }) || null;
}

// A position as fractions of the free space on a work area: 0 = left/top anchor line,
// 0.5 = centre, 1 = right/bottom. Survives resolution, scaling (DIP work area
// changes) and size changes: an overlay in a corner stays in that corner.
function toFraction(b, wa) {
  const L = lines(wa, b);
  const f = (v, lo, hi) => (hi > lo ? Math.min(1, Math.max(0, (v - lo) / (hi - lo))) : 0);
  const round = (v) => Math.round(v * 10000) / 10000;
  return { fx: round(f(b.x, L.l, L.r)), fy: round(f(b.y, L.t, L.b)) };
}

function fromFraction(p, wa, sz) {
  const L = lines(wa, sz);
  const at = (f, lo, hi) => (hi > lo ? Math.round(lo + f * (hi - lo)) : lo); // too big: pin to the left/top line
  return { x: at(p.fx, L.l, L.r), y: at(p.fy, L.t, L.b) };
}

// Stable per-monitor key: the display id survives scaling and resolution changes.
const keyOf = (d) => 'id:' + d.id;
const legacyKey = (d) => `${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}`; // before 0.4

// Where the window goes: the most recently used monitor that is still connected
// (matched by id, then by monitor name, then by an old-style key), else bottom-right
// of the primary. positions: { key: { fx, fy, label } | legacy { x, y } }, newest last.
function resolvePlacement(positions, displays, primary, sz) {
  const keys = Object.keys(positions || {}).reverse();
  const find = (fn) => {
    for (const k of keys) {
      const d = displays.find((x) => fn(x, k, positions[k]));
      if (d) return { d, p: positions[k] };
    }
    return null;
  };
  const hit = find((d, k) => keyOf(d) === k) ||
    find((d, k, p) => Boolean(p.label) && d.label === p.label) ||
    find((d, k) => legacyKey(d) === k);
  if (!hit) return { display: primary, bounds: Object.assign(fromFraction({ fx: 1, fy: 1 }, primary.workArea, sz), sz) };
  const wa = hit.d.workArea;
  let pos;
  if (typeof hit.p.fx === 'number' && typeof hit.p.fy === 'number') {
    pos = fromFraction(hit.p, wa, sz);
  } else {
    const L = lines(wa, sz); // legacy absolute position, kept on screen
    pos = { x: Math.min(Math.max(hit.p.x, L.l), Math.max(L.l, L.r)), y: Math.min(Math.max(hit.p.y, L.t), Math.max(L.t, L.b)) };
  }
  return { display: hit.d, bounds: Object.assign(pos, sz) };
}

module.exports = { ANCHORS, SNAP, MARGIN, anchorPos, snapTo, anchorOf, toFraction, fromFraction, keyOf, resolvePlacement };
