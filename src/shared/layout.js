// Layout geometry for the overlay page and the main process (window size).
// A key w units wide spans w*keySize + (w-1)*gap px, so all widths share one grid.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GKLayout = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const PAD = 18; // room around the stage so glows and shadows are not clipped

  function span(v, u, g) {
    return v * u + Math.max(0, v - 1) * g;
  }

  function rectOf(el, u, g) {
    return { x: el.x * (u + g), y: el.y * (u + g), w: span(el.w || 1, u, g), h: span(el.h || 1, u, g) };
  }

  function chevrons(items, x, y, w, h) {
    const cw = w * 0.5;
    const ch = h * 0.15;
    items.push({ kind: 'chev-up', codes: ['wheelup'], combo: false, label: '', x: x + (w - cw) / 2, y: y + h * 0.13, w: cw, h: ch });
    items.push({ kind: 'chev-down', codes: ['wheeldown'], combo: false, label: '', x: x + (w - cw) / 2, y: y + h - h * 0.13 - ch, w: cw, h: ch });
  }

  const ring = (x, y, w, h, inset) => ({ x, y, w, h, r: Math.max(0, Math.min(w, h) / 2 - inset) });

  // Rounded panel: movement area on top, M1 | scroll | M2 along the bottom.
  function panelShape(r, m, u, g, items) {
    const pad = Math.max(4, g);
    const b = m.buttons || {};
    const parts = [];
    if (b.m1 !== false) parts.push({ kind: 'mbtn', codes: ['m1'], label: 'M1', weight: 1 });
    if (b.scroll !== false) parts.push({ kind: 'scroll', codes: ['m3'], label: '', weight: 0.42 });
    if (b.m2 !== false) parts.push({ kind: 'mbtn', codes: ['m2'], label: 'M2', weight: 1 });
    const bh = parts.length ? Math.min(u * 0.9, r.h * 0.38) : 0;
    const by = r.y + r.h - pad - bh;
    const inner = r.w - 2 * pad - Math.max(0, parts.length - 1) * g;
    const total = parts.reduce((s, p) => s + p.weight, 0) || 1;
    let x = r.x + pad;
    for (const p of parts) {
      const w = (inner * p.weight) / total;
      items.push({ kind: p.kind, codes: p.codes, combo: false, label: p.label, counter: Boolean(m.counters) && p.kind === 'mbtn', x, y: by, w, h: bh });
      if (p.kind === 'scroll' && m.wheel !== false) chevrons(items, x, by, w, bh);
      x += w + g;
    }
    const bottom = parts.length ? by - g : r.y + r.h - pad;
    return { radius: null, move: ring(r.x + pad, r.y + pad, r.w - 2 * pad, Math.max(0, bottom - r.y - pad), u * 0.12) };
  }

  // Mouse silhouette: dome top, M1 and M2 following its curve, wheel between them,
  // movement indicator in the body.
  function mouseShape(r, m, u, g, items) {
    const pad = Math.max(3, g * 0.7);
    const split = Math.max(2, g * 0.45);
    const small = Math.max(3, u * 0.07);
    const b = m.buttons || {};
    const top = { rx: r.w / 2, ry: Math.min(r.h * 0.32, r.w * 0.6) };
    const bot = { rx: r.w / 2, ry: Math.min(r.h * 0.42, r.w * 0.75) };
    const bh = r.h * 0.42;
    const sw = b.scroll !== false ? Math.max(8, r.w * 0.13) : 0;
    const bw = (r.w - 2 * pad - sw - (sw ? 2 : 1) * split) / 2;
    const cx = Math.max(small, Math.min(bw - small, top.rx - pad));
    const cy = Math.max(small, top.ry - pad);
    const btn = (codes, x, radius) => items.push({ kind: 'mbtn', codes, combo: false, label: '', counter: Boolean(m.counters), x, y: r.y + pad, w: bw, h: bh, radius });
    if (b.m1 !== false) btn(['m1'], r.x + pad, `${cx}px ${small}px ${small}px ${small}px / ${cy}px ${small}px ${small}px ${small}px`);
    if (b.m2 !== false) btn(['m2'], r.x + r.w - pad - bw, `${small}px ${cx}px ${small}px ${small}px / ${small}px ${cy}px ${small}px ${small}px`);
    if (sw) {
      const sx = r.x + (r.w - sw) / 2;
      const sy = r.y + pad + bh * 0.14;
      const sh = bh * 0.6;
      items.push({ kind: 'scroll', codes: ['m3'], combo: false, label: '', x: sx, y: sy, w: sw, h: sh, radius: '999px' });
      if (m.wheel !== false) chevrons(items, sx, sy, sw, sh);
    }
    const my = r.y + pad + bh + split;
    const mh = Math.max(0, r.y + r.h - pad - bot.ry * 0.25 - my);
    return {
      radius: `${top.rx}px ${top.rx}px ${bot.rx}px ${bot.rx}px / ${top.ry}px ${top.ry}px ${bot.ry}px ${bot.ry}px`,
      move: ring(r.x + pad * 2, my, r.w - pad * 4, mh, u * 0.05)
    };
  }

  // Returns every element to draw, in px relative to the stage origin.
  //   items: [{ kind, codes, combo, label, counter, x, y, w, h, radius? }]
  //     kind: 'key' | 'mbtn' | 'scroll' | 'chev-up' | 'chev-down'
  //   panel: { x, y, w, h, radius, move: { x, y, w, h, r } } | null
  function build(layout, theme) {
    const u = theme.keySize;
    const g = theme.gap;
    const items = [];
    for (const k of layout.keys || []) {
      const r = rectOf(k, u, g);
      items.push({ kind: 'key', codes: k.codes || [], combo: Boolean(k.combo), label: k.label || '', x: r.x, y: r.y, w: r.w, h: r.h });
    }

    let panel = null;
    const m = layout.mouse;
    if (m && m.show !== false) {
      const r = rectOf(m, u, g);
      const shape = (m.shape === 'panel' ? panelShape : mouseShape)(r, m, u, g, items);
      panel = { x: r.x, y: r.y, w: r.w, h: r.h, radius: shape.radius, move: m.movement && m.movement.show === false ? null : shape.move };
    }

    let maxX = 0, maxY = 0;
    for (const it of items) {
      maxX = Math.max(maxX, it.x + it.w);
      maxY = Math.max(maxY, it.y + it.h);
    }
    if (panel) {
      maxX = Math.max(maxX, panel.x + panel.w);
      maxY = Math.max(maxY, panel.y + panel.h);
    }
    return { items, panel, width: maxX, height: maxY, pad: PAD };
  }

  // Outer size of the overlay in px, including padding and theme scale.
  function outerSize(layout, theme) {
    const b = build(layout, theme);
    const s = theme.scale || 1;
    return { width: Math.ceil((b.width + 2 * PAD) * s), height: Math.ceil((b.height + 2 * PAD) * s) };
  }

  // Every physical input name the layout shows (main uses it as the hub filter).
  function inputNames(layout, expand) {
    const out = new Set();
    for (const it of build(layout, { keySize: 50, gap: 5 }).items) {
      for (const c of it.codes) for (const n of expand(c)) out.add(n);
    }
    return [...out];
  }

  return { build, outerSize, inputNames, PAD };
});
