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

  let els = []; // per engine index: { inner, on, glow, cnt, count }
  let defs = []; // per engine index: { groups: [[names]], combo, isDown }
  let codeMap = new Map(); // physical name -> [engine index, ...]
  const held = new Set(); // physical names held right now (a repeated press is harmless)
  let lastP, lastS, lastG;
  let mv = null; // movement indicator elements
  let mouseStyle = 'spring';
  let lastDot = '', lastArrow = '';
  let trailDrawn = false;

  let raf = 0;
  let measureFrames = 0;
  const intervals = new Float64Array(48);
  let intervalCount = 0;
  let prevTs = 0;
  let reportedHz = 0;
  let socket = null;

  // ?bench=1: frame timings for tools/bench/browser.js.
  const bench = qs.has('bench') ? { ts: new Float64Array(20000), work: new Float64Array(20000), n: 0 } : null;

  function cssVars(theme) {
    const c = theme.colors;
    const u = theme.keySize;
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
      '--text-shadow': theme.textShadow || 'none',
      '--chev-on': c.pressed,
      '--fill': String(theme.fill ?? 1),
      '--shadow': (theme.fill ?? 1) < 1 ? 'none' : theme.shadow || 'none', // a shadow under see-through keys reads as a dark smudge
      '--blur': (theme.blurPx || 0) + 'px'
    };
  }

  function el(tag, cls, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.appendChild(e);
    return e;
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
    if (fadeAfter > 0 && !held.size) fadeTimer = setTimeout(() => stage.classList.add('idle'), fadeAfter); // never while a key is held
  }
  function build(msg) {
    lastMsg = msg;
    const profile = msg.profile;
    const theme = sized(msg.theme, profile.layout);
    const layout = GKLayout.build(profile.layout, theme);
    const vars = cssVars(theme);
    for (const k of Object.keys(vars)) stage.style.setProperty(k, vars[k]);
    stage.style.transform = `translate(${theme.pad}px, ${theme.pad}px)`;
    stage.style.opacity = String(theme.opacity);
    const anim = profile.animation || {};
    fadeAfter = (anim.idleFadeSec || 0) * 1000;
    stage.style.setProperty('--idle-opacity', String(theme.opacity * (anim.idleOpacity ?? 0.25)));
    activity();
    stage.style.visibility = msg.hidden ? 'hidden' : '';
    stage.style.width = layout.width + 'px';
    stage.style.height = layout.height + 'px';
    stage.classList.toggle('blur', Boolean(theme.blur));
    stage.textContent = '';

    els = [];
    defs = [];
    codeMap = new Map();
    mv = null;

    // mouse panel background first, so its buttons sit on top
    let panelEl = null;
    if (layout.panel) {
      panelEl = el('div', 'mp', stage);
      place(panelEl, layout.panel);
      const pb = el('div', 'mp-base', panelEl);
      if (layout.panel.radius) pb.style.borderRadius = layout.panel.radius; // mouse silhouette
    }

    layout.items.forEach((it, i) => {
      const groups = it.codes.map((c) => GKKeys.expand(c));
      defs.push({ groups, combo: it.combo && groups.length > 1, isDown: false });
      for (const n of new Set(groups.flat())) {
        if (!codeMap.has(n)) codeMap.set(n, []);
        codeMap.get(n).push(i);
      }

      if (it.kind === 'chev-up' || it.kind === 'chev-down') {
        const c = el('div', 'chev ' + it.kind, stage);
        place(c, it);
        c.style.setProperty('--cw', it.w + 'px');
        c.style.setProperty('--ch', it.h + 'px');
        el('i', 'off', c);
        const on = el('i', 'on', c);
        els.push({ inner: null, on, glow: null, cnt: null, count: 0 });
        return;
      }

      const k = el('div', 'k', stage);
      place(k, it);
      if (it.radius) k.style.setProperty('--r', it.radius);
      const inner = el('div', 'k-in', k);
      const base = el('div', 'k-base', inner);
      const glow = el('div', 'k-glow', inner);
      const on = el('div', 'k-on', inner);
      if (it.kind === 'scroll') {
        el('div', 'scroll-wheel', base);
        el('div', 'scroll-wheel', on);
      } else if (it.label) {
        el('span', 'lbl', base).textContent = it.label;
        el('span', 'lbl', on).textContent = it.label;
      }
      let cnt = null;
      if (it.counter) {
        cnt = el('span', 'cnt', inner);
        cnt.textContent = '0';
      }
      els.push({ inner, on, glow, cnt, count: 0 });
    });

    if (layout.panel && layout.panel.move) {
      buildMovement(panelEl, layout.panel, profile.layout.mouse.movement || {}, theme);
    }

    const n = els.length;
    engine.setKeyCount(n);
    engine.setAnimation(profile.animation);
    const movement = profile.layout.mouse && profile.layout.mouse.show !== false ? profile.layout.mouse.movement : null;
    engine.setMouse(movement && movement.show !== false && layout.panel && layout.panel.move ? Object.assign({ enabled: true }, movement) : null);
    lastP = new Float32Array(n).fill(-1);
    lastS = new Float32Array(n).fill(-1);
    lastG = new Float32Array(n).fill(-1);
    lastDot = lastArrow = '';
    applyHeld();
    document.body.classList.toggle('edit', Boolean(msg.edit) && role === 'window');
    measure();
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
      build(msg);
      wake();
    } else if (msg.t === 'state') {
      held.clear();
      for (const name of msg.down || []) held.add(name);
      applyHeld();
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
      if (e.inner) {
        const s = out.scale[i];
        if (s !== lastS[i] && (Math.abs(s - lastS[i]) > 0.0002 || s === 1)) {
          e.inner.style.transform = s === 1 ? 'none' : 'scale(' + s.toFixed(4) + ')';
          lastS[i] = s;
        }
        const g = out.glow[i];
        if (g !== lastG[i] && (Math.abs(g - lastG[i]) > 0.003 || g === 0)) {
          e.glow.style.opacity = g === 0 ? '0' : g.toFixed(3);
          e.glow.style.transform = g === 0 ? 'none' : 'scale(' + (1.09 - 0.09 * Math.min(1, g / 0.6)).toFixed(4) + ')';
          lastG[i] = g;
        }
      }
    }
    if (!mv) return;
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
    socket = new WebSocket(`ws://${location.host}/?role=${encodeURIComponent(role)}`);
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
      if (role !== 'overlay') {
        statusEl.textContent = 'GlassKeys is not running';
        statusEl.hidden = false;
      }
      setTimeout(connect, retry);
      retry = Math.min(retry * 2, 5000);
    };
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
