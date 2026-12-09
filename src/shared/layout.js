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
    let mx = r.x + pad;
    const mh = Math.max(0, bottom - r.y - pad);
    if (b.side) {
      // back / forward as a narrow column at the left, like the thumb buttons
      const sw = Math.max(10, u * 0.42);
      const sh = (mh - g) / 2;
      items.push({ kind: 'mbtn', codes: ['m5'], combo: false, label: 'M5', small: true, x: mx, y: r.y + pad, w: sw, h: sh });
      items.push({ kind: 'mbtn', codes: ['m4'], combo: false, label: 'M4', small: true, x: mx, y: r.y + pad + sh + g, w: sw, h: sh });
      mx += sw + g;
    }
    return { radius: null, move: ring(mx, r.y + pad, r.x + r.w - pad - mx, mh, u * 0.12) };
  }

  // Mouse silhouettes. top/bot: how far the dome and the rear curve reach (fraction of
  // height, capped by width); bh: button length; wheel: wheel width; dpi: a decorative
  // DPI button behind the wheel.
  const MICE = {
    mouse: { top: [0.32, 0.6], bot: [0.42, 0.75], bh: 0.42, wheel: 0.13 },
    sleek: { top: [0.42, 0.85], bot: [0.3, 0.55], bh: 0.48, wheel: 0.1, dpi: true },
    compact: { top: [0.38, 0.95], bot: [0.52, 1], bh: 0.4, wheel: 0.14 }, // dome no taller than the buttons, so they follow it
    float: { top: [0.32, 0.6], bot: [0.42, 0.75], bh: 0.42, wheel: 0.13 }
  };

  // Mouse silhouette: dome top, M1 and M2 following its curve, wheel between them,
  // movement indicator in the body.
  function mouseShape(r, m, u, g, items) {
    const S = MICE[m.shape] || MICE.mouse;
    const pad = Math.max(3, g * 0.7);
    const split = Math.max(2, g * 0.45);
    const small = Math.max(3, u * 0.07);
    const b = m.buttons || {};
    const top = { rx: r.w / 2, ry: Math.min(r.h * S.top[0], r.w * S.top[1]) };
    const bot = { rx: r.w / 2, ry: Math.min(r.h * S.bot[0], r.w * S.bot[1]) };
    const bh = r.h * S.bh;
    const sw = b.scroll !== false ? Math.max(8, r.w * S.wheel) : 0;
    const both = r.w - 2 * pad - sw - (sw ? 2 : 1) * split;
    const bw1 = both * 0.5;
    const bw2 = both - bw1;
    // per corner: [x radius, y radius] of the outer top corner of each button
    const tl = [top.rx, top.ry];
    const tr = tl;
    const cxy = (c, bw) => [Math.max(small, Math.min(bw - small, c[0] - pad)), Math.max(small, c[1] - pad)];
    const [c1x, c1y] = cxy(tl, bw1);
    const [c2x, c2y] = cxy(tr, bw2);
    const btn = (codes, x, bw, radius) => items.push({ kind: 'mbtn', codes, combo: false, label: '', counter: Boolean(m.counters), x, y: r.y + pad, w: bw, h: bh, radius });
    if (b.m1 !== false) btn(['m1'], r.x + pad, bw1, `${c1x}px ${small}px ${small}px ${small}px / ${c1y}px ${small}px ${small}px ${small}px`);
    if (b.m2 !== false) btn(['m2'], r.x + r.w - pad - bw2, bw2, `${small}px ${c2x}px ${small}px ${small}px / ${small}px ${c2y}px ${small}px ${small}px`);
    let sideW = 0;
    if (b.side) {
      // back (M4) and forward (M5) on the left flank, forward in front
      sideW = Math.max(4, r.w * 0.075);
      const sh = r.h * 0.12;
      const sx = r.x + pad * 0.8;
      const sy = r.y + r.h * 0.5;
      items.push({ kind: 'mbtn', codes: ['m5'], combo: false, label: '', small: true, x: sx, y: sy, w: sideW, h: sh, radius: '999px' });
      items.push({ kind: 'mbtn', codes: ['m4'], combo: false, label: '', small: true, x: sx, y: sy + sh + split * 1.5, w: sideW, h: sh, radius: '999px' });
    }
    if (sw) {
      const sx = r.x + pad + bw1 + split;
      const sy = r.y + pad + bh * 0.14;
      const sh = bh * 0.6;
      items.push({ kind: 'scroll', codes: ['m3'], combo: false, label: '', x: sx, y: sy, w: sw, h: sh, radius: '999px' });
      if (m.wheel !== false) chevrons(items, sx, sy, sw, sh);
    }
    if (S.dpi) {
      const dw = Math.max(6, r.w * 0.09);
      items.push({ kind: 'mbtn', codes: [], combo: false, label: '', small: true, x: r.x + (r.w - dw) / 2, y: r.y + pad + bh + split * 2, w: dw, h: dw * 1.5, radius: '999px' });
    }
    const my = r.y + pad + bh + split + (S.dpi ? r.w * 0.135 + split * 2 : 0);
    const mh = Math.max(0, r.y + r.h - pad - bot.ry * 0.25 - my);
    const radius = `${top.rx}px ${top.rx}px ${bot.rx}px ${bot.rx}px / ${top.ry}px ${top.ry}px ${bot.ry}px ${bot.ry}px`;
    const inset = pad * 2 + sideW; // keep the ring clear of the side buttons, centred
    return { radius, move: ring(r.x + inset, my, r.w - inset * 2, mh, u * 0.05) };
  }

  // Room between the board plate's edge and the keys (0 without a plate).
  function plateInset(theme) {
    return theme.plate && theme.plate !== 'none' ? Math.round(theme.gap * 1.4 + theme.keySize * 0.1) : 0;
  }

  // Returns every element to draw, in px relative to the stage origin.
  //   items: [{ kind, codes, combo, label, color?, counter, small?, x, y, w, h, radius? }]
  //     kind: 'key' | 'mbtn' | 'scroll' | 'chev-up' | 'chev-down'
  //   panel: { x, y, w, h, style, radius, move: { x, y, w, h, r } } | null
  //   plate: { x, y, w, h, r } | null (the board behind everything)
  //   caption: { x, y, w, h } | null (combo caption strip below)
  function build(layout, theme) {
    const u = theme.keySize;
    const g = theme.gap;
    const items = [];
    for (const k of layout.keys || []) {
      const r = rectOf(k, u, g);
      items.push({ kind: 'key', codes: k.codes || [], combo: Boolean(k.combo), label: k.label || '', color: k.color, x: r.x, y: r.y, w: r.w, h: r.h });
    }

    let panel = null;
    const m = layout.mouse;
    if (m && m.show !== false) {
      const r = rectOf(m, u, g);
      const shape = m.shape === 'panel' ? panelShape(r, m, u, g, items) : mouseShape(r, m, u, g, items);
      panel = { x: r.x, y: r.y, w: r.w, h: r.h, style: m.shape || 'mouse', radius: shape.radius, move: m.movement && m.movement.show === false ? null : shape.move };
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

    let plate = null;
    const inset = plateInset(theme);
    if (inset) {
      const move = (o) => { o.x += inset; o.y += inset; };
      items.forEach(move);
      if (panel) {
        move(panel);
        if (panel.move) move(panel.move);
      }
      maxX += inset * 2;
      maxY += inset * 2;
      plate = { x: 0, y: 0, w: maxX, h: maxY, r: Math.round(theme.radius * 1.15 + inset * 0.55) };
    }

    let caption = null;
    if (layout.caption) {
      const ch = Math.round(u * 0.62);
      caption = { x: 0, y: maxY + g, w: maxX, h: ch };
      maxY += g + ch;
    }
    return { items, panel, plate, caption, width: maxX, height: maxY, pad: PAD };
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

  // Moves the mouse to the left of, right of or below the keys (grid units), then shifts
  // everything so the top-left item sits at 0,0. Changes the layout in place.
  const MOUSE_GAP = 0.3;
  function placeMouse(layout, side) {
    const m = layout.mouse;
    const keys = layout.keys || [];
    if (!m || !keys.length) return layout;
    const x0 = Math.min(...keys.map((k) => k.x)), y0 = Math.min(...keys.map((k) => k.y));
    const x1 = Math.max(...keys.map((k) => k.x + k.w)), y1 = Math.max(...keys.map((k) => k.y + k.h));
    const round = (v) => Math.round(v * 4) / 4;
    if (side === 'below') {
      m.x = round(x0 + (x1 - x0 - m.w) / 2);
      m.y = y1 + MOUSE_GAP;
    } else {
      m.x = side === 'left' ? x0 - MOUSE_GAP - m.w : x1 + MOUSE_GAP;
      m.y = round(y0 + (y1 - y0 - m.h) / 2);
    }
    const dx = Math.min(x0, m.x), dy = Math.min(y0, m.y);
    for (const it of keys.concat(m)) {
      it.x = +(it.x - dx).toFixed(2);
      it.y = +(it.y - dy).toFixed(2);
    }
    return layout;
  }

  // Where the mouse sits relative to the keys: 'left', 'right', 'below' or null.
  function mouseSide(layout) {
    const m = layout.mouse;
    const keys = layout.keys || [];
    if (!m || !keys.length) return null;
    const e = 1e-6;
    if (m.x >= Math.max(...keys.map((k) => k.x + k.w)) - e) return 'right';
    if (m.x + m.w <= Math.min(...keys.map((k) => k.x)) + e) return 'left';
    if (m.y >= Math.max(...keys.map((k) => k.y + k.h)) - e) return 'below';
    return null;
  }

  // Editor helpers on {x, y, w, h} items, changed in place.
  const r2 = (v) => Math.round(v * 100) / 100;
  function align(items, how) {
    const x0 = Math.min(...items.map((i) => i.x)), x1 = Math.max(...items.map((i) => i.x + i.w));
    const y0 = Math.min(...items.map((i) => i.y)), y1 = Math.max(...items.map((i) => i.y + i.h));
    for (const i of items) {
      if (how === 'left') i.x = x0;
      else if (how === 'right') i.x = r2(x1 - i.w);
      else if (how === 'center') i.x = r2((x0 + x1 - i.w) / 2);
      else if (how === 'top') i.y = y0;
      else if (how === 'bottom') i.y = r2(y1 - i.h);
      else if (how === 'middle') i.y = r2((y0 + y1 - i.h) / 2);
    }
    return items;
  }
  // Equal gaps between items along an axis; the first and last stay put.
  function distribute(items, axis) {
    const [p, s] = axis === 'y' ? ['y', 'h'] : ['x', 'w'];
    const list = items.slice().sort((a, b) => a[p] - b[p]);
    if (list.length < 3) return items;
    const first = list[0], last = list[list.length - 1];
    const used = list.reduce((t, i) => t + i[s], 0);
    const gap = (last[p] + last[s] - first[p] - used) / (list.length - 1);
    let at = first[p];
    for (const i of list) {
      i[p] = r2(Math.max(0, at));
      at += i[s] + gap;
    }
    return items;
  }

  return { build, outerSize, inputNames, plateInset, placeMouse, mouseSide, align, distribute, PAD };
});
