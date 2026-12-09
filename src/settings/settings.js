// Settings window: edits a working copy of the config and saves it (debounced);
// the main process normalizes it, writes config.json and updates every overlay.
(function () {
  'use strict';
  const gk = window.gk;
  const $ = (s, r = document) => r.querySelector(s);
  const main = $('#main');
  if (/acrylic=1/.test(location.search)) document.documentElement.classList.add('acrylic');
  const clone = (o) => JSON.parse(JSON.stringify(o));

  let S = null; // last state from the main process
  let cfg = null; // working copy of the config
  let tab = 'setup';
  let saveTimer = null;
  let dragging = false;
  let sel = null; // { kind: 'key', i } | { kind: 'mouse' } | { kind: 'multi' } (keys in picked)
  let picked = new Set();
  // Selected key indices, whatever the kind of selection.
  const pickedKeys = () => (sel && sel.kind === 'key' ? [sel.i] : sel && sel.kind === 'multi' ? [...picked] : []);
  function pick(indices) {
    picked = new Set(indices);
    sel = !picked.size ? null : picked.size === 1 ? { kind: 'key', i: [...picked][0] } : { kind: 'multi' };
  }

  const prof = () => cfg.profiles[cfg.activeProfile];

  function h(tag, attrs, ...kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === undefined || v === null || v === false) continue;
      if (k === 'class') e.className = v;
      else if (k === 'text') e.textContent = v;
      else if (k.startsWith('on')) e[k] = v;
      else if (k in e && k !== 'list') e[k] = v;
      else e.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid !== null && kid !== undefined && kid !== false) e.append(kid);
    return e;
  }

  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg;
    t.hidden = false;
    clearTimeout(toast.timer);
    toast.timer = setTimeout(() => (t.hidden = true), 2600);
  }

  $('#dlgCancel').onclick = () => $('#dlg').close('cancel');

  function ask(label, value) {
    const dlg = $('#dlg');
    $('#dlgLabel').textContent = label;
    const input = $('#dlgInput');
    input.value = value || '';
    dlg.returnValue = ''; // Escape must not reuse the last "ok"
    dlg.showModal();
    input.select();
    return new Promise((resolve) => {
      dlg.onclose = () => resolve(dlg.returnValue === 'ok' && input.value.trim() ? input.value.trim() : null);
    });
  }

  // Layout undo: snapshots taken before an edit; quick successive edits (typing) share one.
  let undo = [];
  let redo = [];
  let lastSnap = 0;
  function snapshot(force) {
    const now = Date.now();
    if (!force && now - lastSnap < 700) return;
    lastSnap = now;
    const s = JSON.stringify(prof().layout);
    if (undo[undo.length - 1] !== s) undo.push(s);
    if (undo.length > 100) undo.shift();
    redo = [];
    refreshUndo();
  }
  function refreshUndo() {
    const u = $('#undoBtn');
    const r = $('#redoBtn');
    if (u) u.disabled = !undo.length;
    if (r) r.disabled = !redo.length;
  }
  function undoRedo(from, to) {
    if (!from.length) return;
    const cur = prof().layout;
    to.push(JSON.stringify(cur));
    const next = JSON.parse(from.pop());
    // Undo restores keys and the panel's place; movement/button settings (Mouse tab) stay.
    const mouse = Object.assign({}, cur.mouse, { show: next.mouse.show, x: next.mouse.x, y: next.mouse.y, w: next.mouse.w, h: next.mouse.h });
    sel = null;
    edit(() => (prof().layout = { keys: next.keys, mouse }), { now: true, rerender: true, noUndo: true });
  }

  function edit(fn, opts = {}) {
    if (tab === 'layout' && !opts.noUndo) snapshot(false);
    fn();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, opts.now ? 0 : 160);
    if (opts.rerender) render();
  }

  let inflight = 0;
  let lastJson = ''; // the config as the main process last reported it

  // Copy src into dst in place: rendered controls hold references into cfg, so
  // swapping cfg for a fresh copy would make their later edits do nothing.
  function sync(dst, src) {
    for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k];
    for (const [k, v] of Object.entries(src)) {
      const d = dst[k];
      if (v && typeof v === 'object' && d && typeof d === 'object' && Array.isArray(v) === Array.isArray(d)) sync(d, v);
      else dst[k] = v && typeof v === 'object' ? clone(v) : v;
    }
    if (Array.isArray(dst)) dst.length = src.length;
  }

  async function flush() {
    saveTimer = null;
    const before = S && S.urls.local;
    inflight++;
    try {
      S = await gk.save(cfg);
    } catch (err) {
      toast('Could not save: ' + err.message);
      return;
    } finally {
      inflight--;
    }
    lastJson = JSON.stringify(S.config);
    if (!saveTimer && !inflight && !dragging) sync(cfg, S.config); // normalized values, same objects
    renderHeader();
    updatePreview();
    if (before !== S.urls.local) render();
  }

  function onExternalState(st) {
    S = st;
    renderHeader();
    updatePreview();
    if (saveTimer || inflight || dragging) return; // our own edit is on its way and wins
    const json = JSON.stringify(st.config);
    const changed = json !== lastJson;
    const profileSwitched = st.config.activeProfile !== cfg.activeProfile;
    if (profileSwitched) undo = redo = [];
    lastJson = json;
    sync(cfg, st.config);
    const typing = document.activeElement && main.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
    if (profileSwitched || ((changed || tab === 'setup' || tab === 'advanced') && !typing)) render();
  }

  function renderHeader() {
    const sel = $('#profileSelect');
    sel.textContent = '';
    for (const name of Object.keys(cfg.profiles)) sel.append(h('option', { value: name, text: name }));
    sel.value = cfg.activeProfile;
    const st = S.status;
    const pill = $('#statusPill');
    let text;
    let color;
    if (!st.listening) {
      text = st.error || 'Server not running';
      color = 'var(--danger)';
    } else if (S.hidden) {
      text = 'Overlay hidden (hotkey)';
      color = 'var(--warn)';
    } else if (st.sources > 0) {
      text = `OBS: ${st.sources} source${st.sources > 1 ? 's' : ''} connected`;
      color = 'var(--ok)';
    } else {
      text = 'Ready · no OBS source connected';
      color = 'var(--muted)';
    }
    if (st.game) text += ` · game profile: ${st.game}`;
    if (st.configError) {
      text = st.configError;
      color = 'var(--danger)';
    }
    pill.textContent = text;
    pill.style.setProperty('--dot', color);
    $('#foot').textContent = `v${S.version}`;
  }

  $('#profileSelect').onchange = async (e) => {
    await gk.activateProfile(e.target.value);
    sel = null;
    onExternalState(await gk.getState());
  };

  $('#profileMenuBtn').onclick = (e) => {
    e.stopPropagation();
    $('#profileMenu').hidden = !$('#profileMenu').hidden;
  };
  document.addEventListener('click', () => ($('#profileMenu').hidden = true));
  $('#profileMenu').onclick = async (e) => {
    const act = e.target.dataset.act;
    if (!act) return;
    const active = cfg.activeProfile;
    if (act === 'new') {
      const name = await ask('New profile name', 'New profile');
      if (name) await gk.createProfile(name);
    } else if (act === 'duplicate') {
      await gk.createProfile(active + ' copy', active);
    } else if (act === 'rename') {
      const name = await ask('Rename profile', active);
      if (name) await gk.renameProfile(active, name);
    } else if (act === 'import') {
      try {
        const r = await gk.importProfile();
        if (r) toast(`Imported "${r.name}"` + (r.warnings.length ? ` (${r.warnings.length} setting(s) fixed)` : ''));
      } catch (err) {
        toast('That file is not a GlassKeys profile');
      }
    } else if (act === 'export') {
      if (await gk.exportProfile(active)) toast('Profile exported');
    } else if (act === 'delete') {
      if (Object.keys(cfg.profiles).length <= 1) return toast('The last profile cannot be deleted');
      if (confirm(`Delete profile "${active}"?`)) await gk.deleteProfile(active);
    }
    sel = null;
    onExternalState(await gk.getState());
    render();
  };

  function go(t) {
    tab = t;
    for (const x of document.querySelectorAll('.side > button')) x.classList.toggle('active', x.dataset.tab === t);
    render();
    main.scrollTop = 0;
  }
  for (const b of document.querySelectorAll('.side > button')) b.onclick = () => go(b.dataset.tab);

  function row(label, ...ctrl) {
    return h('div', { class: 'row' }, h('label', { text: label }), ...ctrl);
  }

  function slider(label, get, set, min, max, step) {
    const val = h('input', { type: 'number', class: 'val', min, max, step, value: round(get(), step) });
    const r = rangeFill(h('input', { type: 'range', min, max, step, value: get() }));
    r.oninput = () => {
      val.value = round(+r.value, step);
      edit(() => set(+r.value));
    };
    val.onchange = () => {
      const v = Math.min(max, Math.max(min, +val.value));
      r.value = v;
      rangeFill(r);
      val.value = round(v, step);
      edit(() => set(v));
    };
    return row(label, r, val);
  }

  // Track fill up to the thumb (CSS --p); a document listener keeps it current while dragging.
  function rangeFill(r) {
    r.style.setProperty('--p', ((r.value - r.min) / (r.max - r.min)) * 100 + '%');
    return r;
  }
  document.addEventListener('input', (e) => e.target.type === 'range' && rangeFill(e.target));

  function round(v, step) {
    const d = String(step).includes('.') ? String(step).split('.')[1].length : 0;
    return Number(v).toFixed(d);
  }

  function toggle(label, get, set, opts = {}) {
    const i = h('input', { type: 'checkbox' });
    i.checked = Boolean(get());
    i.onchange = () => edit(() => set(i.checked), { now: true, rerender: opts.rerender });
    return row(label, h('div', { class: 'switch' }, i, h('span')));
  }

  function seg(options, value, onPick) {
    return h('div', { class: 'seg' }, options.map(([v, text]) => h('button', { class: v === value ? 'on' : '', text, onclick: () => onPick(v) })));
  }

  function select(label, options, get, set, opts = {}) {
    const s = h('select', { class: 'grow' }, options.map(([v, t]) => h('option', { value: v, text: t })));
    s.value = get();
    s.onchange = () => edit(() => set(s.value), { now: true, rerender: opts.rerender });
    return row(label, s);
  }

  // Swatch + value; clicking opens the colour picker. Works for gradients too (the swatch shows them).
  function colorRow(label, get, set) {
    const fill = h('i');
    const val = h('span', { class: 'cval' });
    const show = (v) => {
      fill.style.background = v;
      const c = GKPicker.parse(v);
      val.textContent = !c ? v : /gradient/.test(v) ? 'Gradient' : GKPicker.hex(c).toUpperCase() + (c.a < 1 ? `  ${Math.round(c.a * 100)}%` : '');
    };
    show(get());
    const sw = h('button', { class: 'csw checker', title: label, onclick: () => GKPicker.open(sw, get(), (v) => {
      show(v);
      edit(() => set(v));
    }) }, fill);
    return h('div', { class: 'crow' }, sw, h('span', { class: 'clabel', text: label }), val);
  }

  // One pick recolours the pressed state, glow, scroll arrows and movement indicator.
  const ACCENTS = ['#ffffff', '#22e6ff', '#3a7bfd', '#7b5cff', '#c77dff', '#ff7ac8', '#ff5f6d', '#ff9f43', '#ffd166', '#3ee089'];
  function accentColors(css) {
    const c = GKPicker.parse(css);
    const mix = (k) => GKPicker.hex({ r: c.r + (255 - c.r) * k, g: c.g + (255 - c.g) * k, b: c.b + (255 - c.b) * k });
    const rgba = (al) => `rgba(${c.r}, ${c.g}, ${c.b}, ${al})`;
    const lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
    return {
      pressed: `linear-gradient(160deg, ${mix(0.45)} 0%, ${GKPicker.hex(c)} 100%)`,
      pressedBorder: mix(0.6),
      pressedText: lum > 0.6 ? '#0b0d12' : '#ffffff',
      glow: rgba(0.8),
      indicator: mix(0.3),
      indicatorGlow: rgba(0.85)
    };
  }

  function accentRow(p) {
    const current = (p.themeOverrides && p.themeOverrides.colors && p.themeOverrides.colors.pressed) || '';
    const apply = (css) => edit(() => {
      p.themeOverrides = p.themeOverrides || {};
      p.themeOverrides.colors = Object.assign({}, p.themeOverrides.colors, accentColors(css));
    }, { now: true, rerender: true });
    const dots = ACCENTS.map((c) => h('button', { class: 'dot' + (current === accentColors(c).pressed ? ' sel' : ''), title: c, style: `--c:${c}`, onclick: () => apply(c) }));
    const stops = current.match(/#[0-9a-f]{6}/gi); // the accent is the gradient's last stop
    const custom = h('button', { class: 'dot custom', title: 'Custom', onclick: () => GKPicker.open(custom, stops ? stops[stops.length - 1] : '#ffffff', (v) => {
      edit(() => {
        p.themeOverrides = p.themeOverrides || {};
        p.themeOverrides.colors = Object.assign({}, p.themeOverrides.colors, accentColors(v));
      });
    }) });
    return h('div', { class: 'row' }, h('label', { text: 'Accent' }), h('div', { class: 'dots' }, dots, custom));
  }

  function card(title, ...kids) {
    return h('div', { class: 'card' }, title ? h('h3', { text: title }) : null, ...kids);
  }

  // Live preview docked under every tab: the real overlay page, responding to
  // real input. Built once so switching tabs never reloads it.
  const PREVIEW_MAX_H = 170;
  const pv = { root: $('#preview'), frame: $('#previewFrame'), holder: $('#previewHolder'), note: $('#previewNote') };
  window.addEventListener('resize', () => updatePreview());

  function updatePreview() {
    if (!S || !cfg) return;
    const url = S.urls.local + '?role=preview';
    if (pv.frame.getAttribute('src') !== url) pv.frame.setAttribute('src', url);
    const size = GKLayout.outerSize(prof().layout, resolvedTheme());
    const k = Math.min(1, (pv.root.clientWidth - 24) / size.width, PREVIEW_MAX_H / size.height);
    pv.frame.style.width = size.width + 'px';
    pv.frame.style.height = size.height + 'px';
    pv.frame.style.transform = `scale(${k})`;
    pv.holder.style.height = Math.ceil(size.height * k) + 'px';
    pv.note.textContent = !S.status.listening ? 'Server not running' : S.hidden ? 'Hidden' : 'Preview';
  }

  function resolvedTheme() {
    const p = prof();
    const base = S.themes[p.theme] || S.themes[S.defaultTheme];
    const o = p.themeOverrides || {};
    return Object.assign({}, base, o, { colors: Object.assign({}, base.colors, o.colors || {}) });
  }

  function render() {
    main.textContent = '';
    if (!cfg) return;
    if (cfg.welcome) return renderWelcome();
    ({ setup: renderSetup, look: renderLook, layout: renderLayout, mouse: renderMouse, animation: renderAnimation, games: renderGames, advanced: renderAdvanced })[tab]();
  }

  const EU = 46;
  const EG = 6;
  const PADE = 16;
  const pos = (v) => PADE + v * (EU + EG);
  const span = (v) => v * EU + Math.max(0, v - 1) * EG;
  const SNAP = 0.25;
  const snapTo = (v) => Math.round(v / SNAP) * SNAP;

  function renderLayout() {
    const L = prof().layout;
    if (pickedKeys().some((i) => !L.keys[i])) pick([]);
    const chosen = new Set(pickedKeys());
    const editor = h('div', { class: 'editor', tabIndex: 0 });
    editor.style.backgroundSize = `${(EU + EG) * SNAP}px ${(EU + EG) * SNAP}px`;
    editor.style.backgroundPosition = `${PADE}px ${PADE}px`;
    let maxX = 8, maxY = 4;
    const els = [];
    L.keys.forEach((k, i) => {
      const e = h('div', { class: 'ek' + (k.combo ? ' combo' : '') + (chosen.has(i) ? ' sel' : ''), text: k.label || '?' }, h('div', { class: 'h' }));
      place(e, k);
      e.dataset.i = i;
      els.push(e);
      editor.append(e);
      maxX = Math.max(maxX, k.x + k.w + 1);
      maxY = Math.max(maxY, k.y + k.h + 1);
    });
    if (L.mouse.show) {
      const m = L.mouse;
      const e = h('div', { class: 'ek mouse' + (m.shape === 'panel' ? '' : ' shaped') + (sel && sel.kind === 'mouse' ? ' sel' : ''), text: 'MOUSE' }, h('div', { class: 'h' }));
      place(e, m);
      e.dataset.mouse = '1';
      editor.append(e);
      maxX = Math.max(maxX, m.x + m.w + 1);
      maxY = Math.max(maxY, m.y + m.h + 1);
    }
    editor.style.height = pos(maxY) + PADE + 'px';
    const inner = h('div', { style: `position:absolute;left:0;top:0;width:${pos(maxX)}px;height:1px` });
    editor.append(inner);
    editor.onpointerdown = (e) => startDrag(e, editor);
    editor.onkeydown = (e) => editorKeys(e);
    editor.ondblclick = () => {
      const lbl = $('#inspLabel');
      if (lbl) {
        lbl.focus();
        lbl.select();
      }
    };

    const templates = [['', 'Start from…'], ['default', 'Default (TAB QWER…)']].concat(S.templates.map((t, i) => [String(i), t.name]));
    const tpl = h('select', {}, templates.map(([v, t]) => h('option', { value: v, text: t })));
    tpl.onchange = () => {
      const v = tpl.value;
      tpl.value = '';
      if (!v || !confirm('Replace this layout? You can undo it.')) return;
      snapshot(true);
      edit(() => (prof().layout = clone(v === 'default' ? S.defaultLayout : S.templates[+v].layout)), { now: true, rerender: true, noUndo: true });
    };
    const toolbar = h('div', { class: 'toolbar' },
      h('button', { class: 'primary', text: '+ Key', onclick: addKey }),
      h('button', { text: '+ Combo', onclick: addCombo }),
      h('button', { text: 'Duplicate', disabled: !chosen.size, onclick: duplicateKey }),
      h('button', { text: 'Delete', disabled: !chosen.size, onclick: deleteKey }),
      h('span', { class: 'sp' }),
      h('button', { id: 'undoBtn', class: 'ghost', text: '↶ Undo', title: 'Ctrl+Z', disabled: !undo.length, onclick: () => undoRedo(undo, redo) }),
      h('button', { id: 'redoBtn', class: 'ghost', text: '↷ Redo', title: 'Ctrl+Y', disabled: !redo.length, onclick: () => undoRedo(redo, undo) }),
      tpl);

    main.append(h('div', { class: 'editor-wrap' },
      h('div', {}, toolbar, editor),
      inspector()));
  }

  function place(e, k) {
    e.style.left = pos(k.x) + 'px';
    e.style.top = pos(k.y) + 'px';
    e.style.width = span(k.w) + 'px';
    e.style.height = span(k.h) + 'px';
  }

  function targetOf(el) {
    const L = prof().layout;
    if (el.dataset.mouse) return { kind: 'mouse', obj: L.mouse };
    return { kind: 'key', i: +el.dataset.i, obj: L.keys[+el.dataset.i] };
  }

  function startDrag(e, editor) {
    const el = e.target.closest('.ek');
    if (!el) return marquee(e, editor);
    const t = targetOf(el);
    const resizing = e.target.classList.contains('h');
    const L = prof().layout;
    if (t.kind === 'key' && (e.shiftKey || e.ctrlKey || e.metaKey)) {
      const next = new Set(pickedKeys());
      next.has(t.i) ? next.delete(t.i) : next.add(t.i);
      pick(next);
      return render();
    }
    // Dragging one of several selected keys moves them all.
    const group = t.kind === 'key' && !resizing && picked.has(t.i) && sel && sel.kind === 'multi' ? [...picked] : null;
    if (!group) {
      if (t.kind === 'mouse') { picked = new Set(); sel = { kind: 'mouse' }; } else pick([t.i]);
    }
    const movers = group ? group.map((i) => ({ obj: L.keys[i], el: editor.querySelector(`.ek[data-i="${i}"]`), ox: L.keys[i].x, oy: L.keys[i].y })) : null;
    const start = { x: e.clientX, y: e.clientY, ox: t.obj.x, oy: t.obj.y, ow: t.obj.w, oh: t.obj.h };
    let moved = false;
    if (!group) for (const x of editor.querySelectorAll('.ek')) x.classList.toggle('sel', x === el);
    el.setPointerCapture(e.pointerId);
    dragging = true;
    el.onpointermove = (ev) => {
      const du = (ev.clientX - start.x) / (EU + EG);
      const dv = (ev.clientY - start.y) / (EU + EG);
      if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 3) return;
      if (!moved) snapshot(true); // the layout as it was before this drag
      moved = true;
      if (movers) {
        // the group keeps its shape: clamp the shift so no key goes past 0
        const dx = Math.max(snapTo(du), -Math.min(...movers.map((m) => m.ox)));
        const dy = Math.max(snapTo(dv), -Math.min(...movers.map((m) => m.oy)));
        for (const m of movers) {
          m.obj.x = m.ox + dx;
          m.obj.y = m.oy + dy;
          place(m.el, m.obj);
        }
        return;
      }
      if (resizing) {
        t.obj.w = Math.max(t.kind === 'mouse' ? 1 : 0.5, snapTo(start.ow + du));
        t.obj.h = Math.max(t.kind === 'mouse' ? 1 : 0.5, snapTo(start.oh + dv));
      } else {
        t.obj.x = Math.max(0, snapTo(start.ox + du));
        t.obj.y = Math.max(0, snapTo(start.oy + dv));
      }
      place(el, t.obj);
      guides(editor, t.obj);
    };
    el.onpointerup = () => {
      el.onpointermove = el.onpointerup = null;
      dragging = false;
      if (moved) edit(() => {}, { now: true, noUndo: true });
      render();
      const ed = $('.editor');
      if (ed) ed.focus({ preventScroll: true });
    };
  }

  // Guide lines where the dragged item's edges or centre line up with another item.
  function guides(editor, obj) {
    for (const g of editor.querySelectorAll('.guide')) g.remove();
    const L = prof().layout;
    const others = L.keys.filter((k) => k !== obj).concat(L.mouse.show && L.mouse !== obj ? [L.mouse] : []);
    const near = (a, b) => Math.abs(a - b) < 1e-6;
    const xs = new Set(), ys = new Set();
    const ex = [obj.x, obj.x + obj.w / 2, obj.x + obj.w], ey = [obj.y, obj.y + obj.h / 2, obj.y + obj.h];
    for (const o of others) {
      for (const v of [o.x, o.x + o.w / 2, o.x + o.w]) if (ex.some((e) => near(e, v))) xs.add(v);
      for (const v of [o.y, o.y + o.h / 2, o.y + o.h]) if (ey.some((e) => near(e, v))) ys.add(v);
    }
    // drawn in the middle of the gap, so it reads for left and right edges alike
    const at = (v) => PADE + v * (EU + EG) - EG / 2;
    for (const x of xs) editor.append(h('div', { class: 'guide v', style: `left:${at(x)}px` }));
    for (const y of ys) editor.append(h('div', { class: 'guide h', style: `top:${at(y)}px` }));
  }

  // Drag on empty space: select every key the box touches.
  function marquee(e, editor) {
    const box = editor.getBoundingClientRect();
    const x0 = e.clientX - box.left + editor.scrollLeft, y0 = e.clientY - box.top + editor.scrollTop;
    const m = h('div', { class: 'marquee' });
    let moved = false;
    editor.setPointerCapture(e.pointerId);
    const rectOf = (ev) => {
      const x1 = ev.clientX - box.left + editor.scrollLeft, y1 = ev.clientY - box.top + editor.scrollTop;
      return { l: Math.min(x0, x1), t: Math.min(y0, y1), r: Math.max(x0, x1), b: Math.max(y0, y1) };
    };
    editor.onpointermove = (ev) => {
      const r = rectOf(ev);
      if (!moved && r.r - r.l + r.b - r.t < 4) return;
      if (!moved) editor.append(m);
      moved = true;
      Object.assign(m.style, { left: r.l + 'px', top: r.t + 'px', width: r.r - r.l + 'px', height: r.b - r.t + 'px' });
      for (const k of editor.querySelectorAll('.ek[data-i]')) {
        const kl = k.offsetLeft, kt = k.offsetTop;
        k.classList.toggle('sel', kl < r.r && kl + k.offsetWidth > r.l && kt < r.b && kt + k.offsetHeight > r.t);
      }
    };
    editor.onpointerup = () => {
      editor.onpointermove = editor.onpointerup = null;
      if (moved) pick([...editor.querySelectorAll('.ek[data-i].sel')].map((k) => +k.dataset.i));
      else if (!sel) return;
      else pick([]);
      render();
      const ed = $('.editor');
      if (ed) ed.focus({ preventScroll: true });
    };
  }

  function editorKeys(e) {
    if (/INPUT|SELECT/.test(document.activeElement.tagName)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    if (ctrl && (e.key === 'z' || e.key === 'Z' || e.key === 'y')) {
      e.preventDefault();
      if (e.key === 'y' || e.shiftKey) undoRedo(redo, undo);
      else undoRedo(undo, redo);
      $('.editor').focus({ preventScroll: true }); // the redraw replaced the focused editor
      return;
    }
    const L = prof().layout;
    if (ctrl && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      pick(L.keys.map((k, i) => i));
      render();
      $('.editor').focus({ preventScroll: true });
      return;
    }
    if (e.key === 'Escape' && sel) {
      pick([]);
      render();
      $('.editor').focus({ preventScroll: true });
      return;
    }
    if (!sel) return;
    const objs = sel.kind === 'mouse' ? [L.mouse] : pickedKeys().map((i) => L.keys[i]);
    const step = e.shiftKey ? 1 : SNAP;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge) {
      e.preventDefault();
      // a group moves together and stops at the edge as one
      const dx = Math.max(nudge[0], -Math.min(...objs.map((o) => o.x)));
      const dy = Math.max(nudge[1], -Math.min(...objs.map((o) => o.y)));
      edit(() => {
        for (const o of objs) {
          o.x += dx;
          o.y += dy;
        }
      }, { rerender: true });
      $('.editor').focus({ preventScroll: true });
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel.kind !== 'mouse') {
      deleteKey();
    } else if (e.key === 'd' && (e.ctrlKey || e.metaKey) && sel.kind !== 'mouse') {
      e.preventDefault();
      duplicateKey();
    }
  }

  function nextRow() {
    return prof().layout.keys.reduce((m, k) => Math.max(m, k.y + k.h), 0);
  }

  async function capture(message) {
    toast(message);
    const name = await gk.captureKey();
    $('#toast').hidden = true;
    if (!name) toast('No key pressed');
    return name;
  }

  async function addKey() {
    const name = await capture('Press the key (or mouse button) to add…');
    if (!name) return;
    edit(() => {
      const keys = prof().layout.keys;
      keys.push({ label: GKKeys.defaultLabel(name), codes: [name], x: 0, y: nextRow(), w: 1, h: 1, combo: false });
      pick([keys.length - 1]);
    }, { now: true, rerender: true });
  }

  async function addCombo() {
    const a = await capture('Combo: press the first key…');
    if (!a) return;
    await new Promise((r) => setTimeout(r, 250));
    const b = await capture('Combo: now press the second key…');
    if (!b) return;
    edit(() => {
      const keys = prof().layout.keys;
      keys.push({ label: `${GKKeys.defaultLabel(a)}+${GKKeys.defaultLabel(b)}`, codes: [a, b], x: 0, y: nextRow(), w: 2, h: 1, combo: true });
      pick([keys.length - 1]);
    }, { now: true, rerender: true });
  }

  // Copies land to the right of the selection, still selected.
  function duplicateKey() {
    const keys = prof().layout.keys;
    const src = pickedKeys().map((i) => keys[i]);
    const shift = Math.max(...src.map((k) => k.x + k.w)) - Math.min(...src.map((k) => k.x));
    edit(() => {
      const start = keys.length;
      for (const k of src) keys.push(Object.assign(clone(k), { x: k.x + shift }));
      pick(src.map((k, n) => start + n));
    }, { now: true, rerender: true });
  }

  function deleteKey() {
    const gone = pickedKeys().sort((a, b) => b - a);
    edit(() => {
      for (const i of gone) prof().layout.keys.splice(i, 1);
      pick([]);
    }, { now: true, rerender: true });
  }

  function inspector() {
    const L = prof().layout;
    if (!sel) {
      return card('Layout',
        toggle('Mouse', () => L.mouse.show, (v) => (L.mouse.show = v), { rerender: true }));
    }
    if (sel.kind === 'multi') {
      const keys = pickedKeys().map((i) => L.keys[i]);
      const act = (fn) => edit(fn, { now: true, rerender: true });
      const btn = (text, fn, disabled) => h('button', { text, disabled, onclick: () => act(fn) });
      return card(`${keys.length} keys`,
        h('div', { class: 'sub', text: 'Align' }),
        h('div', { class: 'btns' },
          ['left', 'center', 'right', 'top', 'middle', 'bottom'].map((how) => btn(how[0].toUpperCase() + how.slice(1), () => GKLayout.align(keys, how)))),
        h('div', { class: 'sub', text: 'Spread' }),
        h('div', { class: 'btns' },
          btn('Across', () => GKLayout.distribute(keys, 'x'), keys.length < 3),
          btn('Down', () => GKLayout.distribute(keys, 'y'), keys.length < 3),
          btn('Same size', () => keys.forEach((k) => Object.assign(k, { w: keys[0].w, h: keys[0].h })))),
        h('div', { class: 'row end' }, h('button', { class: 'danger', text: 'Delete keys', onclick: deleteKey })));
    }
    if (sel.kind === 'mouse') {
      return card('Mouse',
        sizeInputs(L.mouse),
        h('button', { text: 'Hide mouse', onclick: () => edit(() => { L.mouse.show = false; sel = null; }, { now: true, rerender: true }) }));
    }
    const k = L.keys[sel.i];
    const label = h('input', { id: 'inspLabel', value: k.label });
    label.oninput = () => edit(() => {
      k.label = label.value;
      const el = document.querySelector(`.ek[data-i="${sel.i}"]`);
      if (el) el.firstChild.textContent = label.value || '?';
    });
    const chips = h('div', { class: 'chips' }, k.codes.map((c, ci) => h('span', { class: 'chip' }, c,
      h('button', { text: '×', title: 'Remove', disabled: k.codes.length <= 1, onclick: () => edit(() => k.codes.splice(ci, 1), { now: true, rerender: true }) }))));
    const codeInput = h('input', { placeholder: 'key name', list: 'keyNames', class: 'grow' });
    codeInput.setAttribute('list', 'keyNames');
    const addCode = (name) => {
      name = String(name || '').trim().toLowerCase();
      if (!name || k.codes.includes(name)) return;
      edit(() => {
        const wasDefault = !k.label || k.label === GKKeys.defaultLabel(k.codes[0]);
        k.codes.push(name);
        if (wasDefault && k.codes.length === 1) k.label = GKKeys.defaultLabel(name);
      }, { now: true, rerender: true });
    };
    codeInput.onkeydown = (e) => e.key === 'Enter' && addCode(codeInput.value);
    return card('Key',
      row('Label', label),
      h('div', { class: 'row' }, h('label', { text: 'Key codes' }), chips),
      h('div', { class: 'row' },
        h('button', { text: 'Press a key…', onclick: async () => {
          const name = await capture('Press the key (or mouse button)…');
          if (name) addCode(name);
        } }),
        codeInput,
        h('button', { text: 'Add', onclick: () => addCode(codeInput.value) })),
      toggle('Combo', () => k.combo, (v) => (k.combo = v), { rerender: true }),
      sizeInputs(k),
      h('div', { class: 'row end' }, h('button', { class: 'danger', text: 'Delete key', onclick: deleteKey })));
  }

  function sizeInputs(obj) {
    const f = (key, min) => {
      const i = h('input', { type: 'number', step: SNAP, min, value: obj[key] });
      i.onchange = () => edit(() => (obj[key] = Math.max(min, +i.value || min)), { now: true, rerender: true });
      return h('label', {}, key.toUpperCase(), i);
    };
    return h('div', { class: 'grid4' }, f('x', 0), f('y', 0), f('w', 0.25), f('h', 0.25));
  }

  // Theme tile: three mini keys (one pressed) in the theme's own key style, font and board.
  function themeTile(id, th, selected, onPick) {
    const c = th.colors;
    const r = th.cap === 'pill' ? '999px' : Math.round(((th.radius ?? 10) * 34) / (th.keySize || 56)) + 'px';
    const skirt = th.cap === 'keycap';
    const key = (label, pressed) => h('span', {
      class: 'mk',
      text: label,
      style: `border-radius:${r};font-family:${th.font};font-weight:${th.fontWeight || 700};` + (pressed
        ? `background:${c.pressed};color:${c.pressedText};border-color:${c.pressedBorder};` + (skirt ? `box-shadow:0 1px 0 ${c.pressedBorder}` : th.effect === 'glow' ? `box-shadow:0 0 14px ${c.glow}` : '')
        : `background:${c.idle};color:${c.idleText};border-color:${c.idleBorder};text-shadow:${th.textShadow || 'none'}` + (skirt ? `;box-shadow:0 3px 0 ${c.idleBorder}` : ''))
    });
    const plate = th.plate && th.plate !== 'none' ? th.plate : '';
    const board = h('span', { class: 'board' + (plate ? ' ' + plate : '') }, key('W', false), key('A', true), key('D', false));
    if (plate) board.style.cssText = `--pl:${c.plate || 'rgba(20,24,32,0.5)'};--plb:${c.plateBorder || c.idleBorder}`;
    return h('button', { class: 'tile' + (selected ? ' sel' : ''), onclick: onPick, title: th.name || id },
      h('div', { class: 'mini scene' }, board),
      h('span', { class: 'tname', text: th.name || id }));
  }

  function themeGallery(compact) {
    const p = prof();
    const current = S.themes[p.theme] ? p.theme : S.defaultTheme;
    const entries = Object.entries(S.themes).sort(([a], [b]) => (b === S.defaultTheme) - (a === S.defaultTheme));
    return h('div', { class: 'gallery' + (compact ? ' compact' : '') }, entries.map(([id, th]) => themeTile(id, th, id === current, () => edit(() => {
      p.theme = id;
      // keep the see-through level the user chose; drop the rest of the old theme's tweaks
      p.themeOverrides = p.themeOverrides && p.themeOverrides.fill !== undefined ? { fill: p.themeOverrides.fill } : {};
    }, { now: true, rerender: true }))));
  }

  function seeThrough() {
    const p = prof();
    const t = resolvedTheme();
    return slider('See-through %', () => Math.round((1 - (t.fill ?? 1)) * 100), (v) => {
      p.themeOverrides = Object.assign({}, p.themeOverrides, { fill: (100 - v) / 100 });
    }, 0, 100, 5);
  }

  const FONTS = [
    ['Inter', "Inter, 'Segoe UI Variable Display', 'Segoe UI', system-ui, sans-serif"],
    ['Space Grotesk', "'Space Grotesk', Inter, 'Segoe UI', system-ui, sans-serif"],
    ['Rajdhani', "Rajdhani, 'Segoe UI', system-ui, sans-serif"],
    ['Orbitron', "Orbitron, 'Space Grotesk', 'Segoe UI', sans-serif"],
    ['Fredoka', "Fredoka, Inter, 'Segoe UI', system-ui, sans-serif"],
    ['JetBrains Mono', "'JetBrains Mono', Consolas, 'Cascadia Mono', monospace"],
    ['System', "'Segoe UI', system-ui, sans-serif"],
  ];
  // A font set by hand in the JSON stays selectable.
  function fontOptions(current) {
    const list = FONTS.map(([name, css]) => [css, name]);
    if (current && !list.some(([css]) => css === current)) list.push([current, current.split(',')[0].replace(/'/g, '')]);
    return list;
  }

  async function saveAsTheme() {
    const name = await ask('Theme name', (resolvedTheme().name || 'My theme') + ' copy');
    if (!name) return;
    try {
      const id = await gk.saveTheme(name, resolvedTheme());
      onExternalState(await gk.getState());
      edit(() => {
        prof().theme = id;
        prof().themeOverrides = {};
      }, { now: true, rerender: true });
      toast(`Saved "${name}"`);
    } catch (err) {
      toast('Could not save the theme');
    }
  }

  function renderLook() {
    const p = prof();
    const t = resolvedTheme();
    const o = () => (p.themeOverrides = p.themeOverrides || {});
    const setO = (k) => (v) => (o()[k] = v);
    const setC = (k) => (v) => {
      o().colors = Object.assign({}, o().colors, { [k]: v });
    };
    main.append(h('div', { class: 'stack' },
      card('Theme', themeGallery(), seeThrough(),
        h('div', { class: 'row end' }, h('button', { class: 'ghost', text: 'Save as theme…', onclick: saveAsTheme }))),
      card('Colours',
        accentRow(p),
        h('div', { class: 'cgrid' },
          colorRow('Key', () => t.colors.idle, setC('idle')),
          colorRow('Pressed', () => t.colors.pressed, setC('pressed')),
          colorRow('Key border', () => t.colors.idleBorder, setC('idleBorder')),
          colorRow('Pressed border', () => t.colors.pressedBorder, setC('pressedBorder')),
          colorRow('Text', () => t.colors.idleText, setC('idleText')),
          colorRow('Pressed text', () => t.colors.pressedText, setC('pressedText')),
          colorRow('Mouse body', () => t.colors.panel, setC('panel')),
          colorRow('Glow', () => t.colors.glow, setC('glow')),
          colorRow('Movement ring', () => t.colors.ring, setC('ring')),
          colorRow('Indicator', () => t.colors.indicator, setC('indicator'))),
        h('div', { class: 'row end' },
          h('button', { class: 'ghost', text: 'Reset colours', onclick: () => edit(() => delete o().colors, { now: true, rerender: true }) }),
          h('button', { class: 'ghost', text: 'Reset all', onclick: () => edit(() => (p.themeOverrides = {}), { now: true, rerender: true }) }))),
      card('Style',
        h('div', { class: 'row' }, h('label', { text: 'Keys' }), seg([['glass', 'Glass'], ['pill', 'Pill'], ['keycap', '3D']], t.cap || 'glass', (v) => edit(() => setO('cap')(v), { now: true, rerender: true }))),
        h('div', { class: 'row' }, h('label', { text: 'Board' }), seg([['none', 'None'], ['glass', 'Glass'], ['frame', 'Frame'], ['solid', 'Solid']], t.plate || 'none', (v) => edit(() => setO('plate')(v), { now: true, rerender: true }))),
        select('Press effect', [['glow', 'Glow'], ['sink', 'Sink'], ['ripple', 'Ripple'], ['fill', 'Fill'], ['flash', 'Flash']], () => t.effect || 'glow', setO('effect')),
        toggle('Icons', () => t.icons !== false, setO('icons')),
        toggle('Combo caption', () => p.layout.caption, (v) => (p.layout.caption = v))),
      h('div', { class: 'cards' },
        card('Size',
          slider('Key size', () => t.keySize, setO('keySize'), 24, 120, 1),
          slider('Gap', () => t.gap, setO('gap'), 0, 24, 1),
          slider('Roundness', () => t.radius, setO('radius'), 0, 40, 1),
          slider('Border', () => t.borderWidth, setO('borderWidth'), 0, 4, 0.25),
          slider('Opacity', () => t.opacity, setO('opacity'), 0.05, 1, 0.01)),
        card('Text',
          select('Font', fontOptions(t.font), () => t.font, setO('font')),
          slider('Label size', () => t.fontSize, setO('fontSize'), 0.1, 0.5, 0.01),
          slider('Weight', () => t.fontWeight, setO('fontWeight'), 100, 900, 50),
          toggle('Label shadow', () => t.textShadow !== 'none' && Boolean(t.textShadow), (v) => setO('textShadow')(v ? '0 1px 3px rgba(0, 0, 0, 0.55)' : 'none')),
          toggle('Background blur', () => t.blur, setO('blur'), { rerender: true }),
          t.blur ? slider('Blur amount', () => t.blurPx, setO('blurPx'), 0, 30, 1) : null))));
  }

  function renderMouse() {
    const m = prof().layout.mouse;
    const mv = m.movement;
    const b = m.buttons;
    const left = h('div', { class: 'cards' },
      card('Mouse',
        toggle('Show mouse', () => m.show, (v) => (m.show = v), { rerender: true }),
        h('div', { class: 'row' }, h('label', { text: 'Shape' }), seg([['mouse', 'Mouse'], ['ergo', 'Ergo'], ['panel', 'Panel']], m.shape, (v) => edit(() => (m.shape = v), { now: true, rerender: true }))),
        h('div', { class: 'row' }, h('label', { text: 'Place' }), seg([['left', 'Left'], ['right', 'Right'], ['below', 'Below']], null, (v) => edit(() => GKLayout.placeMouse(prof().layout, v), { now: true, rerender: true }))),
        toggle('M1 (left)', () => b.m1, (v) => (b.m1 = v)),
        toggle('M2 (right)', () => b.m2, (v) => (b.m2 = v)),
        toggle('Scroll / middle', () => b.scroll, (v) => (b.scroll = v)),
        toggle('Side buttons', () => b.side, (v) => (b.side = v)),
        toggle('Scroll flash', () => m.wheel, (v) => (m.wheel = v)),
        toggle('Click counters', () => m.counters, (v) => (m.counters = v))),
      card('Movement',
        toggle('Show movement', () => mv.show, (v) => (mv.show = v), { rerender: true }),
        h('div', { class: 'row' }, h('label', { text: 'Style' }), seg([['spring', 'Spring'], ['arrow', 'Arrow'], ['trail', 'Trail']], mv.style, (v) => edit(() => (mv.style = v), { now: true, rerender: true }))),
        slider('Sensitivity', () => mv.sensitivity, (v) => (mv.sensitivity = v), 0.1, 5, 0.05),
        slider('Curve', () => mv.curve, (v) => (mv.curve = v), 0.2, 1.5, 0.05),
        slider('Smoothing (ms)', () => mv.smoothingMs, (v) => (mv.smoothingMs = v), 0, 200, 1),
        slider('Snappiness', () => mv.stiffness, (v) => (mv.stiffness = v), 20, 2000, 10),
        slider('Settling', () => mv.damping, (v) => (mv.damping = v), 0.2, 2, 0.05),
        toggle('Bounce', () => mv.overshoot, (v) => (mv.overshoot = v)),
        mv.style === 'trail' ? slider('Trail length (ms)', () => mv.trailMs, (v) => (mv.trailMs = v), 50, 1000, 10) : null,
        h('div', { class: 'row end' }, h('button', { class: 'ghost', text: 'Reset movement', onclick: () => edit(() => {
          const d = S.defaultLayout.mouse.movement;
          for (const k of ['sensitivity', 'curve', 'smoothingMs', 'stiffness', 'damping', 'overshoot', 'trailMs']) mv[k] = d[k];
        }, { now: true, rerender: true }) }))));
    main.append(left);
  }

  const PRESETS = GKAnim.PRESETS;
  const ANIM_KEYS = Object.keys(PRESETS.smooth);

  // Switching preset drops the per-value tweaks but keeps the idle fade.
  function toPreset(p) {
    const a = prof().animation;
    for (const k of ANIM_KEYS) delete a[k];
    a.preset = p;
  }

  function renderAnimation() {
    const a = prof().animation;
    const v = (k) => (a[k] !== undefined ? a[k] : PRESETS[a.preset][k]);
    const set = (k) => (x) => (a[k] = x);
    const custom = ANIM_KEYS.some((k) => a[k] !== undefined);
    const idle = card('Idle fade',
      slider('Fade after (s)', () => a.idleFadeSec || 0, set('idleFadeSec'), 0, 60, 1),
      slider('Faded opacity', () => a.idleOpacity ?? 0.25, set('idleOpacity'), 0, 1, 0.05));
    main.append(h('div', { class: 'cards' }, h('div', { class: 'stack' },
      card('Preset',
        h('div', { class: 'row' }, seg([['smooth', 'Smooth'], ['snappy', 'Snappy'], ['instant', 'Instant']], a.preset, (p) => edit(() => toPreset(p), { now: true, rerender: true })))),
      idle),
      card('Key press',
        slider('Fade in (ms)', () => v('attackMs'), set('attackMs'), 0, 300, 1),
        slider('Min visible (ms)', () => v('minHoldMs'), set('minHoldMs'), 0, 300, 1),
        slider('Release fade (ms)', () => v('releaseMs'), set('releaseMs'), 0, 1500, 5),
        select('Release easing', ['linear', 'easeOutQuad', 'easeOutCubic', 'easeOutQuart', 'easeOutExpo', 'easeInOutCubic'].map((e) => [e, e]), () => v('releaseEase'), set('releaseEase')),
        slider('Press scale', () => v('pressScale'), set('pressScale'), 0.8, 1, 0.005),
        slider('Spring stiffness', () => v('stiffness'), set('stiffness'), 0, 4000, 10),
        slider('Spring damping', () => v('damping'), set('damping'), 0.1, 2, 0.05),
        slider('Glow', () => v('glow'), set('glow'), 0, 1, 0.05),
        slider('Glow length (ms)', () => v('glowMs'), set('glowMs'), 0, 1500, 10),
        custom ? h('div', { class: 'row end' }, h('button', { class: 'ghost', text: 'Back to preset', onclick: () => edit(() => toPreset(a.preset), { now: true, rerender: true }) })) : null)));
  }

  function copyRow(text) {
    return h('div', { class: 'copy' }, h('span', { class: 'mono grow', text }), h('button', { class: 'primary', text: 'Copy', onclick: () => gk.copy(text).then(() => toast('Copied')) }));
  }

  function steps(...items) {
    return h('ol', { class: 'steps' }, items.map((it) => h('li', {}, it)));
  }

  let setupMode = null; // 'obs' | 'nvidia'; first shown: NVIDIA if the on-screen overlay is on

  function renderSetup() {
    const st = S.status;
    const ow = cfg.overlayWindow;
    const mode = (setupMode = setupMode || (ow.enabled ? 'nvidia' : 'obs'));
    const size = GKLayout.outerSize(prof().layout, resolvedTheme());
    const onScreen = S.overlay && S.overlay.window;
    const badge = mode === 'obs'
      ? (st.sources > 0 ? ['ok', `OBS connected · ${st.sources}`] : st.listening ? ['wait', 'Waiting for OBS'] : ['bad', 'Server not running'])
      : (onScreen ? ['ok', 'On screen'] : ow.enabled ? ['wait', 'Starting'] : ['', 'Off']);
    const head = h('div', { class: 'setup-head' },
      seg([['obs', 'OBS'], ['nvidia', 'NVIDIA']], mode, (v) => {
        setupMode = v;
        render();
      }),
      h('span', { class: 'badge ' + badge[0], text: badge[1] }));

    const body = mode === 'obs'
      ? [card('Browser Source',
        steps(
          ['OBS: ', h('b', { text: 'Sources → + → Browser' })],
          ['URL', copyRow(S.urls.local)],
          ['Size ', h('b', { text: `${size.width} × ${size.height}` })],
          ['Untick ', h('b', { text: 'Shutdown source when not visible' })]))]
      : [card('NVIDIA recording',
        toggle('Overlay on screen', () => ow.enabled, (v) => (ow.enabled = v), { rerender: true }),
        steps(
          ['Game in ', h('b', { text: 'Borderless' }), ' or ', h('b', { text: 'Windowed' })],
          ['NVIDIA App → Settings → Privacy control → ', h('b', { text: 'Desktop capture' }), ' on'],
          ['Record ', h('kbd', { text: 'Alt+F9' }), '  Instant Replay ', h('kbd', { text: 'Alt+F10' })])),
      ow.enabled ? placement() : null];

    main.append(h('div', { class: 'stack narrow' }, head, ...body,
      card('Look', themeGallery(true), seeThrough(), h('div', { class: 'row end' }, h('button', { class: 'ghost', text: 'More →', onclick: () => go('look') })))));
  }

  // First run: where it's shown, a layout, a theme. Nothing is turned on until Done.
  const welcome = { step: 0, mode: 'obs' };

  function layoutThumb(layout) {
    const items = layout.keys.map((k) => ({ ...k, key: true })).concat(layout.mouse && layout.mouse.show ? [layout.mouse] : []);
    const w = Math.max(...items.map((i) => i.x + i.w)), hh = Math.max(...items.map((i) => i.y + i.h));
    const k = Math.min(120 / w, 56 / hh);
    return h('div', { class: 'lthumb', style: `width:${Math.round(w * k)}px;height:${Math.round(hh * k)}px` },
      items.map((i) => h('i', { class: i.key ? '' : 'm', style: `left:${i.x * k}px;top:${i.y * k}px;width:${i.w * k - 2}px;height:${i.h * k - 2}px` })));
  }

  function renderWelcome() {
    const p = prof();
    const next = () => { welcome.step++; render(); };
    const back = welcome.step ? h('button', { class: 'ghost', text: 'Back', onclick: () => { welcome.step--; render(); } }) : h('span');
    const finish = () => edit(() => {
      cfg.welcome = false;
      if (welcome.mode === 'nvidia') cfg.overlayWindow.enabled = true;
      setupMode = welcome.mode;
      tab = 'setup';
      for (const x of document.querySelectorAll('.side > button')) x.classList.toggle('active', x.dataset.tab === 'setup');
    }, { now: true, rerender: true });
    const choice = (on, onclick, ...kids) => h('button', { class: 'tile choice' + (on ? ' sel' : ''), onclick }, ...kids);
    let title, body;
    if (welcome.step === 0) {
      title = 'Where will you show it?';
      body = h('div', { class: 'choices' },
        choice(welcome.mode === 'obs', () => { welcome.mode = 'obs'; next(); }, h('b', { text: 'OBS' }), h('span', { text: 'Browser Source' })),
        choice(welcome.mode === 'nvidia', () => { welcome.mode = 'nvidia'; next(); }, h('b', { text: 'On screen' }), h('span', { text: 'NVIDIA, Xbox Game Bar' })));
    } else if (welcome.step === 1) {
      title = 'Pick a layout';
      const all = [{ name: 'Default', layout: S.defaultLayout }].concat(S.templates);
      const cur = JSON.stringify(p.layout.keys);
      body = h('div', { class: 'gallery' }, all.map((t) => choice(JSON.stringify(t.layout.keys) === cur, () => {
        edit(() => (p.layout = clone(t.layout)), { now: true });
        next();
      }, h('div', { class: 'mini scene' }, layoutThumb(t.layout)), h('span', { class: 'tname', text: t.name }))));
    } else {
      title = 'Pick a look';
      const size = GKLayout.outerSize(p.layout, resolvedTheme());
      const drag = h('a', { class: 'dragobs', href: S.urls.local + `?layer-name=GlassKeys&layer-width=${size.width}&layer-height=${size.height}`, draggable: true, onclick: (e) => e.preventDefault() },
        h('b', { text: 'Drag into OBS' }), h('span', { text: `${size.width} × ${size.height}` }));
      body = h('div', {}, themeGallery(true), seeThrough(),
        welcome.mode === 'obs' ? h('div', { class: 'obsdrop' }, drag, copyRow(S.urls.local)) : null);
    }
    const dots = h('div', { class: 'dots' }, [0, 1, 2].map((i) => h('i', { class: i === welcome.step ? 'on' : '' })));
    main.append(h('div', { class: 'stack narrow welcome' },
      h('div', { class: 'whead' }, h('h2', { text: title }), dots),
      card(null, body),
      h('div', { class: 'row' }, back, h('span', { class: 'grow' }),
        h('button', { class: 'ghost', text: 'Skip', onclick: finish }),
        welcome.step === 2 ? h('button', { class: 'primary', text: 'Done', onclick: finish }) : h('button', { class: 'primary', text: 'Next', onclick: next }))));
  }

  // Where the on-screen overlay sits: drag it on the screen map or click a spot.
  const ANCHORS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

  function placement() {
    const ow = cfg.overlayWindow;
    const info = S.overlay || { displays: [], window: null };
    const w = info.window;
    const d = info.displays.find((x) => x.id === (w && w.displayId)) || info.displays.find((x) => x.primary) || info.displays[0];
    const t = resolvedTheme();
    const apply = (next) => {
      if (!next) return;
      S.overlay = next;
      render();
    };
    const map = d ? h('div', { class: 'smap scene', style: `aspect-ratio:${d.workArea.width} / ${d.workArea.height}` }) : null;
    if (map) {
      for (const a of ANCHORS) {
        map.append(h('button', { class: `anchor a-${a}` + (w && w.anchor === a ? ' sel' : ''), title: a, onclick: () => gk.placeOverlay(d.id, a).then(apply) }));
      }
      if (w) map.append(overlayRect(map, d, w));
    }
    const hotkey = cfg.hotkeys.toggleEdit;
    return card('Position', h('div', { class: 'place' }, map || h('p', { class: 'muted', text: 'Starting…' }), h('div', {},
      info.displays.length > 1
        ? h('div', { class: 'row' }, h('label', { text: 'Display' }), seg(info.displays.map((x) => [x.id, x.name + (x.scale && x.scale !== 1 ? ` · ${Math.round(x.scale * 100)}%` : '') + (x.primary ? ' ★' : '')]), d && d.id, (id) => gk.placeOverlay(id, (w && w.anchor) || 'br').then(apply)))
        : null,
      slider('Size %', () => Math.round((t.scale || 1) * 100), (v) => ((prof().themeOverrides = prof().themeOverrides || {}).scale = v / 100), 50, 200, 5),
      toggle('Click-through', () => ow.clickThrough, (v) => (ow.clickThrough = v)),
      h('div', { class: 'row' },
        h('button', { class: S.edit ? 'on' : '', text: S.edit ? 'Done' : 'Drag on screen', onclick: async () => {
          await gk.setEdit(!S.edit);
          onExternalState(await gk.getState());
          render();
        } }),
        hotkey ? h('kbd', { text: prettyKeys(hotkey) }) : null))));
  }

  // The overlay drawn to scale on the map; dragging it moves the real window live.
  function overlayRect(map, d, w) {
    const wa = d.workArea;
    const r = h('div', { class: 'ov' }, h('i'), h('i'), h('i'), h('b'));
    const put = (x, y) => {
      r.style.left = ((x - wa.x) / wa.width) * 100 + '%';
      r.style.top = ((y - wa.y) / wa.height) * 100 + '%';
    };
    r.style.width = (w.width / wa.width) * 100 + '%';
    r.style.height = (w.height / wa.height) * 100 + '%';
    put(w.x, w.y);
    let grab = null;
    let pending = null;
    let busy = false;
    const send = (final) => {
      if (busy && !final) return;
      busy = true;
      const [x, y] = pending;
      gk.moveOverlay(d.id, x, y, final).then((next) => {
        busy = false;
        if (next && next.window && !final && grab) put(next.window.x, next.window.y);
        if (final) {
          S.overlay = next || S.overlay;
          render();
        } else if (grab && pending && (pending[0] !== x || pending[1] !== y)) send(false);
      });
    };
    const toScreen = (e) => {
      const m = map.getBoundingClientRect();
      return [wa.x + ((e.clientX - m.left - grab.dx) / m.width) * wa.width, wa.y + ((e.clientY - m.top - grab.dy) / m.height) * wa.height];
    };
    r.onpointerdown = (e) => {
      const b = r.getBoundingClientRect();
      grab = { dx: e.clientX - b.left, dy: e.clientY - b.top };
      r.setPointerCapture(e.pointerId);
      r.classList.add('drag');
    };
    r.onpointermove = (e) => {
      if (!grab) return;
      pending = toScreen(e); // drawn from main's reply, so snapping shows while dragging
      send(false);
    };
    const end = () => {
      if (!grab) return;
      grab = null;
      r.classList.remove('drag');
      if (pending) send(true);
    };
    r.onpointerup = end;
    r.onlostpointercapture = end;
    // Keyboard: arrows move 10 px, Shift+arrows 50 px.
    r.tabIndex = 0;
    r.setAttribute('role', 'button');
    r.setAttribute('aria-label', 'Overlay position, move with the arrow keys');
    r.onkeydown = (e) => {
      const dir = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[e.key];
      if (!dir || grab || busy) return;
      e.preventDefault();
      const step = e.shiftKey ? 50 : 10;
      busy = true;
      gk.moveOverlay(d.id, w.x + dir[0] * step, w.y + dir[1] * step, 'key').then((next) => {
        busy = false;
        S.overlay = next || S.overlay;
        render();
        const again = main.querySelector('.smap .ov');
        if (again) again.focus();
      });
    };
    return r;
  }

  // Hotkey recorder: click the field, press the combination.
  const KEY_NAMES = { Space: 'Space', Tab: 'Tab', Enter: 'Return', ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right', Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert', Delete: 'Delete', Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backslash: '\\', Backquote: '`' };
  function accelerator(e) {
    const c = e.code;
    const key = /^Key[A-Z]$/.test(c) ? c.slice(3) : /^Digit\d$/.test(c) ? c.slice(5) : /^F\d{1,2}$/.test(c) ? c : /^Numpad\d$/.test(c) ? 'num' + c.slice(6) : KEY_NAMES[c];
    if (!key) return null; // a modifier on its own
    const mods = [e.ctrlKey && 'CommandOrControl', e.altKey && 'Alt', e.shiftKey && 'Shift', e.metaKey && 'Super'].filter(Boolean);
    if (!mods.length && !/^F\d/.test(key)) return null; // a plain key would be swallowed in every game
    return mods.concat(key).join('+');
  }
  const prettyKeys = (a) => (a ? a.replace('CommandOrControl', 'Ctrl').split('+').join(' + ') : 'Not set');

  function hotkeyRow(label, key) {
    const i = h('input', { class: 'grow hk', readOnly: true, value: prettyKeys(cfg.hotkeys[key]) });
    i.onfocus = () => (i.value = 'Press the keys… (Esc cancels, Backspace clears)');
    i.onblur = () => (i.value = prettyKeys(cfg.hotkeys[key]));
    i.onkeydown = (e) => {
      e.preventDefault();
      if (e.key === 'Escape') return i.blur();
      if (e.key === 'Backspace') {
        edit(() => (cfg.hotkeys[key] = ''), { now: true });
        return i.blur();
      }
      const acc = accelerator(e);
      if (!acc) return;
      edit(() => (cfg.hotkeys[key] = acc), { now: true });
      i.blur();
    };
    return row(label, i);
  }

  function renderAdvanced() {
    const st = S.status;
    const port = h('input', { type: 'number', min: 1024, max: 65535, value: cfg.server.port, style: 'width:110px' });
    port.onchange = () => edit(() => (cfg.server.port = Math.round(+port.value)), { now: true });
    const warnings = st.warnings || [];
    main.append(h('div', { class: 'cards' },
      card('Hotkeys',
        hotkeyRow('Move overlay', 'toggleEdit'),
        hotkeyRow('Show / hide', 'toggleOverlay')),
      card('Server',
        row('Port', port, st.error ? h('span', { class: 'err', text: st.error }) : h('span', { class: 'muted', text: st.listening ? 'listening' : '' })),
        toggle('Allow other PCs (LAN)', () => cfg.server.lan, (v) => (cfg.server.lan = v), { rerender: true }),
        cfg.server.lan ? S.urls.lan.map((u) => copyRow(u)) : null,
        cfg.server.lan && S.platform === 'win32' ? h('div', { class: 'row' }, h('button', { text: 'Fix firewall (admin)…', onclick: async () => {
          const r = await gk.fixFirewall();
          toast(r.started ? 'Firewall helper started (approve the Windows prompt)' : r.reason);
        } })) : null),
      card('Input capture',
        select('Capture', [['auto', 'Raw Input (recommended)'], ['hook', 'Compatibility (hooks)']], () => cfg.input.capture, (v) => (cfg.input.capture = v))),
      card('Status',
        row('Server', h('span', { text: st.listening ? `127.0.0.1:${st.port}${st.lan ? ' + LAN' : ''}` : 'not running' })),
        row('OBS sources', h('span', { text: String(st.sources) })),
        row('Keys & buttons', h('span', { text: { raw: 'Raw Input (no hooks)', hook: 'uiohook hooks', off: 'off' }[st.capture] || st.capture })),
        row('Mouse movement', h('span', { text: { raw: 'Raw Input (works in games)', hook: 'cursor hook (fallback)', off: 'off' }[st.motion] || st.motion })),
        st.configError ? h('p', { class: 'err', text: st.configError }) : null,
        warnings.length ? h('details', {}, h('summary', { class: 'warn', text: `${warnings.length} setting(s) were fixed when loading config.json` }), h('div', { class: 'list' }, warnings.map((w) => h('span', { class: 'mono', text: w })))) : null),
      card('Files',
        h('div', { class: 'row' }, h('button', { text: 'Show config.json', onclick: () => gk.openConfig() }), h('button', { text: 'Open themes folder', onclick: () => gk.openThemes() })))));
  }

  function renderGames() {
    const rules = cfg.gameProfiles;
    const names = Object.keys(cfg.profiles);
    const list = h('div', { class: 'list' }, rules.map((r, i) => {
      const proc = h('input', { value: r.process, placeholder: 'game.exe', class: 'grow' });
      proc.onchange = () => edit(() => (r.process = proc.value.trim().toLowerCase()), { now: true });
      const p = h('select', {}, names.map((n) => h('option', { value: n, text: n })));
      p.value = r.profile;
      p.onchange = () => edit(() => (r.profile = p.value), { now: true });
      return h('div', { class: 'row' }, proc, h('span', { class: 'muted', text: '→' }), p, h('button', { class: 'ghost', text: 'Remove', onclick: () => edit(() => rules.splice(i, 1), { now: true, rerender: true }) }));
    }));
    main.append(h('div', { class: 'cols' }, h('div', { class: 'stack' },
      card('Per-game profiles',
        list,
        h('div', { class: 'row' },
          h('button', { text: '+ Add rule', onclick: () => edit(() => rules.push({ process: 'game.exe', profile: cfg.activeProfile }), { now: true, rerender: true }) }),
          h('button', { text: 'Detect game…', disabled: S.status.gameSwitching === false, onclick: async () => {
            toast('Switch to your game now (4 seconds)…');
            const exe = await gk.detectGame();
            if (!exe) return toast('No game detected');
            edit(() => rules.push({ process: exe, profile: cfg.activeProfile }), { now: true, rerender: true });
            toast(`Added ${exe}`);
          } })),
        S.status.gameSwitching === false ? h('p', { class: 'warn', text: 'Needs the raw input module.' }) : null))));
  }

  (async () => {
    $('#keyNames').append(...GKKeys.KNOWN.map((n) => h('option', { value: n })));
    S = await gk.getState();
    cfg = clone(S.config);
    lastJson = JSON.stringify(S.config);
    renderHeader();
    render();
    updatePreview();
    gk.onState(onExternalState);
  })();
})();
