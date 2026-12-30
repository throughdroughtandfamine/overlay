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

  // Right-side points of a superellipse (front roundness pf, rear pr: 2 = ellipse,
  // higher = squarer) whose width follows w: [[t, share of full width]...] from nose to tail.
  function roundRectPath(x, y, w, h, r) {
    r = Math.max(0, Math.min(r, w / 2, h / 2));
    const P = (...v) => v.map(f1).join(' ');
    return 'M' + P(x + r, y) + 'H' + f1(x + w - r) + 'A' + P(r, r, 0, 0, 1, x + w, y + r) + 'V' + f1(y + h - r) +
      'A' + P(r, r, 0, 0, 1, x + w - r, y + h) + 'H' + f1(x + r) + 'A' + P(r, r, 0, 0, 1, x, y + h - r) +
      'V' + f1(y + r) + 'A' + P(r, r, 0, 0, 1, x + r, y) + 'Z';
  }

  // Styles: the body outline, button length (bh), wheel width, the gap between shell and
  // buttons (pad, in gaps), and an optional piece that defines the shell:
  //   rim: a raised top cover inside a rim, the buttons on the cover
  const CLASSIC = { sy: 0.36, wi: 0.035, wy: 0.68, n: 0.36, r: 0.42 };
  const MICE = {
    mouse: { body: CLASSIC, bh: 0.43, wheel: 0.14, pad: 0.45 },
    // esports shape: broad blunt nose, long buttons, a slight waist, round rear
    pro: { body: { sy: 0.32, wi: 0.05, wy: 0.6, n: 0.4, r: 0.42 }, bh: 0.47, wheel: 0.12, pad: 0.3 },
    contour: { body: { sy: 0.35, wi: 0.03, wy: 0.67, n: 0.38, r: 0.44 }, bh: 0.42, wheel: 0.14, pad: 0.4, rim: true }
  };
  // Width of an auto-sized mouse as a share of its height.
  const MOUSE_RATIO = { mouse: 0.6, pro: 0.56, contour: 0.62, panel: 0.75 };

  // A part cut from an outline: item px box plus the outline (stage px) as a clip in item px.
  function part(items, o, shape) {
    o.clip = shape(-o.x, -o.y);
    items.push(o);
    return o;
  }

  // Mouse: M1 and M2 split by the wheel channel, side grips on the left flank, the
  // movement ring in the palm. Every part takes its shape from the body outline; deco
  // pieces (never pressed) come first so the buttons sit on them.
  function mouseShape(r, m, u, g, items) {
    const S = MICE[m.shape] || MICE.mouse;
    const b = m.buttons || {};
    const W = r.w, H = r.h;
    const split = Math.max(2, g * 0.35);
    const rim = S.rim ? Math.max(2.5, g * 0.6) : 0; // the cover sits this far inside the shell
    const pad = rim + Math.max(1.5, g * S.pad);
    const labels = Boolean(m.labels);
    const outline = (ins, x = 0, y = 0) => bodyPath(x + ins, y + ins, W - 2 * ins, H - 2 * ins, S.body);
    const inner = (ins) => (dx, dy) => outline(ins, r.x + dx, r.y + dy);
    const bh = H * S.bh;
    const gw = Math.max(5, W * 0.1) + pad * 0.4; // side grip width
    const palmTop = r.y + bh + split;
    const deco = (x, y, w, h, ins) => part(items, { kind: 'deco', codes: [], combo: false, label: '', x, y, w, h }, inner(ins));
    if (S.rim) deco(r.x, r.y, W, H, rim);
    const ww = b.scroll !== false ? Math.max(6, W * S.wheel) : 0;
    const chan = ww ? ww + split * 2 : split;
    const counter = Boolean(m.counters);
    const top = pad + H * 0.018;
    // the buttons' boxes start at the cover's edge, so their corners round off instead of being cut
    if (b.m1 !== false) part(items, { kind: 'mbtn', codes: ['m1'], combo: false, label: labels ? 'M1' : '', counter, x: r.x + pad, y: r.y + top, w: W / 2 - chan / 2 - pad, h: bh - top }, inner(pad));
    if (b.m2 !== false) part(items, { kind: 'mbtn', codes: ['m2'], combo: false, label: labels ? 'M2' : '', counter, x: r.x + W / 2 + chan / 2, y: r.y + top, w: W / 2 - chan / 2 - pad, h: bh - top }, inner(pad));
    if (ww) {
      const sy = r.y + pad + bh * 0.1, sh = bh * 0.56;
      items.push({ kind: 'scroll', codes: ['m3'], combo: false, label: '', x: r.x + (W - ww) / 2, y: sy, w: ww, h: sh, radius: '999px' });
      if (m.wheel !== false) chevrons(items, r.x + (W - ww) / 2, sy, ww, sh);
    }
    if (b.side) {
      // back (M4, rear) and forward (M5, front) as slim grips following the left flank,
      // too narrow for a label
      const sh = H * 0.11;
      const sy = r.y + bh + split * 2; // just behind M1, where the thumb rests
      const flank = inner(Math.max(rim, pad * 0.4));
      const y4 = sy + sh + split;
      part(items, { kind: 'mbtn', codes: ['m5'], combo: false, label: '', small: true, x: r.x, y: sy, w: gw, h: sh }, flank);
      part(items, { kind: 'mbtn', codes: ['m4'], combo: false, label: '', small: true, x: r.x, y: y4, w: gw, h: sh }, flank);
    }
    // movement ring in the palm, clear of the flanks and the rear curve
    const palmH = r.y + H * 0.92 - palmTop;
    const rad = Math.max(4, Math.min(W * 0.27, palmH * 0.42));
    const cy = palmTop + palmH * 0.48;
    return {
      body: outline(0),
      move: { x: r.x + W / 2 - rad, y: cy - rad, w: rad * 2, h: rad * 2, r: rad }
    };
  }

  // Panel: a rounded pad, the movement ring centred on top, side buttons in a row under
  // it, M1 | wheel | M2 along the bottom.
  function panelShape(r, m, u, g, items) {
    const b = m.buttons || {};
    const W = r.w, H = r.h;
    const pad = Math.max(4, g);
    const labels = m.labels !== false;
    const counter = Boolean(m.counters);
    const parts = [];
    if (b.m1 !== false) parts.push({ kind: 'mbtn', codes: ['m1'], label: 'M1', weight: 1 });
    if (b.scroll !== false) parts.push({ kind: 'scroll', codes: ['m3'], label: '', weight: 0.42 });
    if (b.m2 !== false) parts.push({ kind: 'mbtn', codes: ['m2'], label: 'M2', weight: 1 });
    const bh = parts.length ? Math.min(u * 0.9, H * 0.3) : 0;
    let bottom = r.y + H - pad;
    if (parts.length) {
      const by = bottom - bh;
      const inner = W - 2 * pad - (parts.length - 1) * g;
      const total = parts.reduce((t, p) => t + p.weight, 0);
      let x = r.x + pad;
      for (const p of parts) {
        const w = (inner * p.weight) / total;
        items.push({ kind: p.kind, codes: p.codes, combo: false, label: labels ? p.label : '', counter: counter && p.kind === 'mbtn', x, y: by, w, h: bh, radius: p.kind === 'scroll' ? '999px' : undefined });
        if (p.kind === 'scroll' && m.wheel !== false) chevrons(items, x, by, w, bh);
        x += w + g;
      }
      bottom = by - g;
    }
    if (b.side) {
      // back / forward as a slim pair under the ring
      const sh = Math.max(8, u * 0.36), sw = (W - 2 * pad - g) * 0.36;
      const sy = bottom - sh;
      const sx = r.x + W / 2 - sw - g / 2;
      items.push({ kind: 'mbtn', codes: ['m5'], combo: false, label: labels ? 'M5' : '', small: true, x: sx, y: sy, w: sw, h: sh, radius: '999px' });
      items.push({ kind: 'mbtn', codes: ['m4'], combo: false, label: labels ? 'M4' : '', small: true, x: sx + sw + g, y: sy, w: sw, h: sh, radius: '999px' });
      bottom = sy - g;
    }
    const top = r.y + pad, aw = W - 2 * pad, ah = bottom - top;
    const rr = Math.max(4, Math.min(aw, ah) / 2 - u * 0.04);
    return {
      body: roundRectPath(0, 0, W, H, Math.min(W, H) * 0.14),
      move: { x: r.x + W / 2 - rr, y: top + ah / 2 - rr, w: rr * 2, h: rr * 2, r: rr }
    };
  }

  // Room between the board plate's edge and the keys (0 without a plate).
  function plateInset(theme) {
    return theme.plate && theme.plate !== 'none' ? Math.round(theme.gap * 1.2 + theme.keySize * 0.08) : 0;
  }

  // Room around the keys for the board's shape, so the corner keys stay inside it:
  // inside the corner arc of a rounded or pill board, clear of a cut corner.
  // contentH: height of what sits on the board. Returns { x, y, r (corner radius) }.
  function boardInset(theme, contentH) {
    const d = plateInset(theme);
    if (!d) return { x: 0, y: 0, r: 0 };
    const rk = theme.cap === 'pill' ? theme.keySize / 2 : Math.min(theme.radius || 0, theme.keySize / 2); // key corner
    const m = d * 0.35; // breathing room between a corner key and the edge
    // a key corner (radius rk) inset c fits a board corner of radius R when its centre is
    // within R - rk - m of the arc's centre
    const fit = (R, c) => Math.max(c, Math.ceil(R - rk - (R - rk - m) * Math.SQRT1_2));
    if (theme.board === 'pill') {
      // the ends are half circles: keys move in from the sides until their corners fit
      const R = contentH / 2 + d, dy = contentH / 2 - rk;
      const room = Math.max(0, (R - rk - m) ** 2 - dy * dy);
      return { x: Math.max(d, Math.ceil(R - rk - Math.sqrt(room))), y: d, r: 0 };
    }
    if (theme.board === 'chamfered') {
      const c = Math.max(d, Math.ceil((theme.keySize * 0.32) / 2 + m - rk * (1 - Math.SQRT1_2))); // cut as in overlay.css
      return { x: c, y: c, r: 0 };
    }
    let c = d, r = 0; // rounded: the radius grows with the inset
    for (let i = 0; i < 4; i++) {
      r = Math.round(theme.radius * 1.15 + c * 0.55);
      c = fit(r, d);
    }
    return { x: c, y: c, r };
  }

  // Returns every element to draw, in px relative to the stage origin.
  //   items: [{ kind, codes, combo, label, color?, counter, small?, x, y, w, h, radius? }]
  //     kind: 'key' | 'mbtn' | 'scroll' | 'chev-up' | 'chev-down' | 'deco' (a shell piece, never pressed)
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
    const inset = boardInset(theme, maxY);
    if (inset.y) {
      const move = (o) => { o.x += inset.x; o.y += inset.y; };
      items.forEach(move);
      if (panel) {
        move(panel);
        if (panel.move) move(panel.move);
      }
      maxX += inset.x * 2;
      maxY += inset.y * 2;
      plate = { x: 0, y: 0, w: maxX, h: maxY, r: theme.board === 'pill' ? maxY / 2 : inset.r };
    }

    let caption = null;
    if (layout.caption) {
      const ch = Math.round(u * 0.62);
      caption = { x: 0, y: maxY + g, w: maxX, h: ch };
      maxY += g + ch;
    }
    return { items, panel, plate, caption, inset, width: maxX, height: maxY, pad: PAD };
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
