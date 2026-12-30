// Overlay page (OBS Browser Source, on-screen window, settings preview): feeds
// local WebSocket input to the animation engine; writes only transform/opacity.
(function () {
  'use strict';
  const qs = new URLSearchParams(location.search);
  const role = qs.get('role') || 'overlay';
  const stage = document.getElementById('stage');
  const statusEl = document.getElementById('status');
  const engine = GKAnim.createEngine();
  const out = engine.out;

  let els = []; // per engine index: { inner, on, glow, fx, fxKind, fill, cnt, count }
  let defs = []; // per engine index: { groups: [[names]], combo, isDown }
  let codeMap = new Map(); // physical name -> [engine index, ...]
  const held = new Set(); // physical names held right now (a repeated press is harmless)
  let lastP, lastS, lastG, lastF, lastX;
  let mv = null; // movement indicator elements
  let mouse = null; // the mouse as one piece, so it can lean into the movement
  let origin = ''; // the stage's resting transform
  let lastLean = '', lastMouse = '';
  let ribs = null; // wheel ribs (spin), with their spacing
  let lastWheel = -1;
  let sinkPx = 0; // sink/keycap press travel; 0 = depress by scale
  let popK = 1;
  let caption = null; // combo caption: { box, chips: [{ el, plus, w }], order: [index], timer }
  const FX_MS = { ripple: 480, flash: 260 };
  let mouseStyle = 'spring';
  let lastDot = '', lastArrow = '';
  let trailDrawn = false;

  let raf = 0;
  let measureFrames = 0;
  let frameMs = 0; // shortest time between drawn frames (0 = every refresh)
  const intervals = new Float64Array(48);
  let intervalCount = 0;
  let prevTs = 0;
  let reportedHz = 0;
  let socket = null;

  // ?bench=1: frame timings for tools/bench/browser.js.
  const bench = qs.has('bench') ? { ts: new Float64Array(20000), work: new Float64Array(20000), n: 0 } : null;

  // A colour as "r, g, b" and alpha, so the CSS can fade it with rgba(). The newer
  // rgb(from …) and color-mix() don't exist in the Chromium of OBS 30.
  const ink = document.createElement('canvas').getContext('2d');
  function parts(color) {
    const stops = /gradient/.test(color) && color.match(/#[0-9a-f]{3,8}|rgba?\([^)]*\)/gi);
    ink.fillStyle = 'transparent';
    ink.fillStyle = stops ? stops[stops.length - 1] : color;
    const v = ink.fillStyle; // '#rrggbb', or 'rgba(r, g, b, a)' when see-through
    if (v[0] === '#') return [1, 3, 5].map((i) => parseInt(v.slice(i, i + 2), 16)).concat(1);
    return v.match(/[\d.]+/g).map(Number);
  }
  function setColor(e, name, color) {
    const [r, g, b, a] = parts(color);
    e.style.setProperty(name, color);
    e.style.setProperty(name + '-rgb', `${r}, ${g}, ${b}`);
    e.style.setProperty(name + '-a', String(a));
  }
  const FADED = ['--idle', '--hl', '--hl-edge', '--panel', '--plate', '--plate-border', '--glow', '--press', '--idle-border'];

  // Glass lets the game show through, so its labels get a halo of the opposite shade.
  function labelShadow(theme, seeThrough) {
    const own = theme.textShadow && theme.textShadow !== 'none' ? theme.textShadow : '';
    if (!seeThrough) return { text: own || 'none', icon: 'none' };
    const [r, g, b] = parts(theme.colors.idleText);
    const halo = 0.2126 * r + 0.7152 * g + 0.0722 * b > 120 ? '0, 0, 0' : '255, 255, 255';
    return { text: `0 0 1px rgba(${halo}, 0.9), 0 0 2px rgba(${halo}, 0.5), 0 1px 2px rgba(${halo}, 0.35)` + (/^0 0 /.test(own) ? ', ' + own : ''), icon: `drop-shadow(0 0 1px rgba(${halo}, 0.75))` };
  }

  function cssVars(theme) {
    const c = theme.colors;
    const u = theme.keySize;
    const fill = theme.fill ?? 1;
    const glass = parts(c.idle)[3] * fill < 0.5;
    const labels = labelShadow(theme, glass);
    return {
      '--u': u + 'px',
      '--gap': theme.gap + 'px',
      '--r': theme.radius + 'px',
      '--pad': GKLayout.PAD + 'px',
      '--font': theme.font,
      '--fw': String(theme.fontWeight),
      '--fs': Math.round(u * theme.fontSize * 10) / 10 + 'px',
      '--bw': theme.borderWidth + 'px',
      '--idle': c.idle,
      '--idle-border': c.idleBorder,
      '--idle-text': c.idleText,
      '--hl': c.highlight,
      '--hl-edge': c.highlightEdge,
      '--press': c.pressed,
      '--press-border': c.pressedBorder,
      '--press-text': c.pressedText,
      '--glow': c.glow,
      '--panel': c.panel,
      '--ring': c.ring,
      '--ind': c.indicator,
      '--ind-glow': c.indicatorGlow,
      '--text-shadow': labels.text,
      '--icon-shadow': labels.icon,
      '--shade': parts(c.panel)[3] * fill < 0.5 ? '0' : String(0.55 * fill), // the mouse's shadow would show through glass
      '--chev-on': c.pressed,
      '--fill': String(fill),
      // a shadow under see-through keys reads as a dark smudge: glass gets a hairline around it
      '--shadow': glass ? '0 0 3px rgba(0, 0, 0, 0.28)' : fill < 1 ? 'none' : theme.shadow || 'none',
      '--edge-shadow': glass ? 'drop-shadow(0 0 1px rgba(0, 0, 0, 0.55))' : 'none',
      '--blur': (theme.blurPx || 0) + 'px',
      '--plate': c.plate || c.panel,
      '--plate-border': c.plateBorder || c.idleBorder,
      '--ls': (theme.letterSpacing ?? 0.06) + 'em',
      '--skirt': Math.max(2, Math.round(u * 0.085)) + 'px',
      '--idle-keys': String(theme.idleKeys ?? 1)
    };
  }

  function el(tag, cls, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
  }

  // An SVG holding one path, drawn in its parent's px (outlines and shadows of the mouse).
  const NS = 'http://www.w3.org/2000/svg';
  function svgPath(parent, cls, d) {
    const s = document.createElementNS(NS, 'svg');
    s.setAttribute('class', cls);
    const p = document.createElementNS(NS, 'path');
    p.setAttribute('d', d);
    s.appendChild(p);
    parent.appendChild(s);
    return s;
  }

  function place(e, r) {
    e.style.left = r.x + 'px';
    e.style.top = r.y + 'px';
    e.style.width = r.w + 'px';
    e.style.height = r.h + 'px';
  }

  // Render at the real size (CSS scaling would blur text). In OBS the overlay fills the source.
  function sized(theme, layout) {
    let s = theme.scale;
    if (role === 'overlay') {
      const one = GKLayout.outerSize(layout, Object.assign({}, theme, { scale: 1 }));
      const fit = Math.min(innerWidth / one.width, innerHeight / one.height);
      if (fit > 0) s = fit;
    }
    return Object.assign({}, theme, {
      keySize: theme.keySize * s, gap: theme.gap * s, radius: theme.radius * s,
      borderWidth: theme.borderWidth * s, blurPx: (theme.blurPx || 0) * s, scale: 1, pad: GKLayout.PAD * s
    });
  }

  let lastMsg = null;

  // Fade when idle: a class toggled by one timer; the opacity transition runs on the compositor.
  let fadeAfter = 0;
  let fadeTimer = 0;
  function activity() {
    clearTimeout(fadeTimer);
    stage.classList.remove('idle');
    if (fadeAfter > 0 && !held.size && !(lastMsg && lastMsg.hidden)) fadeTimer = setTimeout(() => stage.classList.add('idle'), fadeAfter); // never while a key is held
  }
  // A key's own pressed colour (validated #rrggbb), set once at build time.
  function pressColor(k, hex) {
    const [r, g, b] = parts(hex);
    const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
    const lighter = (f) => `rgb(${[r, g, b].map((c) => Math.round(c + (255 - c) * f)).join(', ')})`;
    k.style.setProperty('--press', `linear-gradient(160deg, ${lighter(0.45)}, ${hex})`);
    k.style.setProperty('--press-border', lighter(0.6));
    k.style.setProperty('--press-text', lum > 0.6 ? '#0b0d12' : '#ffffff');
    setColor(k, '--glow', `rgba(${r}, ${g}, ${b}, 0.8)`);
  }

  // The overlay arrives (first draw, another profile, shown again) with a short rise.
  function arrive() {
    const t = { duration: 420, easing: 'cubic-bezier(0.2, 0.8, 0.2, 1)' };
    stage.animate([{ opacity: 0 }, {}], t);
    stage.animate([{ transform: 'translateY(8px) scale(0.985)' }, {}], Object.assign({ composite: 'add' }, t));
  }

  function build(msg) {
    const fresh = !msg.hidden && (!lastMsg || lastMsg.hidden || lastMsg.name !== msg.name);
    lastMsg = msg;
    const profile = msg.profile;
    const theme = sized(msg.theme, profile.layout);
    const layout = GKLayout.build(profile.layout, theme);
    const vars = cssVars(theme);
    for (const k of Object.keys(vars)) stage.style.setProperty(k, vars[k]);
    for (const k of FADED) setColor(stage, k, vars[k]);
    // The perspective is always there: without it the browser re-walks every layer (a paint) each
    // time the board or the mouse moves. Flat, it changes no pixel.
    origin = `translate(${theme.pad}px, ${theme.pad}px) perspective(${Math.round(Math.max(layout.width, layout.height) * 2.2)}px)`;
    stage.style.transform = origin;
    stage.style.transformOrigin = `${layout.width / 2}px ${layout.height / 2}px`;
    stage.style.opacity = msg.hidden ? '0' : String(theme.opacity);
    if (fresh) arrive();
    const anim = profile.animation || {};
    fadeAfter = (anim.idleFadeSec || 0) * 1000;
    stage.style.setProperty('--idle-opacity', String(theme.opacity * (anim.idleOpacity ?? 0.25)));
    activity();
    stage.style.width = layout.width + 'px';
    stage.style.height = layout.height + 'px';
    stage.classList.toggle('blur', Boolean(theme.blur));
    const cap = theme.cap || 'glass';
    const effect = theme.effect || 'glow';
    stage.className = stage.className.replace(/\b(cap|fx|plate|board|lab|case|click)-\S+/g, '').trim() +
      ` click-${(profile.layout.mouse && profile.layout.mouse.click) || 'keys'} cap-${cap} fx-${effect} plate-${theme.plate || 'none'} board-${theme.board || 'rounded'} lab-${theme.labelPos || 'center'} case-${theme.labelCase || 'asis'}`;
    stage.textContent = '';
    // press travel in px (down for sink and keycaps, up for lift); 0 = depress by scale
    sinkPx = effect === 'lift' ? -theme.keySize * 0.1 : cap === 'keycap' ? Math.max(2, Math.round(theme.keySize * 0.085)) * 0.85 : effect === 'sink' ? theme.keySize * 0.06 : 0;
    popK = effect === 'pop' ? -2 : 1; // pop grows the key instead of pressing it in

    els = [];
    defs = [];
    codeMap = new Map();
    mv = null;
    mouse = null;
    ribs = null;
    lastWheel = -1;
    caption = null;

    // The user's image: laid out once over the whole board; each element that shows it
    // gets the part under itself, so keys read as windows onto one picture.
    const bg = profile.background && profile.background.image ? profile.background : null;
    const board = layout.plate || { x: 0, y: 0, w: layout.width, h: layout.caption ? layout.caption.y - theme.gap : layout.height, r: Math.round(theme.radius * 1.15) };
    const showsImage = (kind) => bg && (kind === 'key' || (bg.mouse && (kind === 'mbtn' || kind === 'deco' || kind === 'scroll')));
    const picture = (parent, r, bordered = true) => {
      const clip = el('div', 'bgi-clip');
      parent.insertBefore(clip, parent.firstChild); // under the label
      const e = Math.ceil((bg.blur || 0) * 2); // blur needs room past the edge
      const p = el('div', 'bgi', clip);
      const bw = bordered ? ' - var(--bw)' : ''; // children sit inside the border
      Object.assign(p.style, { left: `calc(${board.x - r.x - e}px${bw})`, top: `calc(${board.y - r.y - e}px${bw})`, width: board.w + 2 * e + 'px', height: board.h + 2 * e + 'px' });
    };
    if (bg) {
      stage.style.setProperty('--bgi', `url("/img/${bg.image}")`);
      stage.style.setProperty('--bgi-fit', bg.fit === 'contain' ? 'contain' : 'cover');
      stage.style.setProperty('--bgi-pos', `${bg.x}% ${bg.y}%`);
      stage.style.setProperty('--bgi-op', String(bg.opacity));
      stage.style.setProperty('--bgi-fx', `blur(${bg.blur}px) brightness(${1 - bg.dim})`);
    }

    if (layout.plate) {
      const pl = el('div', 'plate', stage);
      place(pl, layout.plate);
      pl.style.borderRadius = layout.plate.r + 'px';
      if (bg && bg.show === 'board') picture(pl, layout.plate);
    } else if (bg && bg.show === 'board') {
      const b = el('div', 'bgi-board', stage);
      place(b, board);
      b.style.borderRadius = board.r + 'px';
      picture(b, board);
    }

    // mouse panel background first, so its buttons sit on top
    let panelEl = null;
    if (layout.panel) {
      const g = el('div', 'mg', stage);
      const p = layout.panel;
      g.style.transformOrigin = `${p.x + p.w / 2}px ${p.y + p.h * 0.75}px`; // turns around the palm
      mouse = { el: g, px: theme.keySize * 0.05, deg: p.body ? 2.4 : 0 }; // the flat panel only slides
      panelEl = el('div', 'mp mp-' + layout.panel.style, g);
      place(panelEl, layout.panel);
      const body = layout.panel.body;
      if (body) {
        svgPath(panelEl, 'mp-shade', body); // soft shadow under the shell (painted once)
        const pb = el('div', 'mp-base', panelEl);
        pb.style.clipPath = `path('${body}')`;
        svgPath(pb, 'mp-line', body);
        if (bg && bg.show === 'keys' && bg.mouse) picture(pb, layout.panel, false);
      }
    }
    // The two specks sit just outside the part and show nothing: they make the clip larger than the
    // part, or OBS 30 (Chromium 103) leaks a hairline along the part's box while it is pressed.
    const cut = (e, it) => { if (e) e.style.clipPath = `path('${it.clip} M-9 -9h.01v.01Z M${it.w + 9} ${it.h + 9}h.01v.01Z')`; };

    const icons = theme.icons !== false;
    const content = (parent, it) => {
      const icon = icons && it.kind === 'key' ? GKIcons.iconFor(it.codes, it.label) : null;
      const l = el('span', 'lbl' + (icon ? ' ico' : ''), parent);
      if (icon) l.innerHTML = GKIcons.svg(icon);
      else l.textContent = it.label;
    };

    layout.items.forEach((it, i) => {
      const parent = it.kind === 'key' || !mouse ? stage : mouse.el;
      const groups = it.codes.map((c) => GKKeys.expand(c));
      defs.push({ groups, combo: it.combo && groups.length > 1, isDown: false, kind: it.kind, label: it.label, codes: it.codes });
      for (const n of new Set(groups.flat())) {
        if (!codeMap.has(n)) codeMap.set(n, []);
        codeMap.get(n).push(i);
      }

      if (it.kind === 'chev-up' || it.kind === 'chev-down') {
        const c = el('div', 'chev ' + it.kind, parent);
        place(c, it);
        c.style.setProperty('--cw', it.w + 'px');
        c.style.setProperty('--ch', it.h + 'px');
        el('i', 'off', c);
        const on = el('i', 'on', c);
        els.push({ inner: null, on, glow: null, fx: null, fxKind: null, fill: null, cnt: null, count: 0 });
        return;
      }

      const k = el('div', 'k' + (it.kind === 'mbtn' ? ' mb' : '') + (it.small ? ' small' : '') + (it.kind === 'scroll' ? ' sc' : '') + (it.kind === 'deco' ? ' deco' : '') + (it.clip ? ' cut' : ''), parent);
      place(k, it);
      if (it.radius) k.style.setProperty('--r', it.radius);
      if (it.color) pressColor(k, it.color);
      if (cap === 'keycap') el('div', 'k-skirt', k);
      const lift = effect === 'lift' && it.kind !== 'scroll' && !it.clip ? el('div', 'k-lift', k) : null; // shadow left behind as the key rises
      const inner = el('div', 'k-in', k);
      const base = el('div', 'k-base', inner);
      const glow = effect === 'glow' ? el('div', 'k-glow', inner) : null;
      // ripple and flash for the theme's effect; mouse buttons always ripple on a click
      const fxKind = effect === 'ripple' || effect === 'flash' ? effect : it.kind === 'mbtn' ? 'ripple' : null;
      let fx = null;
      let fill = null;
      if (fxKind || effect === 'fill') {
        const clip = el('div', 'k-clip', inner);
        if (effect === 'fill') fill = el('div', 'k-fill', clip);
        if (fxKind) fx = el('div', 'k-fx ' + fxKind, clip);
      }
      const on = el('div', 'k-on', inner);
      if (it.clip) {
        // a part of the mouse shell: cut to the shell, its outer edge drawn as a line
        [base, glow, on, fill && fill.parentNode, fx && fx.parentNode, k.querySelector('.k-skirt')].forEach((e) => cut(e, it));
        svgPath(base, 'k-line', it.clip);
        svgPath(on, 'k-line', it.clip);
      }
      if (showsImage(it.kind) && bg.show !== 'board') picture(bg.show === 'pressed' ? on : base, it);
      if (it.kind === 'scroll') {
        const wheel = el('div', 'scroll-wheel', base);
        const r = el('div', 'ribs', wheel);
        ribs = { el: r, sp: Math.max(3, Math.round(it.w * 0.16)) };
        r.style.setProperty('--sp', ribs.sp + 'px');
        el('div', 'scroll-wheel', on);
      } else if (it.label || it.kind === 'key') {
        content(base, it);
        content(on, it);
      }
      let cnt = null;
      if (it.counter) {
        cnt = el('span', 'cnt', inner);
        cnt.textContent = '0';
      }
      els.push({ inner, on, glow, fx, fxKind, fill, cnt, lift, count: 0 });
    });

    if (layout.caption) buildCaption(layout, content);

    if (layout.panel && layout.panel.move) {
      // its own layer after the items, so shell pieces never cover it
      const host = el('div', 'mp', mouse.el);
      place(host, layout.panel);
      buildMovement(host, layout.panel, profile.layout.mouse.movement || {}, theme);
    }

    const n = els.length;
    engine.setKeyCount(n);
    els.forEach((e, i) => engine.setFx(i, e.fxKind ? FX_MS[e.fxKind] : 0));
    layout.items.forEach((it, i) => {
      if (it.kind === 'key') engine.setPos(i, ((it.x + it.w / 2) / layout.width) * 2 - 1, ((it.y + it.h / 2) / layout.height) * 2 - 1);
    });
    engine.setAnimation(profile.animation);
    frameMs = anim.maxFps ? 1000 / anim.maxFps : 0;
    const movement = profile.layout.mouse && profile.layout.mouse.show !== false ? profile.layout.mouse.movement : null;
    engine.setMouse(movement && movement.show !== false && layout.panel && layout.panel.move ? Object.assign({ enabled: true }, movement) : null);
    lastP = new Float32Array(n).fill(-1);
    lastS = new Float32Array(n).fill(-1);
    lastG = new Float32Array(n).fill(-1);
    lastF = new Float32Array(n).fill(-1);
    lastX = new Float32Array(n).fill(-1);
    lastDot = lastArrow = lastLean = lastMouse = '';
    applyHeld();
    fitLabels();
    if (document.fonts) document.fonts.ready.then(fitLabels);
    document.body.classList.toggle('edit', Boolean(msg.edit) && role === 'window');
    measure();
  }

  // Long labels shrink to fit their key, once per build (never while animating).
  function fitLabels() {
    const range = document.createRange();
    for (const l of stage.querySelectorAll('.k .lbl:not(.ico)')) {
      if (!l.textContent) continue;
      l.style.fontSize = '';
      range.selectNodeContents(l);
      const text = range.getBoundingClientRect().width;
      const room = l.getBoundingClientRect().width * 0.86; // keep a little room at the edges
      if (text > room && room > 0) l.style.fontSize = parseFloat(getComputedStyle(l).fontSize) * Math.max(0.5, room / text) + 'px';
    }
  }

  // Combo caption: one chip per key, made once; showing a combo only moves and fades
  // chips (transform/opacity), so it never lays out while you type.
  const MOD_RANK = { ctrl: 0, lctrl: 0, rctrl: 0, shift: 1, lshift: 1, rshift: 1, alt: 2, lalt: 2, ralt: 2, meta: 3, lmeta: 3, rmeta: 3 };
  function buildCaption(layout, content) {
    const r = layout.caption;
    const box = el('div', 'caption', stage);
    place(box, r);
    const chips = [];
    layout.items.forEach((it, i) => {
      if (it.kind !== 'key') return;
      const plus = el('span', 'cplus', box);
      plus.textContent = '+';
      const chip = el('span', 'chip', box);
      content(chip, it);
      chips[i] = { el: chip, plus, w: 0, pw: 0, rank: MOD_RANK[it.codes[0]] ?? 9 };
    });
    for (const c of chips) if (c) { c.w = c.el.offsetWidth; c.pw = c.plus.offsetWidth; } // measured once
    caption = { box, chips, order: [], timer: 0, width: r.w };
  }

  function updateCaption(i, isDown) {
    const c = caption;
    if (!c || !c.chips[i]) return;
    c.order = c.order.filter((j) => j !== i);
    if (isDown) c.order.push(i);
    clearTimeout(c.timer);
    if (!c.order.length) {
      c.timer = setTimeout(() => c.box.classList.remove('show'), 650); // the last combo lingers, then fades
      return;
    }
    const shown = c.order.slice().sort((a, b) => c.chips[a].rank - c.chips[b].rank || c.order.indexOf(a) - c.order.indexOf(b));
    let total = 0;
    shown.forEach((j, n) => (total += c.chips[j].w + (n ? c.chips[j].pw : 0)));
    let x = Math.max(0, (c.width - total) / 2);
    const visible = new Set(shown);
    c.chips.forEach((ch, j) => {
      if (!ch || visible.has(j)) return;
      ch.el.style.opacity = '0';
      ch.plus.style.opacity = '0';
      ch.on = false;
    });
    shown.forEach((j, n) => {
      const ch = c.chips[j];
      // a chip that appears jumps into place and fades in; shown chips slide over
      const move = ch.on ? '' : 'opacity 0.12s ease';
      ch.el.style.transition = move;
      ch.plus.style.transition = move;
      ch.on = true;
      ch.plus.style.opacity = n ? '1' : '0';
      if (n) {
        ch.plus.style.transform = `translateX(${x.toFixed(1)}px)`;
        x += ch.pw;
      }
      ch.el.style.transform = `translateX(${x.toFixed(1)}px)`;
      ch.el.style.opacity = '1';
      x += ch.w;
    });
    c.box.classList.add('show');
  }

  function buildMovement(panelEl, panel, movement, theme) {
    const m = panel.move;
    const box = el('div', 'mv', panelEl);
    place(box, { x: m.x - panel.x, y: m.y - panel.y, w: m.w, h: m.h });
    const dot = Math.max(6, Math.round(theme.keySize * 0.16));
    box.style.setProperty('--dot', dot + 'px');
    box.style.setProperty('--rad', m.r + 'px');
    const ring = el('div', 'mv-ring', box);
    const rr = m.r + dot / 2;
    place(ring, { x: m.w / 2 - rr, y: m.h / 2 - rr, w: rr * 2, h: rr * 2 });
    mouseStyle = movement.style || 'spring';
    mv = { r: m.r, box, dot: null, arrow: null, shaft: null, head: null, canvas: null, ctx: null, color: theme.colors.indicator, w: m.w, h: m.h, dotSize: dot };
    if (mouseStyle === 'arrow') {
      mv.arrow = el('div', 'mv-arrow', box);
      mv.shaft = el('div', 'mv-shaft', mv.arrow);
      mv.head = el('div', 'mv-head', mv.arrow);
      mv.arrow.style.opacity = '0';
    } else {
      if (mouseStyle === 'trail') {
        const cv = el('canvas', 'mv-trail', box);
        const dpr = window.devicePixelRatio || 1;
        cv.width = Math.round(m.w * dpr * theme.scale);
        cv.height = Math.round(m.h * dpr * theme.scale);
        cv.style.width = m.w + 'px';
        cv.style.height = m.h + 'px';
        mv.canvas = cv;
        mv.ctx = cv.getContext('2d');
        mv.ctx.setTransform(dpr * theme.scale, 0, 0, dpr * theme.scale, 0, 0);
        trailDrawn = false;
      }
      mv.dot = el('div', 'mv-dot', box);
    }
  }

  function heldNow(i) {
    const d = defs[i];
    const anyHeld = (names) => names.some((n) => held.has(n));
    return d.combo ? d.groups.every(anyHeld) : d.groups.some(anyHeld);
  }

  function refresh(i) {
    const d = defs[i];
    const isDown = heldNow(i);
    if (isDown === d.isDown) return;
    d.isDown = isDown;
    if (isDown) {
      engine.keyDown(i);
      const e = els[i];
      if (e.cnt) e.cnt.textContent = String(++e.count);
    } else {
      engine.keyUp(i);
    }
    if (caption) updateCaption(i, isDown);
  }

  function onEvent(ev) {
    const op = ev.charCodeAt(0);
    const name = ev.slice(1);
    if (op === 43 /* + */) held.add(name);
    else if (op === 45 /* - */) held.delete(name);
    const targets = codeMap.get(name);
    if (!targets) return;
    for (const i of targets) {
      if (op === 42 /* * */) {
        if (!defs[i].combo) engine.pulse(i);
        if (ribs && defs[i].kind.startsWith('chev')) engine.wheelStep(defs[i].kind === 'chev-up' ? 1 : -1);
      } else {
        refresh(i);
      }
    }
  }

  // Show keys that are already held without animating them in (on connect or rebuild).
  function applyHeld() {
    for (let i = 0; i < defs.length; i++) {
      if (!defs[i].isDown && heldNow(i)) {
        defs[i].isDown = true;
        engine.setHeld(i);
      }
    }
  }

  function onMessage(msg) {
    if (msg.t === 'in') {
      if (msg.e) for (const ev of msg.e) onEvent(ev);
      if (fadeAfter > 0) activity();
      if (msg.m) engine.addMotion(msg.m[0], msg.m[1]);
      wake();
    } else if (msg.t === 'config') {
      realMsg = msg;
      build(look ? Object.assign({}, msg, look) : msg);
      wake();
      if (role === 'preview') parent.postMessage({ gk: 'drawn' }, '*'); // settings shows a note if this never comes
    } else if (msg.t === 'state') {
      held.clear();
      for (const name of msg.down || []) held.add(name);
      defs.forEach((d, i) => { if (d.isDown && !heldNow(i)) refresh(i); }); // let go while we weren't told
      applyHeld();
      activity();
      wake();
    } else if (msg.t === 'edit') {
      document.body.classList.toggle('edit', Boolean(msg.on) && role === 'window');
    }
  }

  function write() {
    const n = els.length;
    for (let i = 0; i < n; i++) {
      const e = els[i];
      const p = out.press[i];
      if (p !== lastP[i] && (Math.abs(p - lastP[i]) > 0.002 || p === 0 || p === 1)) {
        e.on.style.opacity = p === 0 ? '0' : p.toFixed(3);
        lastP[i] = p;
      }
      if (e.fill && p !== lastF[i]) {
        e.fill.style.transform = p === 0 ? 'translateY(101%)' : 'translateY(' + ((1 - p) * 101).toFixed(2) + '%)';
        lastF[i] = p;
      }
      if (e.inner) {
        // sink and keycap travel down; the other effects depress by scale
        const s = sinkPx ? out.dep[i] : out.scale[i];
        if (s !== lastS[i] && (Math.abs(s - lastS[i]) > 0.0002 || s === 1 || s === 0)) {
          if (sinkPx) e.inner.style.transform = s === 0 ? 'none' : 'translate3d(0,' + (s * sinkPx).toFixed(2) + 'px,0)';
          else e.inner.style.transform = s === 1 ? 'none' : 'scale(' + (1 - (1 - s) * popK).toFixed(4) + ')';
          if (e.lift) e.lift.style.opacity = s <= 0 ? '0' : Math.min(1, s).toFixed(3);
          lastS[i] = s;
        }
        const g = out.glow[i];
        if (e.glow && g !== lastG[i] && (Math.abs(g - lastG[i]) > 0.003 || g === 0)) {
          e.glow.style.opacity = g === 0 ? '0' : g.toFixed(3);
          e.glow.style.transform = g === 0 ? 'none' : 'scale(' + (1.09 - 0.09 * Math.min(1, g / 0.6)).toFixed(4) + ')';
          lastG[i] = g;
        }
        const f = out.fx[i];
        if (e.fx && f !== lastX[i]) {
          if (f >= 1) {
            e.fx.style.opacity = '0';
          } else if (e.fxKind === 'ripple') {
            const u = 1 - (1 - f) * (1 - f) * (1 - f); // ease-out: fast spread, slow fade
            e.fx.style.transform = 'scale(' + (0.12 + 1.2 * u).toFixed(4) + ')';
            e.fx.style.opacity = (0.6 * (1 - f) * (1 - f)).toFixed(3);
          } else {
            e.fx.style.opacity = ((1 - f) * (1 - f)).toFixed(3);
          }
          lastX[i] = f;
        }
      }
    }
    if (ribs && out.wheel !== lastWheel) {
      const frac = out.wheel - Math.floor(out.wheel);
      ribs.el.style.transform = frac === 0 ? 'none' : 'translate3d(0,' + (-frac * ribs.sp).toFixed(2) + 'px,0)';
      lastWheel = out.wheel;
    }
    const L = out.lean;
    const lean = L[2] === 0 && L[0] === 0 && L[1] === 0 ? '' : ' rotateX(' + (-L[1] * 1.6).toFixed(3) + 'deg) rotateY(' + (L[0] * 1.6).toFixed(3) + 'deg) scale(' + (1 - L[2] * 0.005).toFixed(5) + ')';
    if (lean !== lastLean) {
      stage.style.transform = origin + lean;
      lastLean = lean;
    }
    if (!mv) return;
    const k = engine.lean();
    if (mouse && k > 0) {
      const x = out.dotX * k;
      const t = x === 0 && out.dotY === 0 ? 'none' : 'translate3d(' + (x * mouse.px).toFixed(2) + 'px,' + (out.dotY * k * mouse.px).toFixed(2) + 'px,0) rotate(' + (x * mouse.deg).toFixed(3) + 'deg)';
      if (t !== lastMouse) {
        mouse.el.style.transform = t;
        lastMouse = t;
      }
    }
    const r = mv.r;
    if (mv.dot) {
      const t = 'translate3d(' + (out.dotX * r).toFixed(2) + 'px,' + (out.dotY * r).toFixed(2) + 'px,0)';
      if (t !== lastDot) {
        mv.dot.style.transform = t;
        mv.dot.style.opacity = out.dotOpacity.toFixed(3);
        lastDot = t;
      }
    }
    if (mv.arrow) {
      const len = Math.min(1, out.arrowLen);
      const key = out.arrowAngle.toFixed(3) + ':' + len.toFixed(4);
      if (key !== lastArrow) {
        mv.arrow.style.transform = 'rotate(' + out.arrowAngle.toFixed(4) + 'rad)';
        mv.arrow.style.opacity = Math.min(1, len * 2.2).toFixed(3);
        mv.shaft.style.transform = 'scaleX(' + Math.max(0.001, len).toFixed(4) + ')';
        mv.head.style.transform = 'translate3d(' + (len * r).toFixed(2) + 'px,0,0)';
        lastArrow = key;
      }
    }
    if (mv.ctx) drawTrail();
  }

  function drawTrail() {
    const ctx = mv.ctx;
    const count = out.trailCount;
    if (count === 0 && !trailDrawn) return;
    ctx.clearRect(0, 0, mv.w, mv.h);
    trailDrawn = count > 1;
    if (count < 2) return;
    const cx = mv.w / 2;
    const cy = mv.h / 2;
    const r = mv.r;
    const buf = out.trail;
    const cap = buf.length / 3;
    const now = out.now;
    const life = out.trailMs;
    ctx.lineCap = 'round';
    ctx.strokeStyle = mv.color;
    let a = out.trailStart;
    for (let j = 1; j < count; j++) {
      const b = (a + 1) % cap;
      const k = 1 - (now - buf[b * 3 + 2]) / life;
      if (k > 0) {
        ctx.globalAlpha = k * k * 0.85;
        ctx.lineWidth = mv.dotSize * (0.2 + 0.6 * k);
        ctx.beginPath();
        ctx.moveTo(cx + buf[a * 3] * r, cy + buf[a * 3 + 1] * r);
        ctx.lineTo(cx + buf[b * 3] * r, cy + buf[b * 3 + 1] * r);
        ctx.stroke();
      }
      a = b;
    }
    ctx.globalAlpha = 1;
  }

  function onFrame(ts) {
    raf = 0;
    // a fast display: draw only every other (third…) refresh; the first frame after a rest is never skipped
    if (frameMs && prevTs && ts - prevTs < frameMs - 1) {
      raf = requestAnimationFrame(onFrame);
      return;
    }
    const t0 = bench ? performance.now() : 0;
    const active = engine.frame(ts);
    write();
    if (prevTs) {
      intervals[intervalCount % intervals.length] = ts - prevTs;
      intervalCount++;
    }
    if (bench && bench.n < bench.ts.length) {
      bench.ts[bench.n] = ts;
      bench.work[bench.n] = performance.now() - t0;
      bench.n++;
    }
    if (measureFrames > 0) measureFrames--;
    if (active || measureFrames > 0) {
      prevTs = ts;
      raf = requestAnimationFrame(onFrame);
    } else {
      prevTs = 0; // loop sleeps: no frames, no timers
      maybeReportHz();
    }
  }

  function wake() {
    if (!raf) raf = requestAnimationFrame(onFrame);
  }

  // Run ~0.5 s of frames to learn the display refresh rate, then sleep.
  function measure() {
    measureFrames = 40;
    wake();
  }

  function maybeReportHz() {
    const m = Math.min(intervalCount, intervals.length);
    if (m < 12) return;
    const sorted = Array.from(intervals.subarray(0, m)).sort((a, b) => a - b);
    const median = sorted[m >> 1];
    if (!(median > 0)) return;
    const hz = Math.round(1000 / median);
    if (!reportedHz || Math.abs(hz - reportedHz) / reportedHz > 0.08) {
      reportedHz = hz;
      send({ t: 'hz', hz });
    }
  }

  function send(obj) {
    if (socket && socket.readyState === 1) socket.send(JSON.stringify(obj));
  }

  let retry = 500;
  function connect() {
    const pin = new URLSearchParams(location.search).get('profile');
    socket = new WebSocket(`ws://${location.host}/?role=${encodeURIComponent(role)}` + (pin ? `&profile=${encodeURIComponent(pin)}` : ''));
    socket.onopen = () => {
      retry = 500;
      statusEl.hidden = true;
      send({ t: 'hello', hz: reportedHz || 60, role });
    };
    socket.onmessage = (e) => {
      let msg;
      try {
        msg = JSON.parse(e.data);
      } catch (err) {
        return;
      }
      onMessage(msg);
    };
    socket.onclose = () => {
      onMessage({ t: 'state', down: [] }); // nothing stays lit while GlassKeys is away
      if (role !== 'overlay') {
        statusEl.textContent = 'GlassKeys is not running';
        statusEl.hidden = false;
      }
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 5000);
    };
  }

  // Settings preview only: the settings page can show a look that isn't saved
  // (theme hover, hold to compare). { gk: 'look', theme?, profile? } or { gk: 'look', clear: true }.
  let realMsg = null;
  let look = null;
  if (role === 'preview') {
    addEventListener('message', (e) => {
      const d = e.data;
      if (e.source !== parent || !d) return;
      if (d.gk === 'ping') return realMsg && parent.postMessage({ gk: 'drawn' }, '*');
      if (d.gk !== 'look') return;
      look = d.clear ? null : { theme: d.theme || undefined, profile: d.profile || undefined };
      if (look && !look.theme) delete look.theme;
      if (look && !look.profile) delete look.profile;
      if (realMsg) {
        build(look ? Object.assign({}, realMsg, look) : realMsg);
        wake();
      }
    });
  }

  addEventListener('resize', () => {
    if (role === 'overlay' && lastMsg) {
      build(lastMsg);
      wake();
    }
  });

  if (bench) {
    window.__gkBench = {
      reset() { bench.n = 0; },
      read() { return { ts: Array.from(bench.ts.subarray(0, bench.n)), work: Array.from(bench.work.subarray(0, bench.n)) }; },
      onMessage
    };
  }
  connect();
})();
