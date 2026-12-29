// Settings window: edits a working copy of the config and saves it (debounced);
// the main process normalizes it, writes config.json and updates every overlay.
(function () {
  'use strict';
  const gk = window.gk;
  const $ = (s, r = document) => r.querySelector(s);
  const main = $('#main');
  if (/win11=1/.test(location.search)) document.documentElement.classList.add('win11');
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const still = matchMedia('(prefers-reduced-motion: reduce)');

  let S = null; // last state from the main process
  let cfg = null; // working copy of the config
  let tab = 'customise';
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

  // One set of outline icons on a 16 px grid.
  const ICONS = {
    more: '<path d="M3.5 8h.01M8 8h.01M12.5 8h.01" stroke-width="2"/>',
    minimise: '<path d="M4 8h8"/>',
    maximise: '<rect x="4" y="4" width="8" height="8" rx="2"/>',
    restore: '<rect x="3.5" y="5.5" width="7" height="7" rx="2"/><path d="M6 3.5h4.5a2 2 0 0 1 2 2V10"/>',
    close: '<path d="M4.25 4.25l7.5 7.5M11.75 4.25l-7.5 7.5"/>',
    undo: '<path d="M5.5 3L2.75 5.75 5.5 8.5M3 5.75h6.25a3.5 3.5 0 0 1 0 7H6"/>',
    redo: '<path d="M10.5 3l2.75 2.75L10.5 8.5M13 5.75H6.75a3.5 3.5 0 0 0 0 7H10"/>',
    compare: '<path d="M8 2.25v11.5M5.75 4H4.5A1.75 1.75 0 0 0 2.75 5.75v4.5A1.75 1.75 0 0 0 4.5 12h1.25M10.25 4h1.25a1.75 1.75 0 0 1 1.75 1.75v4.5A1.75 1.75 0 0 1 11.5 12h-1.25"/>',
    add: '<path d="M8 3.5v9M3.5 8h9"/>',
    search: '<circle cx="7" cy="7" r="4.25"/><path d="M10.25 10.25l3 3"/>',
    star: '<path d="M8 2.25l1.75 3.6 3.95.55-2.86 2.78.68 3.93L8 11.25l-3.52 1.86.68-3.93L2.3 6.4l3.95-.55z"/>',
    check: '<path d="M3.75 8.5l2.75 2.75 5.75-6"/>'
  };
  const icon = (name) => {
    const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 16 16');
    s.setAttribute('class', 'ic');
    s.setAttribute('aria-hidden', 'true');
    s.innerHTML = ICONS[name];
    return s;
  };
  for (const b of document.querySelectorAll('[data-icon]')) b.append(icon(b.dataset.icon));

  $('#winMin').onclick = () => gk.win('minimise');
  $('#winMax').onclick = () => gk.win('maximise');
  $('#winClose').onclick = () => gk.win('close');
  gk.onMaximized((on) => {
    document.documentElement.classList.toggle('maxed', on);
    const b = $('#winMax');
    b.title = b.ariaLabel = on ? 'Restore' : 'Maximise';
    b.replaceChildren(icon(on ? 'restore' : 'maximise'));
  });
  // The focus outline is for the keyboard only.
  addEventListener('keydown', (e) => e.key === 'Tab' && document.documentElement.classList.add('kb'), true);
  addEventListener('pointerdown', () => document.documentElement.classList.remove('kb'), true);

  // Notification: your overlay as its picture, a title, the profile. The hairline is the time left;
  // the mouse on it holds it. undoable: with an Undo button (instead of asking "are you sure?").
  // saved: a light runs once around the edge.
  let life = null;
  function toast(msg, undoable, saved) {
    const t = $('#toast');
    const fresh = t.hidden;
    const bar = h('div', { class: 'nbar' });
    const btn = (name, label, onclick) => h('button', { class: 'icon', title: label, 'aria-label': label, onclick }, icon(name));
    const run = saved && !still.matches ? h('i') : null;
    t.replaceChildren(
      h('div', { class: 'npic' }, h('div', { class: 'mini tm bd-' + ui.backdrop }, miniBoard(prof().layout, resolvedTheme(), 104, 62))),
      h('div', { class: 'ntext' }, h('b', { text: msg }), h('span', { text: cfg.activeProfile })),
      ...(undoable ? [btn('undo', 'Undo', () => { hideToast(); undoRedo(undo, redo); })] : []),
      btn('close', 'Close', () => hideToast()),
      h('div', { class: 'nclip' }, bar),
      ...(run ? [h('div', { class: 'nrun' }, run)] : []));
    t.hidden = false;
    if (fresh && !still.matches) t.animate([{ transform: 'translateX(-440px)' }, { transform: 'none' }], { duration: 300, easing: TRAVEL });
    if (run) run.animate([{ transform: 'rotate(0turn)', opacity: 1 }, { opacity: 1, offset: 0.8 }, { transform: 'rotate(1turn)', opacity: 0 }], { duration: 1100, easing: 'ease-in-out', fill: 'forwards' });
    if (life) life.cancel();
    life = bar.animate([{ transform: 'scaleX(1)' }, { transform: 'scaleX(0)' }], { duration: undoable ? 6000 : 3600, fill: 'forwards' });
    life.onfinish = () => hideToast();
    if (t.matches(':hover')) life.pause();
  }
  function hideToast() {
    const t = $('#toast');
    if (life) life.cancel();
    life = null;
    if (t.hidden) return;
    if (still.matches) return void (t.hidden = true);
    t.animate([{ transform: 'none' }, { transform: 'translateX(-440px)' }], { duration: 300, easing: 'cubic-bezier(0.45, 0, 0.85, 0.35)' }).onfinish = () => life || (t.hidden = true);
  }
  $('#toast').onmouseenter = () => life && life.pause();
  $('#toast').onmouseleave = () => life && life.play();

  $('#dlgCancel').onclick = () => $('#dlg').close('cancel');

  // A name to type, or (no value) a yes/no question.
  function ask(label, value, yes = 'Save') {
    const dlg = $('#dlg');
    $('#dlgOk').textContent = yes;
    $('#dlgOk').className = yes === 'Delete' ? 'danger' : 'primary';
    $('#dlgLabel').textContent = label;
    const input = $('#dlgInput');
    input.hidden = value === undefined;
    input.value = value || '';
    dlg.returnValue = ''; // Escape must not reuse the last "ok"
    dlg.showModal();
    input.select();
    return new Promise((resolve) => {
      dlg.onclose = () => resolve(dlg.returnValue !== 'ok' ? null : input.hidden ? true : input.value.trim() || null);
    });
  }

  // Undo: snapshots of the whole profile taken before an edit; quick successive edits
  // (typing, dragging a slider) share one.
  let undo = [];
  let redo = [];
  let lastSnap = 0;
  function snapshot(force) {
    const now = Date.now();
    if (!force && now - lastSnap < 700) return;
    lastSnap = now;
    const s = JSON.stringify(prof());
    if (undo[undo.length - 1] !== s) undo.push(s);
    if (undo.length > 100) undo.shift();
    redo = [];
    refreshUndo();
  }
  function refreshUndo() {
    $('#undoBtn').disabled = !undo.length;
    $('#redoBtn').disabled = !redo.length;
  }
  function undoRedo(from, to) {
    if (!from.length) return;
    to.push(JSON.stringify(prof()));
    const next = JSON.parse(from.pop());
    pick([]);
    edit(() => sync(prof(), next), { now: true, rerender: true, noUndo: true });
    refreshUndo();
    dip();
  }
  document.addEventListener('keydown', (e) => {
    if (tab !== 'customise' || !(e.ctrlKey || e.metaKey) || /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const k = e.key.toLowerCase();
    if (k !== 'z' && k !== 'y') return;
    e.preventDefault();
    if (k === 'y' || e.shiftKey) undoRedo(redo, undo);
    else undoRedo(undo, redo);
    if (ui.editing) pv.layer.focus({ preventScroll: true });
  });

  function edit(fn, opts = {}) {
    if (tab === 'customise' && !opts.noUndo) snapshot(false);
    fn();
    GKLayout.fitMouse(prof().layout); // same as the main process does on save, so the editor shows it now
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
    if (profileSwitched) {
      undo = [];
      redo = [];
      refreshUndo();
    }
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
      text = st.sources > 1 ? `OBS connected · ${st.sources}` : 'OBS connected';
      color = 'var(--white)';
    } else {
      text = 'OBS not connected';
      color = 'var(--off)';
    }
    if (st.configError) {
      text = st.configError;
      color = 'var(--danger)';
    }
    pill.textContent = pill.title = text;
    pill.style.setProperty('--dot', color);
    renderUpdate();
  }

  // Updates: text for each state, and its button if there is something to do.
  const UPDATE = {
    checking: () => ['Checking…'],
    current: () => ['Up to date'],
    downloading: (v) => [`Downloading ${v}…`],
    ready: (v) => [`${v} is ready`, 'Restart', install],
    failed: (v) => [`${v} didn't install`, 'Try again', install],
    available: (v) => [`${v} is out`, 'Download', () => gk.openRelease()],
    error: () => ['Could not check']
  };
  async function install() {
    toast('Updating…');
    if (!(await gk.installUpdate())) toast('Could not start the update');
  }
  function updateState() {
    const u = S.status.update || {};
    return UPDATE[u.state] ? UPDATE[u.state](u.version) : [''];
  }

  // Sidebar: asks once, then only speaks up when a new version needs a click.
  function renderUpdate() {
    const box = $('#upd');
    const [text, label, act] = updateState();
    const set = (v) => edit(() => (cfg.updates = v), { now: true, noUndo: true, rerender: tab === 'advanced' });
    const show = label ? [text, h('button', { text: label, onclick: act })]
      : cfg.updates === 'ask' ? ['Update automatically?', h('button', { text: 'On', onclick: () => set('on') }), h('button', { text: 'Off', onclick: () => set('off') })]
      : null;
    box.hidden = !show;
    box.replaceChildren(...(show ? [h('span', { text: show[0] }), h('div', {}, show.slice(1))] : []));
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
  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || $('#profileMenu').hidden) return;
    $('#profileMenu').hidden = true;
    $('#profileMenuBtn').focus();
  });
  $('#profileMenu').onclick = async (e) => {
    const act = e.target.dataset.act;
    if (!act) return;
    const active = cfg.activeProfile;
    if (act === 'new') {
      const name = await ask('New profile name', 'New profile', 'Create');
      if (name) await gk.createProfile(name);
    } else if (act === 'duplicate') {
      await gk.createProfile(active + ' copy', active);
    } else if (act === 'rename') {
      const name = await ask('Rename profile', active, 'Rename');
      if (name) await gk.renameProfile(active, name);
    } else if (act === 'import') {
      try {
        const r = await gk.importProfile();
        if (r) toast(`Imported "${r.name}"` + (r.warnings.length ? ` (${r.warnings.length} setting(s) fixed)` : ''));
      } catch (err) {
        toast('That file is not a GlassKeys profile');
      }
    } else if (act === 'export') {
      if (await gk.exportProfile(active)) toast('Profile exported', false, true);
    } else if (act === 'delete') {
      if (Object.keys(cfg.profiles).length <= 1) return toast('The last profile cannot be deleted');
      if (await ask(`Delete "${active}"?`, undefined, 'Delete')) await gk.deleteProfile(active);
    }
    sel = null;
    onExternalState(await gk.getState());
    render();
  };

  function go(t) {
    const was = document.querySelector('.side > button.active');
    const from = was && t !== tab && was.getBoundingClientRect();
    const wasTab = tab;
    tab = t;
    for (const x of document.querySelectorAll('.side > button')) x.classList.toggle('active', x.dataset.tab === t);
    render();
    main.scrollTop = 0;
    if (!from) return;
    glide(document.querySelector('.side > button.active'), from);
    const order = [...document.querySelectorAll('.side > button')].map((b) => b.dataset.tab);
    enter(tab === 'customise' ? $('#pbody') : main.firstElementChild, order.indexOf(t) > order.indexOf(wasTab) ? 70 : -70);
  }
  for (const b of document.querySelectorAll('.side > button')) b.onclick = () => go(b.dataset.tab);

  // Hover-only tips, a few words each.
  const TIPS = {
    'See-through': 'How much of the game shows through the keys',
    'Mouse lean': 'Leans into its movement; uses more GPU',
    'Board tilt': 'Gives toward the key you press; uses more GPU',
    'Frame rate': 'Lower is lighter on fast monitors',
    Focus: 'Fade keys that aren\'t pressed',
    Gap: 'Space between keys',
    Roundness: 'Corner radius',
    Border: 'Edge thickness',
    Opacity: 'Whole overlay',
    'Key size': 'One key, in pixels',
    'Label size': 'Text size on the keys',
    'Press effect': 'What a press looks like',
    Icons: 'Arrows, Enter, Shift as symbols',
    'Combo caption': 'Held keys spelled out below',
    'Background blur': 'Blurs what is behind the overlay',
    'Side buttons': 'Back and forward',
    'Click counters': 'Clicks per button',
    'Scroll flash': 'Arrows light up when scrolling',
    Sensitivity: 'How far the dot moves',
    Curve: 'Small moves count more',
    'Smoothing': 'Averages jittery input',
    Snappiness: 'How fast the dot follows',
    Settling: 'How fast it calms down',
    Bounce: 'Overshoot before settling',
    'Fade after (s)': 'Dim the overlay when idle; 0 = never',
    'Faded opacity': 'How dim when idle',
    'Fade in (ms)': 'Press fade-in',
    'Min hold (ms)': 'Shortest a tap stays lit',
    'Release fade (ms)': 'Fade-out after release',
    'Press scale': 'Key shrink on press'
  };

  function row(label, ...ctrl) {
    const tip = TIPS[label];
    return h('div', { class: 'row', title: tip, 'data-k': (label + ' ' + (tip || '')).toLowerCase() }, h('label', { text: label }), ...ctrl);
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

  // ---- Motion: short, transform and opacity only, off when Windows asks for less of it.
  const TRAVEL = 'cubic-bezier(0.16, 1, 0.3, 1)';
  // New content rises 14 px, or comes 70 px from the side being gone to (dx).
  function enter(box, dx = 0) {
    if (still.matches || !box) return;
    const parts = [...box.children].flatMap((c) => (c.classList.contains('gallery') ? [...c.children].slice(0, 8) : [c])).slice(0, 12);
    parts.forEach((c, i) => c.animate([{ opacity: 0, transform: dx ? `translateX(${dx}px)` : 'translateY(14px)' }, {}], { duration: 360, delay: Math.min(300, i * 30), easing: TRAVEL, fill: 'backwards' }));
  }
  // Rebuilt content glides from where it was: spots(box) before, settle(box, spots) after.
  const named = (box) => [...box.querySelectorAll('.tile, .card')].map((e) => [e.classList.contains('tile') ? 't:' + e.title : 'c:' + (e.querySelector('h3') || e).textContent.slice(0, 40), e]);
  const spots = (box) => new Map(named(box).filter(([, e]) => !e.hidden).map(([k, e]) => [k, e.getBoundingClientRect()]));
  function settle(box, was) {
    if (still.matches || !was.size) return;
    const moves = named(box).filter(([k, e]) => was.has(k) && !e.hidden).map(([k, e]) => [e, was.get(k), e.getBoundingClientRect()]);
    for (const [e, a, b] of moves) {
      const dx = a.left - b.left, dy = a.top - b.top;
      if (Math.abs(dx) + Math.abs(dy) > 1) e.animate([{ transform: `translate(${dx}px, ${dy}px)` }, { transform: 'none' }], { duration: 280, easing: TRAVEL });
    }
  }
  // The highlight (::before of the chosen button) glides from where it was.
  function glide(to, from) {
    if (still.matches || !from || !to || !to.isConnected) return;
    const r = to.getBoundingClientRect();
    if (!r.width || !from.width) return;
    to.animate([{ transform: `translate(${from.left - r.left}px, ${from.top - r.top}px) scale(${from.width / r.width}, ${from.height / r.height})` }, { transform: 'none' }],
      { duration: 300, easing: TRAVEL, pseudoElement: '::before' });
  }

  let picking = null; // the control is rebuilt by its own click: { key, from }
  function seg(options, value, onPick) {
    const key = options.map(([v]) => v).join();
    const box = h('div', { class: 'seg' }, options.map(([v, text]) => h('button', { class: v === value ? 'on' : '', text, 'aria-pressed': String(v === value), onclick: () => {
      const on = box.querySelector('.on');
      picking = on && { key, from: on.getBoundingClientRect() };
      onPick(v);
      picking = null;
    } })));
    if (picking && picking.key === key) {
      const { from } = picking;
      requestAnimationFrame(() => glide(box.querySelector('.on'), from));
    }
    return box;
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
    return h('div', { class: 'crow', 'data-k': (label + ' colour color').toLowerCase() }, sw, h('span', { class: 'clabel', text: label }), val);
  }

  // One pick recolours the pressed state, the edges, glow, scroll arrows and movement indicator.
  const ACCENTS = ['#ffffff', '#9fe6f5', '#a9c8ff', '#b9b5ff', '#d5b8ff', '#ffb3d1', '#ff9ba1', '#ffbf94', '#f3d88f', '#a3e9cd'];
  const luma = (c) => (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
  // The edges follow too, unless the keys are light: those keep their dark, quiet ones.
  function accentColors(css) {
    const c = GKPicker.parse(css);
    const mix = (k) => GKPicker.hex({ r: c.r + (255 - c.r) * k, g: c.g + (255 - c.g) * k, b: c.b + (255 - c.b) * k });
    const rgba = (al) => `rgba(${c.r}, ${c.g}, ${c.b}, ${al})`;
    const deep = (k) => GKPicker.hex({ r: c.r * k, g: c.g * k, b: c.b * k });
    const text = GKPicker.parse(resolvedTheme().colors.idleText);
    const edge = GKPicker.parse(mix(0.4));
    const line = (al) => GKPicker.toCss(Object.assign({}, edge, { a: al }));
    return Object.assign({
      pressed: `linear-gradient(180deg, ${mix(0.8)} 0%, ${GKPicker.hex(c)} 100%)`,
      pressedBorder: mix(0.8),
      pressedText: luma(c) > 0.35 ? deep(0.22) : '#0b0d12',
      glow: rgba(0.8),
      indicator: mix(0.3),
      indicatorGlow: rgba(0.85)
    }, text && luma(text) < 0.5 ? {} : { idleBorder: line(0.45), plateBorder: line(0.35), ring: line(0.3) });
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
    return h('div', { class: 'row dotrow', 'data-k': 'accent colour color pressed', title: 'Pressed keys, edges and glow' }, h('label', { text: 'Accent' }), h('div', { class: 'dots' }, dots, custom));
  }

  function card(title, ...kids) {
    return h('div', { class: 'card' }, title ? h('h3', { text: title }) : null, h('div', { class: 'rows' }, ...kids));
  }

  // ---- Preview stage: the real overlay page, scaled to fit, with a layer on top
  // for click-to-jump and layout editing. Built once so it never reloads.
  const pv = { root: $('#preview'), frame: $('#previewFrame'), holder: $('#previewHolder'), note: $('#previewNote'), layer: $('#editLayer') };
  const store = {
    get: (k, d) => { try { const v = localStorage.getItem('gk.' + k); return v === null ? d : JSON.parse(v); } catch (err) { return d; } },
    set: (k, v) => { try { localStorage.setItem('gk.' + k, JSON.stringify(v)); return true; } catch (err) { return false; } }
  };
  const ui = {
    zoom: 'fit',
    editing: false,
    section: 'theme',
    query: '',
    mode: store.get('mode', 'simple'),
    backdrop: store.get('backdrop', 'bright'),
    favs: new Set(store.get('favs', []))
  };
  let geo = null; // preview scale and grid, in stage px
  new ResizeObserver(() => updatePreview()).observe(pv.root);

  // The preview reports each draw; no report a few seconds after loading means it's stuck.
  addEventListener('message', (e) => {
    if (e.source !== pv.frame.contentWindow || !e.data || e.data.gk !== 'drawn') return;
    clearTimeout(pv.timer);
    if (pv.stuck) { pv.stuck = false; updatePreview(); }
  });
  pv.frame.addEventListener('load', () => {
    clearTimeout(pv.timer);
    post({ gk: 'ping' }); // answered with "drawn" once the preview has drawn
    pv.timer = setTimeout(() => { pv.stuck = true; updatePreview(); }, 5000);
  });
  const post = (msg) => pv.frame.contentWindow && pv.frame.contentWindow.postMessage(msg, '*');
  let peek = null; // the look being tried on: the preview takes its size, too
  const showLook = (theme, profile) => {
    post({ gk: 'look', theme, profile });
    peek = { theme, layout: (profile || prof()).layout };
    updatePreview();
  };
  const clearLook = () => {
    post({ gk: 'look', clear: true });
    peek = null;
    updatePreview();
  };
  // a short dip while the preview swaps to a new look
  const dip = () => pv.holder.animate([{ opacity: 1 }, { opacity: 0.25 }, { opacity: 1 }], { duration: 260, easing: 'ease-out' });

  function themeFor(id, overrides) {
    const base = S.themes[id] || S.themes[S.defaultTheme];
    const o = overrides || {};
    return Object.assign({}, base, o, { colors: Object.assign({}, base.colors, o.colors || {}) });
  }
  function resolvedTheme() {
    const p = prof();
    return themeFor(p.theme, p.themeOverrides);
  }

  // What lights the window: the scene behind the overlay, the overlay itself, and the first
  // pictures showing in the panel. Each draws itself a few pixels small.
  const SCENES = {
    bright: ['#5585b8', '#a9b4ae', '#7c8a50', '#40582f'],
    dark: ['#1b2130', '#4a3226', '#1d2a3d', '#0b0d12'],
    light: ['#eef1f5', '#e6eaf0', '#e0e4eb', '#d9dee6'],
    clear: ['#232327', '#232327', '#232327', '#232327']
  };
  let shot = null; // the user's screenshot, loaded
  const scene = (g, x, y, w, ht) => {
    if (ui.backdrop === 'image' && shot) return g.drawImage(shot, x, y, w, ht);
    SCENES[ui.backdrop in SCENES ? ui.backdrop : 'bright'].forEach((c, i) => {
      g.fillStyle = c;
      g.fillRect(x, y + i * (ht / 4), w, ht / 4);
    });
  };
  const board = (th) => (g, x, y, w, ht) => {
    scene(g, x, y, w, ht);
    for (const [css, bx, by, bw, bh] of [[th.colors.plate || th.colors.idle, 1, 1, w - 2, ht - 2], [th.colors.pressed, 1, 1, 2, 1]]) {
      const c = GKPicker.parse(css);
      if (!c) continue;
      g.fillStyle = GKPicker.toCss(c);
      g.fillRect(x + bx, y + by, bw, bh);
    }
  };
  function light() {
    const box = main.getBoundingClientRect();
    const shown = [...main.querySelectorAll('.tile')].filter((e) => e.look && e.getBoundingClientRect().top < box.bottom && e.getBoundingClientRect().bottom > box.top + 90);
    GKGlow.set([scene, board(resolvedTheme()), ...shown.slice(0, 2).map((e) => board(e.look))]);
  }
  const relight = () => { clearTimeout(relight.t); relight.t = setTimeout(light, 60); };
  addEventListener('scrollend', relight, true);

  function updatePreview() {
    if (!S || !cfg) return;
    const url = S.urls.local + '?role=preview';
    if (pv.frame.getAttribute('src') !== url) pv.frame.setAttribute('src', url);
    pv.note.textContent = !S.status.listening ? 'Server not running' : pv.stuck ? 'Preview not loading · restart GlassKeys' : S.hidden ? 'Hidden (hotkey)' : '';
    relight();
    $('#drawerBtn').textContent = sel && sel.kind === 'key' ? 'Key' : 'Settings';
    if (!document.body.classList.contains('cz')) return;
    const t = peek ? peek.theme : resolvedTheme();
    const lay = peek ? peek.layout : prof().layout;
    const size = GKLayout.outerSize(lay, t);
    const W = pv.root.clientWidth;
    const H = pv.root.clientHeight;
    const fit = Math.min(3, (W - 96) / size.width, (H - 96) / size.height);
    const k = ui.zoom === 'fit' ? Math.max(0.2, fit) : 1;
    const x = Math.round(Math.max(16, (W - size.width * k) / 2));
    const y = Math.round(Math.max(16, (H - size.height * k) / 2));
    Object.assign(pv.frame.style, { width: size.width + 'px', height: size.height + 'px', transform: `scale(${k})` });
    Object.assign(pv.holder.style, { left: x + 'px', top: y + 'px', width: Math.ceil(size.width * k) + 'px', height: Math.ceil(size.height * k) + 'px' });
    // the overlay draws at theme.scale (see sized() in overlay.js); mirror its grid
    const s = t.scale || 1;
    const u = t.keySize * s;
    const g = t.gap * s;
    const inset = GKLayout.build(lay, Object.assign({}, t, { keySize: u, gap: g })).inset;
    geo = { k, s, u, g, t, EU: u * k, EG: g * k, PADX: (GKLayout.PAD * s + inset.x) * k, PADY: (GKLayout.PAD * s + inset.y) * k };
    Object.assign(pv.layer.style, { left: x + 'px', top: y + 'px', width: Math.max(0, W - x) + 'px', height: Math.max(0, H - y) + 'px' });
    if (!dragging) renderLayer();
  }

  // Not editing: hover outlines; a click opens the settings for that part.
  function renderLayer() {
    const L = pv.layer;
    L.textContent = '';
    L.className = 'layer' + (ui.editing ? ' editing' : '');
    L.onpointerdown = L.onkeydown = null;
    L.style.backgroundImage = '';
    if (!geo || !document.body.classList.contains('cz')) return;
    const lay = prof().layout;
    if (ui.editing) return renderEditor(L, lay);
    const b = GKLayout.build(lay, Object.assign({}, geo.t, { keySize: geo.u, gap: geo.g }));
    const off = GKLayout.PAD * geo.s;
    const box = (r, cls, title, onclick) => {
      const e = h('div', { class: 'hit ' + cls, title, onclick });
      Object.assign(e.style, { left: (off + r.x) * geo.k + 'px', top: (off + r.y) * geo.k + 'px', width: r.w * geo.k + 'px', height: r.h * geo.k + 'px' });
      L.append(e);
    };
    if (b.plate) box(b.plate, 'board', 'Board', () => openSection('keys'));
    if (b.panel) box(b.panel, 'mouse', 'Mouse', () => openSection('mouse'));
    let n = 0;
    for (const it of b.items) {
      if (it.kind !== 'key') continue;
      const i = n++;
      box(it, 'key', it.label || it.codes.join(' '), () => {
        pick([i]);
        openSection('layout');
      });
    }
  }

  // Under the picture: backdrop, undo/redo, compare, zoom, edit layout.
  const BACKDROPS = [['bright', 'Bright game'], ['dark', 'Dark game'], ['light', 'Light'], ['clear', 'Transparent']];
  function setBackdrop(id) {
    if (id === 'image' && !store.get('bdImage', '')) id = 'bright';
    ui.backdrop = id;
    store.set('backdrop', id);
    const img = store.get('bdImage', '');
    document.documentElement.style.setProperty('--bd-img', img ? `url("${img}")` : 'none');
    if (img && id === 'image') {
      const i = new Image();
      i.onload = () => { shot = i; if (cfg) relight(); };
      i.src = img;
    }
    if (pv.root.className !== 'stage bd-' + id && !still.matches) {
      const old = h('div', { class: 'bdfade ' + pv.root.className.replace('stage ', '') }); // the last backdrop fades away
      pv.root.prepend(old);
      old.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' }).onfinish = () => old.remove();
    }
    pv.root.className = 'stage bd-' + id;
    const bar = $('#backdrops');
    bar.textContent = '';
    for (const [b, name] of BACKDROPS.concat(img ? [['image', 'Your screenshot']] : [])) {
      bar.append(h('button', { class: `bd b-${b}` + (b === id ? ' sel' : ''), title: name, 'aria-label': name, onclick: () => setBackdrop(b) }));
    }
    bar.append(h('button', { class: 'icon add', title: 'Use a screenshot', 'aria-label': 'Use a screenshot', onclick: () => $('#bdFile').click() }, icon('add')));
    if (!cfg) return;
    relight();
    if (tab === 'customise') fillPanel();
  }
  // A screenshot stays on this PC: scaled down and kept in the settings window's storage.
  $('#bdFile').onchange = (e) => {
    const f = e.target.files[0];
    e.target.value = '';
    if (!f) return;
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, 1600 / img.width);
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * k);
      c.height = Math.round(img.height * k);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(img.src);
      if (!store.set('bdImage', c.toDataURL('image/jpeg', 0.85))) return toast('That image is too large');
      setBackdrop('image');
    };
    img.onerror = () => toast('Not an image');
    img.src = URL.createObjectURL(f);
  };

  function setZoom(z) {
    if (ui.zoom !== z && !still.matches) {
      pv.holder.classList.add('glide'); // only here: following a slider must be instant
      setTimeout(() => pv.holder.classList.remove('glide'), 320);
    }
    ui.zoom = z;
    const old = $('#zoomSeg');
    const next = seg([['fit', 'Fit'], ['100', '100%']], z, setZoom);
    next.id = 'zoomSeg';
    old.replaceWith(next);
    updatePreview();
  }

  function setEditing(on) {
    ui.editing = on;
    $('#editBtn').textContent = on ? 'Done' : 'Edit layout';
    if (on) ui.section = 'layout';
    else pick([]);
    render();
    if (on) pv.layer.focus({ preventScroll: true });
  }

  (function stageBar() {
    const cmp = $('#compareBtn');
    const on = () => showLook(themeFor(prof().theme, {}), null);
    cmp.onpointerdown = (e) => {
      cmp.setPointerCapture(e.pointerId);
      on();
    };
    cmp.onpointerup = cmp.onlostpointercapture = clearLook;
    cmp.onkeydown = (e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && on();
    cmp.onkeyup = clearLook;
    $('#editBtn').onclick = () => setEditing(!ui.editing);
    $('#undoBtn').onclick = () => undoRedo(undo, redo);
    $('#redoBtn').onclick = () => undoRedo(redo, undo);
    $('#drawerBtn').onclick = () => document.body.classList.toggle('drawer');
    // narrow window: touching the stage puts the drawer away
    pv.root.addEventListener('pointerdown', (e) => !e.target.closest('#drawerBtn') && document.body.classList.remove('drawer'), true);
    setZoom(ui.zoom);
    setBackdrop(ui.backdrop);
  })();

  function render() {
    if (!cfg) return;
    const cz = tab === 'customise' && !cfg.welcome;
    document.body.classList.toggle('cz', cz);
    document.body.classList.toggle('first', Boolean(cfg.welcome));
    if (!cz) {
      main.textContent = '';
      if (cfg.welcome) return renderWelcome();
      return ({ setup: renderSetup, advanced: renderAdvanced })[tab]();
    }
    renderPanel();
    updatePreview();
  }

  const SNAP = 0.25;
  const snapTo = (v) => Math.round(v / SNAP) * SNAP;
  const pos = (v, pad) => pad + v * (geo.EU + geo.EG);
  const span = (v) => v * geo.EU + Math.max(0, v - 1) * geo.EG;

  // Editing: dashed boxes exactly over the keys of the preview, on a ¼-key grid.
  function renderEditor(editor, L) {
    if (pickedKeys().some((i) => !L.keys[i])) pick([]);
    const chosen = new Set(pickedKeys());
    editor.tabIndex = 0;
    const step = (geo.EU + geo.EG) * SNAP;
    editor.style.backgroundImage = 'linear-gradient(rgba(255, 255, 255, 0.08) 1px, transparent 1px), linear-gradient(90deg, rgba(255, 255, 255, 0.08) 1px, transparent 1px)';
    editor.style.backgroundSize = `${step}px ${step}px`;
    editor.style.backgroundPosition = `${geo.PADX}px ${geo.PADY}px`;
    L.keys.forEach((k, i) => {
      const e = h('div', { class: 'ek' + (k.combo ? ' combo' : '') + (chosen.has(i) ? ' sel' : ''), title: k.label }, h('div', { class: 'h' }));
      place(e, k);
      e.dataset.i = i;
      editor.append(e);
    });
    if (L.mouse.show) {
      const m = L.mouse;
      const e = h('div', { class: 'ek mouse' + (sel && sel.kind === 'mouse' ? ' sel' : ''), title: 'Mouse' }, h('div', { class: 'h' }));
      place(e, m);
      e.dataset.mouse = '1';
      editor.append(e);
    }
    editor.onpointerdown = (e) => startDrag(e, editor);
    editor.onkeydown = (e) => editorKeys(e);
  }

  // Rename on the preview: Enter or clicking away keeps it, Esc cancels.
  function rename(editor, el, i) {
    const k = prof().layout.keys[i];
    const input = h('input', { class: 'rename', value: k.label, 'aria-label': 'Label' });
    for (const p of ['left', 'top', 'width', 'height']) input.style[p] = el.style[p];
    let done = false;
    const finish = (keep) => {
      if (done) return;
      done = true;
      if (keep && input.value !== k.label) edit(() => (k.label = input.value), { now: true, rerender: true });
      else render();
      editor.focus();
    };
    input.onpointerdown = (e) => e.stopPropagation();
    input.onkeydown = (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') finish(true);
      if (e.key === 'Escape') finish(false);
    };
    input.onblur = () => finish(true);
    editor.append(input);
    input.focus();
    input.select();
  }

  function useTemplate(v) {
    if (!v) return;
    const tpl = v === 'default' ? { name: 'Default', layout: S.defaultLayout } : S.templates[+v];
    snapshot(true);
    pick([]);
    edit(() => (prof().layout = clone(tpl.layout)), { now: true, rerender: true, noUndo: true });
    dip();
    toast(`Layout: ${tpl.name}`, true);
  }

  function secLayout() {
    const templates = [['', 'Start from…'], ['default', 'Default']].concat(S.templates.map((t, i) => [String(i), t.name]));
    const tpl = h('select', { class: 'grow', 'aria-label': 'Start from a layout' }, templates.map(([v, t]) => h('option', { value: v, text: t })));
    tpl.onchange = () => useTemplate(tpl.value);
    const chosen = pickedKeys();
    return [
      card('Layout',
        h('div', { class: 'row', 'data-k': 'edit layout move resize keys' },
          h('button', { class: 'grow', text: ui.editing ? 'Done editing' : 'Edit layout', onclick: () => setEditing(!ui.editing) })),
        h('div', { class: 'row', 'data-k': 'start from template layout' }, tpl),
        ui.editing ? h('div', { class: 'btns', 'data-k': 'add key combo duplicate delete' },
          h('button', { text: '+ Key', onclick: addKey }),
          h('button', { text: '+ Combo', onclick: addCombo }),
          h('button', { text: 'Duplicate', disabled: !chosen.length, onclick: duplicateKey })) : null),
      inspector()
    ];
  }

  function place(e, k) {
    e.style.left = pos(k.x, geo.PADX) + 'px';
    e.style.top = pos(k.y, geo.PADY) + 'px';
    e.style.width = span(k.w) + 'px';
    e.style.height = span(k.h) + 'px';
  }

  function targetOf(el) {
    const L = prof().layout;
    if (el.dataset.mouse) return { kind: 'mouse', obj: L.mouse };
    return { kind: 'key', i: +el.dataset.i, obj: L.keys[+el.dataset.i] };
  }

  let lastDown = {};
  function startDrag(e, editor) {
    const el = e.target.closest('.ek');
    if (!el) return marquee(e, editor);
    const t = targetOf(el);
    const resizing = e.target.classList.contains('h');
    const L = prof().layout;
    // Double-click renames. Counted here: the first click re-renders the key, so no dblclick fires.
    const now = performance.now();
    if (t.kind === 'key' && !resizing && lastDown.i === t.i && now - lastDown.t < 450) {
      lastDown = {};
      e.preventDefault();
      return rename(editor, el, t.i);
    }
    lastDown = { i: t.i, t: now };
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
      const du = (ev.clientX - start.x) / (geo.EU + geo.EG);
      const dv = (ev.clientY - start.y) / (geo.EU + geo.EG);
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
        if (t.kind === 'mouse') t.obj.size = 'manual'; // dragging the corner takes over from auto size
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
      pv.layer.focus({ preventScroll: true });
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
    const at = (v, pad) => pos(v, pad) - geo.EG / 2;
    for (const x of xs) editor.append(h('div', { class: 'guide v', style: `left:${at(x, geo.PADX)}px` }));
    for (const y of ys) editor.append(h('div', { class: 'guide h', style: `top:${at(y, geo.PADY)}px` }));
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
      pv.layer.focus({ preventScroll: true });
    };
  }

  function editorKeys(e) {
    if (/INPUT|SELECT/.test(document.activeElement.tagName)) return;
    const ctrl = e.ctrlKey || e.metaKey;
    const L = prof().layout;
    if (ctrl && (e.key === 'a' || e.key === 'A')) {
      e.preventDefault();
      pick(L.keys.map((k, i) => i));
      render();
      pv.layer.focus({ preventScroll: true });
      return;
    }
    if (e.key === 'Escape') {
      if (!sel) return setEditing(false);
      pick([]);
      render();
      pv.layer.focus({ preventScroll: true });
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
      pv.layer.focus({ preventScroll: true });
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
    hideToast();
    if (!name) toast('No key pressed');
    return name;
  }

  // Punctuation keys read as they do in the user's keyboard layout.
  const keyLabel = (name) => (S.status.keyLabels || {})[name] || GKKeys.defaultLabel(name);

  // Each press adds a key, side by side on a new row; Esc ends.
  async function addKey() {
    const y = nextRow();
    for (let x = 0; ; x++) {
      const name = await capture('Press keys to add · Esc to finish');
      if (!name || name === 'escape') return;
      edit(() => {
        const keys = prof().layout.keys;
        keys.push({ label: keyLabel(name), codes: [name], x, y, w: 1, h: 1, combo: false });
        pick([keys.length - 1]);
      }, { now: true, rerender: true });
    }
  }

  async function addCombo() {
    const a = await capture('Combo: press the first key…');
    if (!a) return;
    await new Promise((r) => setTimeout(r, 250));
    const b = await capture('Combo: now press the second key…');
    if (!b) return;
    edit(() => {
      const keys = prof().layout.keys;
      keys.push({ label: `${keyLabel(a)}+${keyLabel(b)}`, codes: [a, b], x: 0, y: nextRow(), w: 2, h: 1, combo: true });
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
    if (!gone.length) return;
    edit(() => {
      for (const i of gone) prof().layout.keys.splice(i, 1);
      pick([]);
    }, { now: true, rerender: true });
    toast(gone.length > 1 ? `${gone.length} keys deleted` : 'Key deleted', true);
  }

  function inspector() {
    const L = prof().layout;
    if (!sel) return null;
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
      h('button', { text: '×', title: 'Remove', 'aria-label': 'Remove', disabled: k.codes.length <= 1, onclick: () => edit(() => k.codes.splice(ci, 1), { now: true, rerender: true }) }))));
    const codeInput = h('input', { placeholder: 'key name', list: 'keyNames', class: 'grow' });
    codeInput.setAttribute('list', 'keyNames');
    const addCode = (name) => {
      name = String(name || '').trim().toLowerCase();
      if (!name || k.codes.includes(name)) return;
      edit(() => {
        const wasDefault = !k.label || k.label === keyLabel(k.codes[0]);
        k.codes.push(name);
        if (wasDefault && k.codes.length === 1) k.label = keyLabel(name);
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
      keyColorRow(k),
      toggle('Combo', () => k.combo, (v) => (k.combo = v), { rerender: true }),
      sizeInputs(k),
      h('div', { class: 'row end' }, h('button', { class: 'danger', text: 'Delete key', onclick: deleteKey })));
  }

  function keyColorRow(k) {
    const set = (c) => edit(() => (c ? (k.color = c) : delete k.color), { now: true, rerender: true });
    const dots = ACCENTS.map((c) => h('button', { class: 'dot' + (k.color === c ? ' sel' : ''), title: c, style: `--c:${c}`, onclick: () => set(c) }));
    const custom = h('button', { class: 'dot custom', title: 'Custom', onclick: () => GKPicker.open(custom, k.color || '#ffffff', (v) => set(GKPicker.hex(GKPicker.parse(v)))) });
    const theme = h('button', { class: 'dot theme' + (k.color ? '' : ' sel'), title: 'Theme', 'aria-label': 'Theme colour', onclick: () => set(null) });
    return h('div', { class: 'row dotrow', 'data-k': 'pressed colour color key' }, h('label', { text: 'Pressed colour' }), h('div', { class: 'dots' }, theme, dots, custom));
  }

  function sizeInputs(obj) {
    const f = (key, min) => {
      const i = h('input', { type: 'number', step: SNAP, min, value: obj[key] });
      i.onchange = () => edit(() => (obj[key] = Math.max(min, +i.value || min)), { now: true, rerender: true });
      return h('label', {}, key.toUpperCase(), i);
    };
    return h('div', { class: 'grid4' }, f('x', 0), f('y', 0), f('w', 0.25), f('h', 0.25));
  }

  // Theme tile: your own layout drawn small in the theme's colours, one key pressed.
  // A layout drawn small in a theme's colours, the first key pressed.
  let svgId = 0; // clip ids are document-wide
  function miniBoard(layout, th, maxW = 128, maxH = 58) {
    const c = th.colors;
    const unit = 40;
    const b = GKLayout.build(layout, Object.assign({}, th, { keySize: unit, gap: (th.gap / th.keySize) * unit }));
    const k = Math.min(maxW / b.width, maxH / b.height);
    const px = (v) => (v * k).toFixed(1) + 'px';
    const r = th.cap === 'pill' ? '999px' : px(((th.radius ?? 10) / th.keySize) * unit);
    const prev = h('div', { class: 'tprev', style: `width:${px(b.width)};height:${px(b.height)}` });
    const add = (o, style) => {
      const e = h('i');
      e.style.cssText = `left:${px(o.x)};top:${px(o.y)};width:${px(o.w)};height:${px(o.h)};` + style;
      prev.append(e);
    };
    if (b.plate) add(b.plate, `border-radius:${px(b.plate.r)};background:${th.plate === 'frame' ? 'transparent' : c.plate || 'rgba(20,24,32,.5)'};border-color:${c.plateBorder || c.idleBorder}`);
    // the mouse as one SVG in layout px (its shell and parts are paths)
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('viewBox', `0 0 ${b.width} ${b.height}`);
    svg.setAttribute('class', 'tmouse');
    const sv = (tag, attrs, parent = svg) => {
      const e = document.createElementNS(NS, tag);
      for (const a in attrs) e.setAttribute(a, attrs[a]);
      parent.append(e);
      return e;
    };
    const line = { stroke: c.idleBorder, 'stroke-width': 1.2, 'vector-effect': 'non-scaling-stroke' };
    if (b.panel && b.panel.body) sv('path', Object.assign({ d: b.panel.body, transform: `translate(${b.panel.x} ${b.panel.y})`, fill: c.panel }, line));
    b.items.forEach((it, n) => {
      if (it.kind !== 'mbtn' && it.kind !== 'scroll' && it.kind !== 'deco') return;
      const rr = it.radius === '999px' ? Math.min(it.w, it.h) / 2 : parseFloat(it.radius) || 3;
      const g = sv('g', { transform: `translate(${it.x} ${it.y})` });
      if (it.clip) sv('path', { d: it.clip }, sv('clipPath', { id: `mcp${n}-${svgId}` }, g));
      sv('rect', Object.assign({ width: it.w, height: it.h, rx: rr, fill: c.idle }, line, it.clip ? { 'clip-path': `url(#mcp${n}-${svgId})` } : {}), g);
    });
    svgId++;
    prev.append(svg);
    let first = true;
    for (const it of b.items) {
      if (it.kind !== 'key') continue;
      const on = first && it.kind === 'key';
      if (it.kind === 'key') first = false;
      add(it, `border-radius:${r};background:${on ? c.pressed : c.idle};border-color:${on ? c.pressedBorder : c.idleBorder}` +
        (th.cap === 'keycap' && !on ? `;box-shadow:0 ${px(2.5)} 0 ${c.idleBorder}` : ''));
    }
    return prev;
  }

  // A card: the overlay in this theme, its name and one detail (more of it under the mouse).
  function pictureTile({ title, look, layout, selected, detail, more, profile, onPick }, ...extra) {
    const tile = h('button', { class: 'tile' + (selected ? ' sel' : ''), title, onclick: onPick },
      h('div', { class: 'halo', style: `--c:${GKPicker.hex(GKPicker.parse(look.colors.pressed) || { r: 255, g: 255, b: 255 })}` }),
      h('div', { class: 'tpic' }, h('div', { class: 'mini tm bd-' + ui.backdrop }, miniBoard(layout, look, 142, 70))),
      h('div', { class: 'tline' }, h('span', { class: 'tname', text: title }), h('span', { class: 'tmore' }, h('i', { text: detail }), more ? h('b', { text: more }) : null)),
      h('span', { class: 'tick' }, icon('check')), ...extra);
    tile.look = look;
    // hover: the big preview shows this one until the pointer leaves
    tile.onmouseenter = () => showLook(look, profile || null);
    tile.onmouseleave = clearLook;
    return tile;
  }

  const CAPS = { glass: 'Glass', pill: 'Pill', keycap: '3D' };
  const nameOf = (v) => v[0].toUpperCase() + v.slice(1);
  function themeTile(id, th, selected, onPick) {
    const fav = ui.favs.has(id);
    const flip = (e) => {
      e.stopPropagation();
      e.preventDefault();
      fav ? ui.favs.delete(id) : ui.favs.add(id);
      store.set('favs', [...ui.favs]);
      fillPanel();
    };
    const label = fav ? 'Unpin' : 'Pin to the top';
    const star = h('span', { class: 'star' + (fav ? ' on' : ''), role: 'button', tabIndex: 0, title: label, 'aria-label': label, onclick: flip, onkeydown: (e) => (e.key === 'Enter' || e.key === ' ') && flip(e) }, icon('star'));
    const cap = CAPS[th.cap] || 'Glass';
    return pictureTile({ title: th.name || id, look: themeFor(id, keptOverrides()), layout: prof().layout, selected, detail: fav ? 'Pinned' : cap, more: nameOf(th.effect || 'glow'), onPick }, star);
  }

  // A Look: a bundled layout, theme and mouse placement in one pick.
  function lookProfile(look) {
    const tpl = look.layout === 'Default' ? { layout: S.defaultLayout } : S.templates.find((t) => t.name === look.layout);
    if (!tpl) return null;
    const layout = clone(tpl.layout);
    layout.mouse.show = look.mouse !== 'none';
    if (layout.mouse.show) GKLayout.placeMouse(layout, look.mouse);
    return Object.assign({}, prof(), { theme: look.theme, themeOverrides: keptOverrides(), layout });
  }

  function useLook(look) {
    const next = lookProfile(look);
    snapshot(true);
    pick([]);
    edit(() => Object.assign(prof(), { theme: next.theme, themeOverrides: next.themeOverrides, layout: next.layout }), { now: true, rerender: true, noUndo: true });
    dip();
    toast(`Look: ${look.name}`, true);
  }

  function lookGallery(onPick) {
    const p = prof();
    return h('div', { class: 'gallery', 'data-k': 'looks preset layout theme' }, (S.looks || []).map((look) => {
      const lp = lookProfile(look);
      if (!lp || !S.themes[look.theme]) return null;
      const on = p.theme === look.theme && JSON.stringify(p.layout) === JSON.stringify(lp.layout);
      const look1 = themeFor(look.theme, lp.themeOverrides);
      return pictureTile({ title: look.name, look: look1, layout: lp.layout, selected: on, detail: `${lp.layout.keys.length} keys`, profile: lp, onPick: () => (onPick || useLook)(look) });
    }));
  }

  function secLooks() {
    return [lookGallery()];
  }

  // Picking a theme keeps the see-through level and size; the rest of the old theme's tweaks go.
  function keptOverrides() {
    const o = prof().themeOverrides || {};
    const kept = {};
    for (const k of ['fill', 'scale']) if (o[k] !== undefined) kept[k] = o[k];
    return kept;
  }

  function themeGallery() {
    const p = prof();
    const current = S.themes[p.theme] ? p.theme : S.defaultTheme;
    const rank = (id) => (ui.favs.has(id) ? 0 : id === S.defaultTheme ? 1 : 2);
    const entries = Object.entries(S.themes).filter(([id, th]) => !th.retired || id === current).sort(([a, x], [b, y]) => rank(a) - rank(b) || String(x.name || a).localeCompare(String(y.name || b)));
    return h('div', { class: 'gallery', 'data-k': 'theme themes look favourite' }, entries.map(([id, th]) => themeTile(id, th, id === current, () => {
      if (id === current) return;
      edit(() => {
        p.theme = id;
        p.themeOverrides = keptOverrides();
      }, { now: true, rerender: true });
      dip();
    })));
  }

  function seeThrough() {
    const p = prof();
    const t = resolvedTheme();
    return slider('See-through', () => Math.round((1 - (t.fill ?? 1)) * 100), (v) => {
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
      toast(`Saved "${name}"`, false, true);
    } catch (err) {
      toast('Could not save the theme');
    }
  }

  // ---- Panel sections. adv: Advanced mode (or a search) shows every control.
  const o = () => (prof().themeOverrides = prof().themeOverrides || {});
  const setO = (k) => (v) => (o()[k] = v);
  const setC = (k) => (v) => {
    o().colors = Object.assign({}, o().colors, { [k]: v });
  };

  // Key tint: one pick for the resting keys (fill, edge, label, mouse body).
  const TINTS = [['#ffffff', 'Clear'], ['#0b0d12', 'Smoke'], ['#9fb3c8', 'Steel'], ['#cfe8ff', 'Ice'], ['#f2dcc0', 'Sand'], ['#c8e6c9', 'Sage'], ['#f6c7d4', 'Blush']];
  function tintColors(css) {
    const c = GKPicker.parse(css);
    const lum = (0.2126 * c.r + 0.7152 * c.g + 0.0722 * c.b) / 255;
    const rgba = (a) => `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${a})`;
    const light = GKPicker.hex({ r: c.r + (255 - c.r) * 0.8, g: c.g + (255 - c.g) * 0.8, b: c.b + (255 - c.b) * 0.8 });
    return lum < 0.3
      ? { idle: rgba(0.62), idleBorder: 'rgba(255, 255, 255, 0.16)', idleText: '#e9edf3', panel: rgba(0.55) }
      : { idle: rgba(0.16), idleBorder: rgba(0.42), idleText: light, panel: rgba(0.12) };
  }
  function tintRow(p) {
    const cur = (p.themeOverrides && p.themeOverrides.colors && p.themeOverrides.colors.idle) || '';
    const apply = (css) => edit(() => (o().colors = Object.assign({}, o().colors, tintColors(css))), { now: true, rerender: true });
    const dots = TINTS.map(([c, name]) => h('button', { class: 'dot' + (cur === tintColors(c).idle ? ' sel' : ''), title: name, 'aria-label': name, style: `--c:${c}`, onclick: () => apply(c) }));
    const custom = h('button', { class: 'dot custom', title: 'Custom', 'aria-label': 'Custom tint', onclick: () => GKPicker.open(custom, '#ffffff', (v) => edit(() => (o().colors = Object.assign({}, o().colors, tintColors(v))))) });
    return h('div', { class: 'row dotrow', 'data-k': 'key tint colour color keys', title: 'Resting keys, edges and labels' }, h('label', { text: 'Key tint' }), h('div', { class: 'dots' }, dots, custom));
  }

  const SIZES = [['0.75', 'S'], ['1', 'M'], ['1.3', 'L'], ['1.6', 'XL']];
  function sizeRow(t) {
    const cur = SIZES.find(([v]) => Math.abs(+v - (t.scale || 1)) < 0.01);
    return h('div', { class: 'row', 'data-k': 'size scale bigger smaller' }, h('label', { text: 'Size' }),
      seg(SIZES, cur ? cur[0] : null, (v) => edit(() => setO('scale')(+v), { now: true, rerender: true })));
  }

  function resetTheme() {
    snapshot(true);
    edit(() => (prof().themeOverrides = {}), { now: true, rerender: true, noUndo: true });
    toast('Back to the theme', true);
  }

  function secTheme(adv) {
    const p = prof();
    const t = resolvedTheme();
    return [
      card(null,
        accentRow(p),
        tintRow(p),
        sizeRow(t),
        seeThrough(),
        slider('Focus', () => Math.round((t.idleKeys ?? 1) * 100), (v) => setO('idleKeys')(v / 100), 10, 100, 1),
        adv ? slider('Key size', () => t.keySize, setO('keySize'), 24, 120, 1) : null,
        adv ? slider('Opacity', () => t.opacity, setO('opacity'), 0.05, 1, 0.01) : null,
        h('div', { class: 'row end', 'data-k': 'save theme reset' },
          h('button', { text: 'Reset to theme', disabled: !Object.keys(p.themeOverrides || {}).length, onclick: resetTheme }),
          h('button', { text: 'Save as theme…', onclick: saveAsTheme }))),
      themeGallery(),
      adv ? card('Colours', h('div', { class: 'cgrid' },
        colorRow('Key', () => t.colors.idle, setC('idle')),
        colorRow('Pressed', () => t.colors.pressed, setC('pressed')),
        colorRow('Key border', () => t.colors.idleBorder, setC('idleBorder')),
        colorRow('Pressed border', () => t.colors.pressedBorder, setC('pressedBorder')),
        colorRow('Text', () => t.colors.idleText, setC('idleText')),
        colorRow('Pressed text', () => t.colors.pressedText, setC('pressedText')),
        colorRow('Board', () => t.colors.plate || 'transparent', setC('plate')),
        colorRow('Board edge', () => t.colors.plateBorder || 'transparent', setC('plateBorder')),
        colorRow('Mouse body', () => t.colors.panel, setC('panel')),
        colorRow('Glow', () => t.colors.glow, setC('glow')),
        colorRow('Movement ring', () => t.colors.ring, setC('ring')),
        colorRow('Indicator', () => t.colors.indicator, setC('indicator')))) : null
    ];
  }

  function secKeys(adv) {
    const p = prof();
    const t = resolvedTheme();
    const segRow = (label, opts, value, key, tip) => h('div', { class: 'row', 'data-k': (label + ' ' + (tip || '')).toLowerCase(), title: tip },
      h('label', { text: label }), seg(opts, value, (v) => edit(() => setO(key)(v), { now: true, rerender: true })));
    return [
      card('Keys',
        segRow('Style', [['glass', 'Glass'], ['pill', 'Pill'], ['keycap', '3D']], t.cap || 'glass', 'cap', 'Key shape'),
        segRow('Board', [['none', 'None'], ['glass', 'Glass'], ['frame', 'Frame'], ['solid', 'Solid']], t.plate || 'none', 'plate', 'Panel behind the keys'),
        t.plate && t.plate !== 'none' ? segRow('Board shape', [['rounded', 'Round'], ['pill', 'Pill'], ['chamfered', 'Cut'], ['floating', 'Float']], t.board || 'rounded', 'board', 'Cut corners or lifted with a shadow') : null,
        segRow('Label', [['center', 'Centre'], ['corner', 'Corner']], t.labelPos || 'center', 'labelPos', 'Where the text sits on the key'),
        segRow('Case', [['asis', 'Aa'], ['upper', 'AA'], ['lower', 'aa']], t.labelCase || 'asis', 'labelCase', 'As typed, UPPER or lower'),
        select('Press effect', [['glow', 'Glow'], ['sink', 'Sink'], ['pop', 'Pop'], ['lift', 'Lift'], ['ripple', 'Ripple'], ['fill', 'Fill'], ['flash', 'Flash']], () => t.effect || 'glow', setO('effect')),
        select('Font', fontOptions(t.font), () => t.font, setO('font')),
        toggle('Icons', () => t.icons !== false, setO('icons'))),
      imageCard(p, adv),
      adv ? card('Shape',
        slider('Gap', () => t.gap, setO('gap'), 0, 24, 1),
        slider('Roundness', () => t.radius, setO('radius'), 0, 40, 1),
        slider('Border', () => t.borderWidth, setO('borderWidth'), 0, 4, 0.25)) : null,
      adv ? card('Text',
        slider('Label size', () => t.fontSize, setO('fontSize'), 0.1, 0.5, 0.01),
        slider('Weight', () => t.fontWeight, setO('fontWeight'), 100, 900, 50),
        toggle('Label shadow', () => t.textShadow !== 'none' && Boolean(t.textShadow), (v) => setO('textShadow')(v ? '0 1px 3px rgba(0, 0, 0, 0.55)' : 'none')),
        toggle('Combo caption', () => p.layout.caption, (v) => (p.layout.caption = v))) : null,
      adv ? card('Blur',
        toggle('Background blur', () => t.blur, setO('blur'), { rerender: true }),
        t.blur ? slider('Blur amount', () => t.blurPx, setO('blurPx'), 0, 30, 1) : null) : null
    ];
  }

  // Your own image on the overlay: behind the keys, inside them, or only while pressed.
  function imageCard(p, adv) {
    const b = p.background || (p.background = { image: '', show: 'board', mouse: true, fit: 'cover', x: 50, y: 50, opacity: 1, blur: 0, dim: 0 });
    const segRow = (label, opts, value, pickFn) => h('div', { class: 'row', 'data-k': ('image ' + label).toLowerCase() }, h('label', { text: label }), seg(opts, value, pickFn));
    const pick = async () => {
      const r = await gk.pickImage();
      if (!r) return;
      if (r.error) return toast(r.error);
      edit(() => (b.image = r.name), { now: true, rerender: true });
    };
    const has = Boolean(b.image);
    return card('Image',
      h('div', { class: 'row', 'data-k': 'image picture background photo' }, h('label', { text: 'Image' }),
        h('div', { class: 'imgbtns' },
          h('button', { text: has ? 'Change…' : 'Choose…', onclick: pick }),
          has ? h('button', { text: 'Remove', onclick: () => edit(() => (b.image = ''), { now: true, rerender: true }) }) : null)),
      has ? segRow('Show', [['board', 'Board'], ['keys', 'In keys'], ['pressed', 'On press']], b.show, (v) => edit(() => (b.show = v), { now: true, rerender: true })) : null,
      has && b.show !== 'board' ? toggle('Mouse too', () => b.mouse, (v) => (b.mouse = v)) : null,
      has ? segRow('Fit', [['cover', 'Fill'], ['contain', 'Whole']], b.fit, (v) => edit(() => (b.fit = v), { now: true, rerender: true })) : null,
      has ? slider('Opacity', () => b.opacity, (v) => (b.opacity = v), 0, 1, 0.05) : null,
      has ? slider('Blur', () => b.blur, (v) => (b.blur = v), 0, 30, 1) : null,
      has ? slider('Dim', () => b.dim, (v) => (b.dim = v), 0, 0.9, 0.05) : null,
      has && adv ? slider('Focus left–right', () => b.x, (v) => (b.x = v), 0, 100, 1) : null,
      has && adv ? slider('Focus top–bottom', () => b.y, (v) => (b.y = v), 0, 100, 1) : null);
  }

  // Mouse styles as small drawings in the current theme's colours.
  const MOUSE_STYLES = [['mouse', 'Classic'], ['pro', 'Pro'], ['contour', 'Contour'], ['panel', 'Panel']];
  function mouseStyles(m) {
    const t = resolvedTheme();
    const tiles = MOUSE_STYLES.map(([id, name]) => {
      const one = { keys: [], mouse: Object.assign(clone(m), { shape: id, x: 0, y: 0, w: 3 * GKLayout.MOUSE_RATIO[id], h: 3, movement: Object.assign({}, m.movement, { show: false }) }) };
      return h('button', { class: 'mstyle' + (m.shape === id ? ' sel' : ''), title: name, onclick: () => edit(() => (m.shape = id), { now: true, rerender: true }) },
        h('div', { class: 'mini tm bd-' + ui.backdrop }, miniBoard(one, Object.assign({}, t, { plate: 'none' }))), h('span', { text: name }));
    });
    return h('div', { class: 'row dotrow', 'data-k': 'style shape mouse classic pro contour panel' }, h('label', { text: 'Style' }), h('div', { class: 'mstyles' }, tiles));
  }

  function secMouse(adv) {
    const m = prof().layout.mouse;
    const mv = m.movement;
    const b = m.buttons;
    const segRow = (label, opts, value, pickFn, tip) => h('div', { class: 'row', 'data-k': (label + ' ' + (tip || '')).toLowerCase(), title: tip }, h('label', { text: label }), seg(opts, value, pickFn));
    return [
      card('Mouse',
        toggle('Show mouse', () => m.show, (v) => (m.show = v), { rerender: true }),
        m.show ? segRow('Place', [['left', 'Left'], ['right', 'Right'], ['below', 'Below']], GKLayout.mouseSide(prof().layout), (v) => edit(() => GKLayout.placeMouse(prof().layout, v), { now: true, rerender: true }), 'Next to the keys') : null,
        m.show ? mouseStyles(m) : null,
        m.show ? toggle('Side buttons', () => b.side, (v) => (b.side = v)) : null,
        m.show ? toggle('Labels', () => m.labels ?? m.shape === 'panel', (v) => (m.labels = v)) : null,
        m.show ? segRow('Click', [['keys', 'Same as keys'], ['seam', 'Seam glow']], m.click || 'keys', (v) => edit(() => (m.click = v), { now: true, rerender: true }), 'Click effect') : null,
        m.show ? segRow('Size', [['auto', 'Fit keys'], ['manual', 'Manual']], m.size || 'auto', (v) => edit(() => (m.size = v), { now: true, rerender: true }), 'Drag the corner for manual') : null,
        m.show && adv ? toggle('M1 (left)', () => b.m1, (v) => (b.m1 = v)) : null,
        m.show && adv ? toggle('M2 (right)', () => b.m2, (v) => (b.m2 = v)) : null,
        m.show && adv ? toggle('Scroll / middle', () => b.scroll, (v) => (b.scroll = v)) : null,
        m.show && adv ? toggle('Scroll flash', () => m.wheel, (v) => (m.wheel = v)) : null,
        m.show && adv ? toggle('Click counters', () => m.counters, (v) => (m.counters = v)) : null),
      m.show ? card('Movement',
        toggle('Show', () => mv.show, (v) => (mv.show = v), { rerender: true }),
        mv.show ? segRow('Style', [['spring', 'Spring'], ['arrow', 'Arrow'], ['trail', 'Trail']], mv.style, (v) => edit(() => (mv.style = v), { now: true, rerender: true })) : null,
        mv.show ? slider('Sensitivity', () => mv.sensitivity, (v) => (mv.sensitivity = v), 0.1, 5, 0.05) : null,
        mv.show && adv ? slider('Curve', () => mv.curve, (v) => (mv.curve = v), 0.2, 1.5, 0.05) : null,
        mv.show && adv ? slider('Smoothing', () => mv.smoothingMs, (v) => (mv.smoothingMs = v), 0, 200, 1) : null,
        mv.show && adv ? slider('Snappiness', () => mv.stiffness, (v) => (mv.stiffness = v), 20, 2000, 10) : null,
        mv.show && adv ? slider('Settling', () => mv.damping, (v) => (mv.damping = v), 0.2, 2, 0.05) : null,
        mv.show && adv ? toggle('Bounce', () => mv.overshoot, (v) => (mv.overshoot = v)) : null,
        mv.show && adv && mv.style === 'trail' ? slider('Trail length (ms)', () => mv.trailMs, (v) => (mv.trailMs = v), 50, 1000, 10) : null,
        mv.show && adv ? h('div', { class: 'row end' }, h('button', { text: 'Reset movement', onclick: () => edit(() => {
          const d = S.defaultLayout.mouse.movement;
          for (const k of ['sensitivity', 'curve', 'smoothingMs', 'stiffness', 'damping', 'overshoot', 'trailMs']) mv[k] = d[k];
        }, { now: true, rerender: true }) })) : null) : null
    ];
  }

  const PRESETS = GKAnim.PRESETS;
  const ANIM_KEYS = Object.keys(PRESETS.smooth);

  // Switching preset drops the per-value tweaks but keeps the idle fade.
  function toPreset(p) {
    const a = prof().animation;
    for (const k of ANIM_KEYS) delete a[k];
    a.preset = p;
  }

  function secMotion(adv) {
    const a = prof().animation;
    const v = (k) => (a[k] !== undefined ? a[k] : PRESETS[a.preset][k]);
    const set = (k) => (x) => (a[k] = x);
    const custom = ANIM_KEYS.some((k) => a[k] !== undefined);
    return [
      card('Motion',
        h('div', { class: 'row dotrow', 'data-k': 'animation preset smooth snappy bouncy soft instant motion' }, h('label', { text: 'Feel' }),
          seg([['smooth', 'Smooth'], ['snappy', 'Snappy'], ['bouncy', 'Bouncy'], ['soft', 'Soft'], ['instant', 'Instant']], a.preset, (pr) => edit(() => toPreset(pr), { now: true, rerender: true })))),
      card('Depth',
        slider('Mouse lean', () => Math.round(v('lean') * 100), (x) => (a.lean = x / 100), 0, 200, 5),
        slider('Board tilt', () => Math.round(v('tilt') * 100), (x) => (a.tilt = x / 100), 0, 200, 5),
        adv ? select('Frame rate', [['60', 'Up to 60'], ['120', 'Up to 120'], ['0', 'Every refresh']], () => String(a.maxFps ?? 120), (x) => (a.maxFps = +x)) : null),
      card('Idle fade',
        slider('Fade after (s)', () => a.idleFadeSec || 0, set('idleFadeSec'), 0, 60, 1),
        adv ? slider('Faded opacity', () => a.idleOpacity ?? 0.25, set('idleOpacity'), 0, 1, 0.05) : null),
      adv ? card('Key press',
        slider('Fade in (ms)', () => v('attackMs'), set('attackMs'), 0, 300, 1),
        slider('Min hold (ms)', () => v('minHoldMs'), set('minHoldMs'), 0, 300, 1),
        slider('Release fade (ms)', () => v('releaseMs'), set('releaseMs'), 0, 1500, 5),
        select('Release easing', ['linear', 'easeOutQuad', 'easeOutCubic', 'easeOutQuart', 'easeOutExpo', 'easeInOutCubic'].map((e) => [e, e]), () => v('releaseEase'), set('releaseEase')),
        slider('Press scale', () => v('pressScale'), set('pressScale'), 0.8, 1, 0.005),
        slider('Spring stiffness', () => v('stiffness'), set('stiffness'), 0, 4000, 10),
        slider('Spring damping', () => v('damping'), set('damping'), 0.1, 2, 0.05),
        slider('Glow', () => v('glow'), set('glow'), 0, 1, 0.05),
        slider('Glow length (ms)', () => v('glowMs'), set('glowMs'), 0, 1500, 10),
        custom ? h('div', { class: 'row end' }, h('button', { text: 'Back to preset', onclick: () => edit(() => toPreset(a.preset), { now: true, rerender: true }) })) : null) : null
    ];
  }

  // ---- Panel: tabs, search, Simple/Advanced
  const SECTIONS = [['looks', 'Looks', secLooks], ['theme', 'Theme', secTheme], ['keys', 'Keys', secKeys], ['layout', 'Layout', secLayout], ['mouse', 'Mouse', secMouse], ['motion', 'Motion', secMotion]];

  function openSection(id) {
    if (tab !== 'customise') return;
    ui.section = id;
    ui.query = '';
    const q = main.querySelector('.search');
    if (q) q.value = '';
    document.body.classList.add('drawer');
    render();
  }

  function renderPanel() {
    if (main.querySelector('.ptop')) return fillPanel();
    main.textContent = '';
    const search = h('input', { class: 'search', type: 'search', placeholder: 'Find a setting', 'aria-label': 'Find a setting', spellcheck: false });
    search.oninput = () => {
      ui.query = search.value.trim().toLowerCase();
      fillPanel();
    };
    const tabs = h('div', { class: 'ptabs', role: 'tablist' }, SECTIONS.map(([id, name]) => h('button', { role: 'tab', 'data-s': id, text: name, onclick: () => openSection(id) })));
    main.append(h('div', { class: 'ptop' }, tabs, h('div', { class: 'row' }, h('div', { class: 'find' }, icon('search'), search), h('span', { id: 'modeSeg' }))), h('div', { class: 'pbody', id: 'pbody' }));
    fillPanel();
  }

  function fillPanel() {
    const body = $('#pbody');
    if (!body || !cfg) return;
    if (peek) clearLook(); // its tile is about to be replaced and won't see the pointer leave
    const keep = body.dataset.s === ui.section && !ui.query ? body.scrollTop : 0;
    // the control in use is rebuilt too: keep the keyboard on it
    const controls = () => [...body.querySelectorAll('button, input, select')];
    const at = body.dataset.s === ui.section ? controls().indexOf(document.activeElement) : -1;
    const fresh = body.dataset.s !== ui.section && !ui.query;
    const before = SECTIONS.findIndex(([id]) => id === body.dataset.s);
    const stood = fresh ? new Map() : spots(body);
    const chosen = body.querySelector('.tile.sel');
    const old = chosen && chosen.title;
    body.textContent = '';
    const was = fresh && main.querySelector('.ptabs button.on');
    const from = was && was.getBoundingClientRect();
    for (const b of main.querySelectorAll('.ptabs button')) {
      b.classList.toggle('on', !ui.query && b.dataset.s === ui.section);
      b.setAttribute('aria-selected', String(!ui.query && b.dataset.s === ui.section));
    }
    const mode = seg([['simple', 'Simple'], ['advanced', 'Advanced']], ui.mode, (v) => {
      ui.mode = v;
      store.set('mode', v);
      fillPanel();
    });
    mode.id = 'modeSeg';
    $('#modeSeg').replaceWith(mode);
    if (!ui.query) {
      const sec = SECTIONS.find(([id]) => id === ui.section) || SECTIONS[0];
      body.append(...sec[2](ui.mode === 'advanced').filter(Boolean));
      body.dataset.s = ui.section;
      body.scrollTop = keep;
      const c = at >= 0 && controls()[at];
      if (c) c.focus({ preventScroll: true });
      if (fresh) {
        glide(main.querySelector('.ptabs button.on'), from);
        enter(body, before < 0 ? 0 : SECTIONS.indexOf(sec) > before ? 70 : -70);
      } else {
        settle(body, stood);
        const now = body.querySelector('.tile.sel');
        if (old && now && now.title !== old && !still.matches) now.querySelector('.tick').animate([{ transform: 'scale(0)' }, { transform: 'scale(1.15)', offset: 0.6 }, { transform: 'scale(1)' }], { duration: 300, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' });
      }
      relight();
      return;
    }
    // search: every control of every section, filtered by its label (and hover tip)
    for (const [, name, fn] of SECTIONS) body.append(h('div', { class: 'shead', text: name }), ...fn(true).filter(Boolean));
    const q = ui.query;
    for (const e of body.querySelectorAll('[data-k]')) e.hidden = !e.dataset.k.includes(q);
    for (const c of body.querySelectorAll('.card')) {
      const title = c.querySelector('h3');
      if (title && title.textContent.toLowerCase().includes(q)) for (const e of c.querySelectorAll('[data-k]')) e.hidden = false;
      c.hidden = !c.querySelector('[data-k]:not([hidden])');
    }
    let any = false;
    for (const hd of body.querySelectorAll('.shead')) {
      let n = hd.nextElementSibling;
      let shown = false;
      while (n && !n.classList.contains('shead')) {
        if (!n.hidden) shown = true;
        n = n.nextElementSibling;
      }
      hd.hidden = !shown;
      any = any || shown;
    }
    if (!any) body.append(h('div', { class: 'empty', text: 'Nothing found' }));
    body.dataset.s = '';
    settle(body, stood);
  }

  function copyRow(text) {
    return h('div', { class: 'copy' }, h('span', { class: 'mono grow', text }), h('button', { class: 'primary', text: 'Copy', onclick: () => gk.copy(text).then(() => toast('Copied')) }));
  }

  // The profile an OBS source shows: '' follows the active one, a name stays on that profile.
  let obsProfile = '';
  const obsPin = () => (cfg.profiles[obsProfile] ? obsProfile : '');
  const obsUrl = () => S.urls.local + (obsPin() ? '?profile=' + encodeURIComponent(obsPin()) : '');
  function obsSize() {
    const p = cfg.profiles[obsPin()] || prof();
    return GKLayout.outerSize(p.layout, themeFor(p.theme, p.themeOverrides));
  }

  // A wide card: the overlay (or the screen map) as its picture, a name and one detail.
  const bigPicture = (tag, attrs, pic, name, detail, look) => {
    const e = h(tag, Object.assign({}, attrs, { class: 'tile big ' + (attrs.class || '') }),
      h('div', { class: 'halo', style: `--c:${GKPicker.hex(GKPicker.parse(look.colors.pressed) || { r: 255, g: 255, b: 255 })}` }),
      h('div', { class: 'tpic' }, pic),
      h('div', { class: 'tline' }, h('span', { class: 'tname', text: name }), h('span', { class: 'tmore', text: detail })));
    e.look = look;
    return e;
  };
  const boardPicture = (layout, look, w, ht) => h('div', { class: 'mini tm bd-' + ui.backdrop }, miniBoard(layout, look, w, ht));

  // OBS makes a sized Browser Source from a link dropped on its preview.
  function dragObs(make) {
    const size = obsSize();
    return make({ class: 'dragobs', href: obsUrl() + `${obsPin() ? '&' : '?'}layer-name=GlassKeys&layer-width=${size.width}&layer-height=${size.height}`, draggable: true, onclick: (e) => e.preventDefault() }, `${size.width} × ${size.height}`);
  }

  let setupMode = null; // 'obs' | 'nvidia'; first shown: NVIDIA if the on-screen overlay is on

  function renderSetup() {
    const st = S.status;
    const ow = cfg.overlayWindow;
    const mode = (setupMode = setupMode || (ow.enabled ? 'nvidia' : 'obs'));
    const size = obsSize();
    const names = Object.keys(cfg.profiles);
    const profileOf = h('select', { class: 'grow', onchange: (e) => { obsProfile = e.target.value; render(); } }, h('option', { value: '', text: 'Active' }), names.map((n) => h('option', { value: n, text: n })));
    profileOf.value = obsPin();
    const onScreen = S.overlay && S.overlay.window;
    const badge = mode === 'obs'
      ? (st.sources > 0 ? ['ok', st.sources > 1 ? `Connected · ${st.sources}` : 'Connected'] : st.listening ? ['wait', 'Waiting for OBS'] : ['bad', 'Server not running'])
      : (onScreen ? ['ok', 'On screen'] : ow.enabled ? ['wait', 'Starting'] : ['', 'Off']);
    const status = row('Status', h('span', { class: 'badge ' + badge[0], text: badge[1] }));
    const shown = cfg.profiles[obsPin()] || prof();
    const look = mode === 'obs' ? themeFor(shown.theme, shown.themeOverrides) : resolvedTheme();
    const fact = (label, ...v) => row(label, h('span', { class: 'fact' }, v));

    const place = mode === 'nvidia' && ow.enabled ? placement() : null;
    const picture = mode === 'obs'
      ? dragObs((attrs, detail) => bigPicture('a', attrs, boardPicture(shown.layout, look, 400, 230), 'Drag into OBS', detail, look))
      : place ? bigPicture('div', {}, place.map, 'Drag to place', place.name, look)
      : bigPicture('div', { class: 'dim' }, boardPicture(prof().layout, look, 400, 230), 'On screen', 'Off', look);
    const cards = mode === 'obs'
      ? [card(null, status, names.length > 1 ? row('Profile', profileOf) : null),
        card('Add it yourself',
          fact('In OBS', 'Sources → + → Browser'),
          row('URL', h('span', { class: 'fact mono', text: obsUrl(), title: obsUrl() }), h('button', { class: 'primary', text: 'Copy', onclick: () => gk.copy(obsUrl()).then(() => toast('Copied')) })),
          fact('Size', `${size.width} × ${size.height}`),
          fact('Shutdown when not visible', 'Off'))]
      : [card(null, toggle('Overlay on screen', () => ow.enabled, (v) => {
          ow.enabled = v;
          store.set('back', Date.now()); // turning it on restarts this window: come back here
        }, { rerender: true }), status, place ? place.rows : null),
        card('NVIDIA recording',
          fact('Game window', 'Borderless'),
          fact('Privacy → Desktop capture', 'On'),
          fact('Record', h('kbd', { text: 'Alt + F9' })),
          fact('Instant Replay', h('kbd', { text: 'Alt + F10' })))];

    main.append(h('div', { class: 'stack' },
      h('div', { class: 'setup-head' }, seg([['obs', 'OBS'], ['nvidia', 'NVIDIA']], mode, (v) => {
        setupMode = v;
        render();
      })),
      h('div', { class: 'split' }, picture, h('div', { class: 'stack' }, cards))));
  }

  // First run: where it's shown, a look, a theme. Nothing is turned on until Done.
  const welcome = { step: 0, mode: 'obs' };

  function renderWelcome() {
    const p = prof();
    const step = (d) => { welcome.step += d; render(); enter(main.firstElementChild); };
    const next = () => step(1);
    const back = welcome.step ? h('button', { text: 'Back', onclick: () => step(-1) }) : h('span');
    const finish = () => edit(() => {
      cfg.welcome = false;
      if (welcome.mode === 'nvidia') cfg.overlayWindow.enabled = true;
      setupMode = welcome.mode;
      tab = 'customise';
      for (const x of document.querySelectorAll('.side > button')) x.classList.toggle('active', x.dataset.tab === 'customise');
    }, { now: true, rerender: true });
    const choice = (mode, pic, name, detail) => bigPicture('button', { class: 'choice', onclick: () => { welcome.mode = mode; next(); } }, pic, name, detail, resolvedTheme());
    const screen = boardPicture(p.layout, resolvedTheme(), 130, 60);
    screen.classList.add('corner');
    let title, body;
    if (welcome.step === 0) {
      title = 'Where will you show it?';
      body = h('div', { class: 'choices' },
        choice('obs', boardPicture(p.layout, resolvedTheme(), 300, 150), 'OBS', 'Browser Source'),
        choice('nvidia', screen, 'On screen', 'NVIDIA, Xbox Game Bar'));
    } else if (welcome.step === 1) {
      title = 'Pick a look';
      body = lookGallery((look) => {
        const lp = lookProfile(look);
        edit(() => Object.assign(p, { theme: lp.theme, themeOverrides: lp.themeOverrides, layout: lp.layout }), { now: true });
        next();
      });
    } else {
      title = 'Pick a theme';
      body = [themeGallery(), card(null, seeThrough(),
        welcome.mode === 'obs' ? row('OBS', dragObs((attrs) => h('a', attrs, 'Drag into OBS')), h('button', { text: 'Copy URL', onclick: () => gk.copy(S.urls.local).then(() => toast('Copied')) })) : null)];
    }
    const dots = h('div', { class: 'dots' }, [0, 1, 2].map((i) => h('i', { class: i === welcome.step ? 'on' : '' })));
    main.append(h('div', { class: 'stack welcome' },
      h('div', { class: 'whead' }, h('h2', { text: title }), dots),
      body,
      h('div', { class: 'row wfoot' }, back, h('span', { class: 'grow' }),
        h('button', { text: 'Skip', onclick: finish }),
        welcome.step === 2 ? h('button', { class: 'primary', text: 'Done', onclick: finish }) : h('button', { class: 'primary', text: 'Next', onclick: next }))));
  }

  // Where the on-screen overlay sits: drag it on the screen map or click a spot.
  const ANCHORS = ['tl', 'tc', 'tr', 'ml', 'mc', 'mr', 'bl', 'bc', 'br'];

  function placement() { // { map, name, rows }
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
    return {
      map: map || h('div', { class: 'mini tm bd-' + ui.backdrop }),
      name: d ? d.name : 'Starting',
      rows: [
        info.displays.length > 1
          ? row('Display', seg(info.displays.map((x) => [x.id, x.name + (x.scale && x.scale !== 1 ? ` · ${Math.round(x.scale * 100)}%` : '') + (x.primary ? ' ★' : '')]), d && d.id, (id) => gk.placeOverlay(id, (w && w.anchor) || 'br').then(apply)))
          : null,
        slider('Size %', () => Math.round((t.scale || 1) * 100), (v) => ((prof().themeOverrides = prof().themeOverrides || {}).scale = v / 100), 50, 200, 5),
        toggle('Click-through', () => ow.clickThrough, (v) => (ow.clickThrough = v)),
        row('Move', hotkey ? h('kbd', { text: prettyKeys(hotkey) }) : null,
          h('button', { class: S.edit ? 'on' : '', text: S.edit ? 'Done' : 'Drag on screen', onclick: async () => {
            await gk.setEdit(!S.edit);
            onExternalState(await gk.getState());
            render();
          } }))
      ]
    };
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
    const i = h('input', { class: 'grow hk', readOnly: true, title: 'Esc cancels, Backspace clears', value: prettyKeys(cfg.hotkeys[key]) });
    i.onfocus = () => (i.value = 'Press the keys');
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
    return row(label, i, (S.status.taken || []).includes(key) ? h('span', { class: 'err', text: 'In use' }) : null);
  }

  function renderAdvanced() {
    const st = S.status;
    const port = h('input', { type: 'number', min: 1024, max: 65535, value: cfg.server.port, style: 'width:110px' });
    port.onchange = () => edit(() => (cfg.server.port = Math.round(+port.value)), { now: true });
    const warnings = st.warnings || [];
    main.append(h('div', { class: 'cards' },
      card('Hotkeys',
        hotkeyRow('Move overlay', 'toggleEdit'),
        hotkeyRow('Show / hide', 'toggleOverlay'),
        hotkeyRow('Next profile', 'nextProfile')),
      card('GlassKeys',
        S.startup === null ? null : row('Start with Windows', h('div', { class: 'switch' }, h('input', { type: 'checkbox', checked: S.startup, onchange: async (e) => (S = await gk.setStartup(e.target.checked)) }), h('span'))),
        toggle('Update on open', () => cfg.updates === 'on', (v) => (cfg.updates = v ? 'on' : 'off')),
        row(`Version ${S.version}`, h('span', { class: 'muted', text: updateState()[0] }), h('button', { text: updateState()[1] || 'Check now', onclick: updateState()[2] || (() => gk.checkUpdate()) }))),
      card('Server',
        row('Port', port, st.error ? h('span', { class: 'err', text: st.error }) : h('span', { class: 'muted', text: st.listening ? 'Listening' : '' })),
        toggle('LAN access', () => cfg.server.lan, (v) => (cfg.server.lan = v), { rerender: true }),
        cfg.server.lan ? S.urls.lan.map((u) => copyRow(u)) : null,
        cfg.server.lan && S.platform === 'win32' ? row('Firewall', h('button', { text: 'Fix firewall (admin)…', onclick: async () => {
          const r = await gk.fixFirewall();
          toast(r.started ? 'Firewall helper started (approve the Windows prompt)' : r.reason);
        } })) : null),
      card('Input capture',
        select('Capture', [['auto', 'Raw Input'], ['hook', 'Compatibility']], () => cfg.input.capture, (v) => (cfg.input.capture = v))),
      card('Status',
        row('Server', h('span', { class: 'fact', text: st.listening ? `127.0.0.1:${st.port}${st.lan ? ' + LAN' : ''}` : 'Not running' })),
        row('OBS sources', h('span', { class: 'fact', text: String(st.sources) })),
        row('Keys & buttons', h('span', { class: 'fact', text: { raw: 'Raw Input', hook: 'Compatibility', off: 'Off' }[st.capture] || st.capture })),
        row('Mouse movement', h('span', { class: 'fact', text: { raw: 'Raw Input', hook: 'Compatibility', off: 'Off' }[st.motion] || st.motion })),
        st.configError ? h('p', { class: 'err', text: st.configError }) : null,
        warnings.length ? h('details', {}, h('summary', { class: 'warn', text: `${warnings.length} ${warnings.length > 1 ? 'settings' : 'setting'} fixed in config.json` }), h('div', { class: 'list' }, warnings.map((w) => h('span', { class: 'mono', text: w })))) : null),
      card('Files',
        row('Settings', h('button', { text: 'Show config.json', onclick: () => gk.openConfig() })),
        row('Themes', h('button', { text: 'Open themes folder', onclick: () => gk.openThemes() })))));
  }

  (async () => {
    $('#keyNames').append(...GKKeys.KNOWN.map((n) => h('option', { value: n })));
    S = await gk.getState();
    cfg = clone(S.config);
    lastJson = JSON.stringify(S.config);
    renderHeader();
    if (!cfg.welcome && Date.now() - store.get('back', 0) < 15000) {
      store.set('back', 0);
      setupMode = 'nvidia';
      $('.side [data-tab=setup]').click();
    } else render();
    updatePreview();
    gk.onState(onExternalState);
  })();
})();
