// Layout geometry shared by the overlay page and the main process (window size).
// Layout units: 1u = one key. A key w units wide spans w*keySize + (w-1)*gap px,
// so keys of any width line up on the same grid.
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

  // Returns every element to draw, in px relative to the stage origin.
  //   items: [{ kind, codes, combo, label, counter, x, y, w, h, style }]
  //     kind: 'key' | 'mbtn' | 'scroll' | 'chev-up' | 'chev-down'
  //   panel: { x, y, w, h, move: { x, y, w, h, r } } | null
  function build(layout, theme) {
    const u = theme.keySize;
    const g = theme.gap;
    const items = [];
    for (const k of layout.keys || []) {
      const r = rectOf(k, u, g);
      items.push({ kind: 'key', codes: k.codes || [], combo: Boolean(k.combo), label: k.label || '', style: k.style || null, x: r.x, y: r.y, w: r.w, h: r.h });
    }

    let panel = null;
    const m = layout.mouse;
    if (m && m.show !== false) {
      const r = rectOf(m, u, g);
      const pad = Math.max(4, g);
      const b = m.buttons || {};
      const showM1 = b.m1 !== false;
      const showM2 = b.m2 !== false;
      const showScroll = b.scroll !== false;
      const anyBottom = showM1 || showM2 || showScroll;
      const bh = anyBottom ? Math.min(u * 0.9, r.h * 0.38) : 0;
      const by = r.y + r.h - pad - bh;
      // bottom row: M1 | scroll | M2, widths 1 : 0.42 : 1
      const parts = [];
      if (showM1) parts.push({ kind: 'mbtn', codes: ['m1'], label: 'M1', weight: 1 });
      if (showScroll) parts.push({ kind: 'scroll', codes: ['m3'], label: '', weight: 0.42 });
      if (showM2) parts.push({ kind: 'mbtn', codes: ['m2'], label: 'M2', weight: 1 });
      const inner = r.w - 2 * pad - Math.max(0, parts.length - 1) * g;
      const total = parts.reduce((s, p) => s + p.weight, 0) || 1;
      let x = r.x + pad;
      for (const p of parts) {
        const w = (inner * p.weight) / total;
        items.push({ kind: p.kind, codes: p.codes, combo: false, label: p.label, counter: Boolean(m.counters) && p.kind === 'mbtn', x, y: by, w, h: bh });
        if (p.kind === 'scroll' && m.wheel !== false) {
          const cw = w * 0.5;
          const ch = bh * 0.15;
          items.push({ kind: 'chev-up', codes: ['wheelup'], combo: false, label: '', x: x + (w - cw) / 2, y: by + bh * 0.13, w: cw, h: ch });
          items.push({ kind: 'chev-down', codes: ['wheeldown'], combo: false, label: '', x: x + (w - cw) / 2, y: by + bh - bh * 0.13 - ch, w: cw, h: ch });
        }
        x += w + g;
      }
      // side buttons on the panel's left edge
      for (const [code, idx] of [['m5', 0], ['m4', 1]]) {
        if (!b[code]) continue;
        const sw = Math.max(6, u * 0.16);
        const sh = u * 0.42;
        items.push({ kind: 'mbtn', codes: [code], combo: false, label: '', side: true, x: r.x + pad, y: r.y + pad + idx * (sh + g * 0.6), w: sw, h: sh });
      }
      const moveTop = r.y + pad;
      const moveBottom = (anyBottom ? by - g : r.y + r.h - pad);
      const moveLeft = r.x + pad + (b.m4 || b.m5 ? Math.max(6, u * 0.16) + g : 0);
      const mw = r.x + r.w - pad - moveLeft;
      const mh = Math.max(0, moveBottom - moveTop);
      panel = {
        x: r.x, y: r.y, w: r.w, h: r.h,
        move: m.movement && m.movement.show === false ? null : { x: moveLeft, y: moveTop, w: mw, h: mh, r: Math.max(0, Math.min(mw, mh) / 2 - u * 0.12) }
      };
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
