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

  const f1 = (v) => (Math.round(v * 10) / 10).toString();

  // Mouse outline seen from above, as an SVG path in a W x H box at x0, y0: dome, widest
  // at the shoulder (sy), a slight waist (wi, at wy) and a round rear. n and r set how
  // full the nose and the rear are.
  function bodyPath(x0, y0, W, H, p) {
    const cx = x0 + W / 2, R = x0 + W, L = x0, Y = (v) => y0 + H * v;
    const P = (...v) => v.map(f1).join(' ');
    return 'M' + P(cx, y0) +
      'C' + P(cx + W * p.n, y0, R, Y(Math.max(0, p.sy - 0.22)), R, Y(p.sy)) +
      'C' + P(R, Y(p.sy + 0.14), R - W * p.wi, Y(p.wy - 0.12), R - W * p.wi, Y(p.wy)) +
      'C' + P(R - W * p.wi, Y(p.wy + 0.2), cx + W * p.r, y0 + H, cx, y0 + H) +
      'C' + P(cx - W * p.r, y0 + H, L + W * p.wi, Y(p.wy + 0.2), L + W * p.wi, Y(p.wy)) +
      'C' + P(L + W * p.wi, Y(p.wy - 0.12), L, Y(p.sy + 0.14), L, Y(p.sy)) +
      'C' + P(L, Y(Math.max(0, p.sy - 0.22)), cx - W * p.n, y0, cx, y0) + 'Z';
  }

  function roundRectPath(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    const P = (...v) => v.map(f1).join(' ');
    return 'M' + P(x + r, y) + 'H' + f1(x + w - r) + 'A' + P(r, r, 0, 0, 1, x + w, y + r) + 'V' + f1(y + h - r) +
      'A' + P(r, r, 0, 0, 1, x + w - r, y + h) + 'H' + f1(x + r) + 'A' + P(r, r, 0, 0, 1, x, y + h - r) +
      'V' + f1(y + r) + 'A' + P(r, r, 0, 0, 1, x + r, y) + 'Z';
  }

  // Styles: the body outline, button length (bh), wheel width, a decorative DPI button.
  const MICE = {
    mouse: { body: { sy: 0.36, wi: 0.035, wy: 0.68, n: 0.36, r: 0.42 }, bh: 0.43, wheel: 0.14 },
    sleek: { body: { sy: 0.46, wi: 0.06, wy: 0.73, n: 0.24, r: 0.34 }, bh: 0.47, wheel: 0.12, dpi: true },
    compact: { body: { sy: 0.4, wi: 0, wy: 0.64, n: 0.44, r: 0.46 }, bh: 0.42, wheel: 0.15 },
    float: { body: { sy: 0.36, wi: 0.035, wy: 0.68, n: 0.36, r: 0.42 }, bh: 0.43, wheel: 0.14 }
  };
  // Width of an auto-sized mouse as a share of its height.
  const MOUSE_RATIO = { mouse: 0.6, sleek: 0.52, compact: 0.72, float: 0.6, panel: 0.86 };

  // A part cut from an outline: item px box plus the outline (stage px) as a clip in item px.
  function part(items, o, shape) {
    o.clip = shape(-o.x, -o.y);
    items.push(o);
    return o;
  }

  // Mouse: M1 and M2 split by the wheel channel, side grips on the left flank, the
  // movement ring in the palm. Every part takes its shape from the body outline.
  function mouseShape(r, m, u, g, items) {
    const S = MICE[m.shape] || MICE.mouse;
    const b = m.buttons || {};
    const W = r.w, H = r.h;
    const pad = Math.max(2, g * 0.45);
    const split = Math.max(2, g * 0.35);
    const labels = Boolean(m.labels);
    const inner = (ins) => (dx, dy) => bodyPath(r.x + ins + dx, r.y + ins + dy, W - 2 * ins, H - 2 * ins, S.body);
    const bh = H * S.bh;
    const ww = b.scroll !== false ? Math.max(6, W * S.wheel) : 0;
    const chan = ww ? ww + split * 2 : split;
    const counter = Boolean(m.counters);
    if (b.m1 !== false) part(items, { kind: 'mbtn', codes: ['m1'], combo: false, label: labels ? 'M1' : '', counter, x: r.x, y: r.y, w: W / 2 - chan / 2, h: bh }, inner(pad));
    if (b.m2 !== false) part(items, { kind: 'mbtn', codes: ['m2'], combo: false, label: labels ? 'M2' : '', counter, x: r.x + W / 2 + chan / 2, y: r.y, w: W / 2 - chan / 2, h: bh }, inner(pad));
    if (ww) {
      const sy = r.y + pad + bh * 0.1, sh = bh * 0.56;
      items.push({ kind: 'scroll', codes: ['m3'], combo: false, label: '', x: r.x + (W - ww) / 2, y: sy, w: ww, h: sh, radius: '999px' });
      if (m.wheel !== false) chevrons(items, r.x + (W - ww) / 2, sy, ww, sh);
    }
    let palmTop = r.y + bh + split;
    if (S.dpi) {
      const dw = Math.max(5, ww * 0.7), dh = dw * 1.5;
      items.push({ kind: 'mbtn', codes: [], combo: false, label: '', small: true, x: r.x + (W - dw) / 2, y: palmTop + split, w: dw, h: dh, radius: '999px' });
      palmTop += dh + split * 2;
    }
    if (b.side) {
      // back (M4, rear) and forward (M5, front) as slim grips following the left flank
      const sw = Math.max(5, W * 0.1), sh = H * 0.11;
      const sy = r.y + bh + split * 2; // just behind M1, where the thumb rests
      const flank = inner(pad * 0.4);
      part(items, { kind: 'mbtn', codes: ['m5'], combo: false, label: labels ? 'M5' : '', small: true, x: r.x, y: sy, w: sw + pad * 0.4, h: sh }, flank);
      part(items, { kind: 'mbtn', codes: ['m4'], combo: false, label: labels ? 'M4' : '', small: true, x: r.x, y: sy + sh + split, w: sw + pad * 0.4, h: sh }, flank);
    }
    // movement ring in the palm, clear of the flanks and the rear curve
    const palmH = r.y + H * 0.92 - palmTop;
    const rad = Math.max(4, Math.min(W * 0.27, palmH * 0.42));
    const cy = palmTop + palmH * 0.48;
    return {
      body: m.shape === 'float' ? null : bodyPath(0, 0, W, H, S.body),
      move: { x: r.x + W / 2 - rad, y: cy - rad, w: rad * 2, h: rad * 2, r: rad }
    };
  }

  // Panel: a pad with two large buttons across the top (wheel between them), side buttons
  // in a column at the lower left, the movement ring beside them.
  function panelShape(r, m, u, g, items) {
    const b = m.buttons || {};
    const W = r.w, H = r.h;
    const pad = Math.max(3, g * 0.6);
    const split = Math.max(2, g * 0.4);
    const rad = Math.min(W, H) * 0.16;
    const labels = m.labels !== false;
    const bh = H * 0.42;
    const ww = b.scroll !== false ? Math.max(6, W * 0.13) : 0;
    const chan = ww ? ww + split * 2 : split;
    const counter = Boolean(m.counters);
    // the outer top corner follows the pad's corner, the rest are small
    const bw = W / 2 - chan / 2 - pad, oc = f1(Math.max(2, rad - pad)), ic = f1(Math.min(bw, bh) * 0.16);
    if (b.m1 !== false) items.push({ kind: 'mbtn', codes: ['m1'], combo: false, label: labels ? 'M1' : '', counter, x: r.x + pad, y: r.y + pad, w: bw, h: bh - pad, radius: `${oc}px ${ic}px ${ic}px ${ic}px` });
    if (b.m2 !== false) items.push({ kind: 'mbtn', codes: ['m2'], combo: false, label: labels ? 'M2' : '', counter, x: r.x + W / 2 + chan / 2, y: r.y + pad, w: bw, h: bh - pad, radius: `${ic}px ${oc}px ${ic}px ${ic}px` });
    if (ww) {
      const sy = r.y + pad + bh * 0.08, sh = bh - pad - bh * 0.16;
      items.push({ kind: 'scroll', codes: ['m3'], combo: false, label: '', x: r.x + (W - ww) / 2, y: sy, w: ww, h: sh, radius: '999px' });
      if (m.wheel !== false) chevrons(items, r.x + (W - ww) / 2, sy, ww, sh);
    }
    const top = r.y + bh + split;
    const low = r.y + H - pad - top;
    let mx = r.x + pad;
    if (b.side) {
      const sw = Math.max(8, W * 0.17), sh = (low - split) / 2;
      items.push({ kind: 'mbtn', codes: ['m5'], combo: false, label: labels ? 'M5' : '', small: true, x: mx, y: top, w: sw, h: sh, radius: f1(Math.min(sw, sh) * 0.35) + 'px' });
      items.push({ kind: 'mbtn', codes: ['m4'], combo: false, label: labels ? 'M4' : '', small: true, x: mx, y: top + sh + split, w: sw, h: sh, radius: f1(Math.min(sw, sh) * 0.35) + 'px' });
      mx += sw + split;
    }
    const aw = r.x + W - pad - mx;
    const rr = Math.max(4, Math.min(aw, low) / 2 - u * 0.06);
    return {
      body: roundRectPath(0, 0, W, H, rad),
      move: { x: mx + aw / 2 - rr, y: top + low / 2 - rr, w: rr * 2, h: rr * 2, r: rr }
    };
  }

  // Room between the board plate's edge and the keys (0 without a plate).
  function plateInset(theme) {
    return theme.plate && theme.plate !== 'none' ? Math.round(theme.gap * 1.2 + theme.keySize * 0.08) : 0;
  }

  // Returns every element to draw, in px relative to the stage origin.
  //   items: [{ kind, codes, combo, label, color?, counter, small?, x, y, w, h, radius? }]
  //     kind: 'key' | 'mbtn' | 'scroll' | 'chev-up' | 'chev-down'
  //   panel: { x, y, w, h, style, body (SVG path in panel px, null = no body), move: { x, y, w, h, r } } | null
  //   items with clip: an SVG path (item px) the part is cut to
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
      panel = { x: r.x, y: r.y, w: r.w, h: r.h, style: m.shape || 'mouse', body: shape.body, move: m.movement && m.movement.show === false ? null : shape.move };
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

  // An auto-sized mouse (size "auto", the default) is as tall as the keys beside it
  // (2.5 to 4.5 keys) or 3 keys below them, its width set by the style, and placed
  // snug against them again. Changes the layout in place; a manual size is left alone.
  function fitMouse(layout) {
    const m = layout.mouse;
    const keys = layout.keys || [];
    if (!m || m.show === false || m.size === 'manual' || !keys.length) return layout;
    const side = mouseSide(layout);
    const y0 = Math.min(...keys.map((k) => k.y)), y1 = Math.max(...keys.map((k) => k.y + k.h));
    const h = side === 'left' || side === 'right' ? Math.min(4.5, Math.max(2.5, y1 - y0)) : 3;
    const q = (v) => Math.round(v * 4) / 4;
    m.h = q(h);
    m.w = Math.max(1, q(m.h * (MOUSE_RATIO[m.shape] || MOUSE_RATIO.mouse)));
    if (side) placeMouse(layout, side);
    return layout;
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

  return { build, outerSize, inputNames, plateInset, placeMouse, mouseSide, fitMouse, bodyPath, MOUSE_RATIO, align, distribute, PAD };
});
