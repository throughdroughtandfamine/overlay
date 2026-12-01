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

// New position after a size change: keep the side the window sits on (left third keeps its
// left edge, right third its right edge, middle stays centred), so an anchored overlay stays put.
function keepSide(b, sz, wa) {
  const axis = (pos, len, nlen, start, total) => {
    const c = pos + len / 2 - start;
    return Math.round(c < total / 3 ? pos : c > (2 * total) / 3 ? pos + len - nlen : pos + (len - nlen) / 2);
  };
  return { x: axis(b.x, b.width, sz.width, wa.x, wa.width), y: axis(b.y, b.height, sz.height, wa.y, wa.height) };
}

module.exports = { ANCHORS, SNAP, anchorPos, snapTo, anchorOf, keepSide };
