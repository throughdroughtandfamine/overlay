// settings.js - GlassKeys settings window. Edits a working copy of the config
// and saves it (debounced); the main process normalizes, writes config.json
// and pushes it to every overlay live.
(function () {
  'use strict';
  const gk = window.gk;
  const $ = (s, r = document) => r.querySelector(s);
  const main = $('#main');
  const clone = (o) => JSON.parse(JSON.stringify(o));

  let S = null; // last state from the main process
  let cfg = null; // working copy of the config
  let tab = 'layout';
  let saveTimer = null;
  let dragging = false;
  let sel = null; // { kind: 'key', i } | { kind: 'mouse' }
  let snap = 0.25;
  let previewBg = 'dark';

  const prof = () => cfg.profiles[cfg.activeProfile];

  // ---- tiny DOM builder --------------------------------------------------------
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

  // ---- state & saving ------------------------------------------------------------
  function edit(fn, opts = {}) {
    fn();
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, opts.now ? 0 : 160);
    if (opts.rerender) render();
  }

  let inflight = 0;
  let lastJson = ''; // the config as the main process last reported it

  // Copy src into dst in place. Rendered controls hold references to objects
  // inside cfg, so cfg must never be swapped for a fresh copy: that made every
  // click after the first save edit a stale copy and do nothing.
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
    lastJson = json;
    sync(cfg, st.config);
    const typing = document.activeElement && main.contains(document.activeElement) && /INPUT|SELECT/.test(document.activeElement.tagName);
    if (profileSwitched || ((changed || tab === 'output') && !typing)) render();
  }

  // ---- header ---------------------------------------------------------------------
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
    $('#foot').textContent = `v${S.version} · no telemetry · input never stored`;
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

  for (const b of document.querySelectorAll('.side > button')) {
    b.onclick = () => {
      tab = b.dataset.tab;
      for (const x of document.querySelectorAll('.side > button')) x.classList.toggle('active', x === b);
      render();
    };
  }

  // ---- controls ----------------------------------------------------------------------
  function row(label, ...ctrl) {
    return h('div', { class: 'row' }, h('label', { text: label }), ...ctrl);
  }

  function slider(label, get, set, min, max, step) {
    const val = h('input', { type: 'number', class: 'val', min, max, step, value: round(get(), step) });
    const r = h('input', { type: 'range', min, max, step, value: get() });
    r.oninput = () => {
      val.value = round(+r.value, step);
      edit(() => set(+r.value));
    };
    val.onchange = () => {
      const v = Math.min(max, Math.max(min, +val.value));
      r.value = v;
      val.value = round(v, step);
      edit(() => set(v));
    };
    return row(label, r, val);
  }

  function round(v, step) {
    const d = String(step).includes('.') ? String(step).split('.')[1].length : 0;
    return Number(v).toFixed(d);
  }

  function toggle(label, get, set, opts = {}) {
    const i = h('input', { type: 'checkbox' });
    i.checked = Boolean(get());
    i.onchange = () => edit(() => set(i.checked), { now: true, rerender: opts.rerender });
    return row(label, h('div', { class: 'switch' }, i, h('span')), opts.note ? h('span', { class: 'muted', text: opts.note }) : null);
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

  // Any CSS colour -> {hex, a} using the canvas parser.
  const cctx = document.createElement('canvas').getContext('2d');
  function parseColor(str) {
    cctx.fillStyle = '#000';
    cctx.fillStyle = str;
    const v = cctx.fillStyle;
    if (v.startsWith('#')) return { hex: v, a: str === 'transparent' ? 0 : 1 };
    const m = v.match(/rgba?\(([\d.]+),\s*([\d.]+),\s*([\d.]+)(?:,\s*([\d.]+))?\)/);
    if (!m) return { hex: '#000000', a: 1 };
    const hex = '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('');
    return { hex, a: m[4] === undefined ? 1 : +m[4] };
  }
  function toCss(hex, a) {
    if (a >= 1) return hex;
    const n = parseInt(hex.slice(1), 16);
    return `rgba(${n >> 16}, ${(n >> 8) & 255}, ${n & 255}, ${+a.toFixed(3)})`;
  }

  function colorRow(label, get, set) {
    const c = parseColor(get());
    const pick = h('input', { type: 'color', value: c.hex });
    const alpha = h('input', { type: 'range', min: 0, max: 1, step: 0.01, value: c.a, title: 'Opacity' });
    const text = h('input', { type: 'text', value: get() });
    const apply = () => {
      const v = toCss(pick.value, +alpha.value);
      text.value = v;
      edit(() => set(v));
    };
    pick.oninput = apply;
    alpha.oninput = apply;
    text.onchange = () => {
      const p = parseColor(text.value);
      pick.value = p.hex;
      alpha.value = p.a;
      edit(() => set(text.value.trim()));
    };
    return row(label, h('div', { class: 'color' }, pick, alpha, text));
  }

  function card(title, ...kids) {
    return h('div', { class: 'card' }, title ? h('h3', { text: title }) : null, ...kids);
  }

  // Live preview docked under every tab: the real overlay page, responding to
  // real input. Built once so switching tabs never reloads it.
  const PREVIEW_MAX_H = 210;
  const pv = { root: $('#preview'), frame: $('#previewFrame'), holder: $('#previewHolder'), note: $('#previewNote'), open: true };
  $('#previewBg').append(seg([['dark', 'Dark'], ['light', 'Light'], ['check', 'Checker']], previewBg, function pick(v) {
    previewBg = v;
    pv.root.className = 'preview ' + v;
    $('#previewBg').replaceChildren(seg([['dark', 'Dark'], ['light', 'Light'], ['check', 'Checker']], v, pick));
  }));
  $('#previewToggle').onclick = () => {
    pv.open = !pv.open;
    $('#previewToggle').textContent = pv.open ? 'Hide' : 'Show preview';
    updatePreview();
  };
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
    pv.holder.style.height = pv.open ? Math.ceil(size.height * k) + 'px' : '0';
    pv.note.textContent = !S.status.listening ? 'Preview unavailable: the overlay server is not running (see Output)'
      : S.hidden ? 'Overlay hidden by hotkey'
        : 'Live overlay · press keys and move the mouse';
  }

  function resolvedTheme() {
    const p = prof();
    const base = S.themes[p.theme] || S.themes['glass-dark'];
    const o = p.themeOverrides || {};
    return Object.assign({}, base, o, { colors: Object.assign({}, base.colors, o.colors || {}) });
  }

  // ---- tabs ----------------------------------------------------------------------------
  function render() {
    main.textContent = '';
    if (!cfg) return;
    ({ layout: renderLayout, theme: renderTheme, mouse: renderMouse, animation: renderAnimation, output: renderOutput, games: renderGames })[tab]();
  }

  // Layout editor ------------------------------------------------------------------------
  const EU = 46;
  const EG = 6;
  const PADE = 16;
  const pos = (v) => PADE + v * (EU + EG);
  const span = (v) => v * EU + Math.max(0, v - 1) * EG;
  const snapTo = (v) => Math.round(v / snap) * snap;

  function renderLayout() {
    const L = prof().layout;
    if (sel && sel.kind === 'key' && !L.keys[sel.i]) sel = null;
    const editor = h('div', { class: 'editor', tabIndex: 0 });
    editor.style.backgroundSize = `${(EU + EG) * snap}px ${(EU + EG) * snap}px`;
    editor.style.backgroundPosition = `${PADE}px ${PADE}px`;
    let maxX = 8, maxY = 4;
    const els = [];
    L.keys.forEach((k, i) => {
      const e = h('div', { class: 'ek' + (k.combo ? ' combo' : '') + (sel && sel.kind === 'key' && sel.i === i ? ' sel' : ''), text: k.label || '?' }, h('div', { class: 'h' }));
      place(e, k);
      e.dataset.i = i;
      els.push(e);
      editor.append(e);
      maxX = Math.max(maxX, k.x + k.w + 1);
      maxY = Math.max(maxY, k.y + k.h + 1);
    });
    if (L.mouse.show) {
      const m = L.mouse;
      const e = h('div', { class: 'ek mouse' + (sel && sel.kind === 'mouse' ? ' sel' : ''), text: 'MOUSE' }, h('div', { class: 'h' }));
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

    const toolbar = h('div', { class: 'toolbar' },
      h('button', { class: 'primary', text: '+ Key', onclick: addKey }),
      h('button', { text: '+ Combo', onclick: addCombo }),
      h('button', { text: 'Duplicate', disabled: !(sel && sel.kind === 'key'), onclick: duplicateKey }),
      h('button', { text: 'Delete', disabled: !(sel && sel.kind === 'key'), onclick: deleteKey }),
      h('span', { class: 'sp' }),
      h('span', { class: 'muted', text: 'Snap' }),
      seg([[0.25, '¼u'], [0.5, '½u'], [1, '1u']], snap, (v) => {
        snap = v;
        render();
      }),
      h('button', { class: 'ghost', text: 'Reset layout', onclick: () => {
        if (confirm('Replace this profile\'s layout with the default layout?')) edit(() => (prof().layout = clone(S.defaultLayout)), { now: true, rerender: true });
      } }));

    main.append(h('div', { class: 'editor-wrap' },
      h('div', {}, toolbar, editor, h('p', { class: 'muted', text: 'Drag to move, drag the corner to resize, double-click to rename. Arrow keys nudge, Delete removes, Ctrl+D duplicates.' })),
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
    if (!el) {
      if (sel) {
        sel = null;
        render();
      }
      return;
    }
    const t = targetOf(el);
    const resizing = e.target.classList.contains('h');
    const start = { x: e.clientX, y: e.clientY, ox: t.obj.x, oy: t.obj.y, ow: t.obj.w, oh: t.obj.h };
    let moved = false;
    sel = t.kind === 'mouse' ? { kind: 'mouse' } : { kind: 'key', i: t.i };
    for (const x of editor.querySelectorAll('.ek')) x.classList.toggle('sel', x === el);
    el.setPointerCapture(e.pointerId);
    dragging = true;
    el.onpointermove = (ev) => {
      const du = (ev.clientX - start.x) / (EU + EG);
      const dv = (ev.clientY - start.y) / (EU + EG);
      if (!moved && Math.abs(ev.clientX - start.x) + Math.abs(ev.clientY - start.y) < 3) return;
      moved = true;
      if (resizing) {
        t.obj.w = Math.max(t.kind === 'mouse' ? 1 : 0.5, snapTo(start.ow + du));
        t.obj.h = Math.max(t.kind === 'mouse' ? 1 : 0.5, snapTo(start.oh + dv));
      } else {
        t.obj.x = Math.max(0, snapTo(start.ox + du));
        t.obj.y = Math.max(0, snapTo(start.oy + dv));
      }
      place(el, t.obj);
    };
    el.onpointerup = () => {
      el.onpointermove = el.onpointerup = null;
      dragging = false;
      if (moved) edit(() => {}, { now: true });
      render();
      const ed = $('.editor');
      if (ed) ed.focus({ preventScroll: true });
    };
  }

  function editorKeys(e) {
    if (!sel || /INPUT|SELECT/.test(document.activeElement.tagName)) return;
    const L = prof().layout;
    const obj = sel.kind === 'mouse' ? L.mouse : L.keys[sel.i];
    const step = e.shiftKey ? 1 : snap;
    const nudge = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }[e.key];
    if (nudge) {
      e.preventDefault();
      edit(() => {
        obj.x = Math.max(0, obj.x + nudge[0]);
        obj.y = Math.max(0, obj.y + nudge[1]);
      }, { rerender: true });
      $('.editor').focus({ preventScroll: true });
    } else if ((e.key === 'Delete' || e.key === 'Backspace') && sel.kind === 'key') {
      deleteKey();
    } else if (e.key === 'd' && (e.ctrlKey || e.metaKey) && sel.kind === 'key') {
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
      sel = { kind: 'key', i: keys.length - 1 };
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
      sel = { kind: 'key', i: keys.length - 1 };
    }, { now: true, rerender: true });
  }

  function duplicateKey() {
    const keys = prof().layout.keys;
    const k = clone(keys[sel.i]);
    k.x += k.w;
    edit(() => {
      keys.push(k);
      sel = { kind: 'key', i: keys.length - 1 };
    }, { now: true, rerender: true });
  }

  function deleteKey() {
    edit(() => {
      prof().layout.keys.splice(sel.i, 1);
      sel = null;
    }, { now: true, rerender: true });
  }

  function inspector() {
    const L = prof().layout;
    if (!sel) {
      return card('Layout', h('p', { text: 'Select a key to edit it, or add one.' }),
        h('p', { text: `${L.keys.length} keys in this layout.` }),
        toggle('Mouse panel', () => L.mouse.show, (v) => (L.mouse.show = v), { rerender: true }));
    }
    if (sel.kind === 'mouse') {
      return card('Mouse panel',
        sizeInputs(L.mouse),
        h('p', { text: 'Buttons, scroll and movement style are in the Mouse tab.' }),
        h('button', { text: 'Hide mouse panel', onclick: () => edit(() => { L.mouse.show = false; sel = null; }, { now: true, rerender: true }) }));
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
    const codeInput = h('input', { placeholder: 'key name, e.g. lshift', list: 'keyNames', class: 'grow' });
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
    const style = k.style || {};
    const setStyle = (key, v) => {
      k.style = Object.assign({}, k.style, { [key]: v });
    };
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
      toggle('Combo', () => k.combo, (v) => (k.combo = v), { note: 'all codes held', rerender: true }),
      sizeInputs(k),
      h('details', {},
        h('summary', { text: 'Colours for this key' }),
        colorRow('Idle', () => style.idle || resolvedTheme().colors.idle, (v) => setStyle('idle', v)),
        colorRow('Text', () => style.idleText || resolvedTheme().colors.idleText, (v) => setStyle('idleText', v)),
        colorRow('Pressed', () => style.pressed || resolvedTheme().colors.pressed, (v) => setStyle('pressed', v)),
        colorRow('Pressed text', () => style.pressedText || resolvedTheme().colors.pressedText, (v) => setStyle('pressedText', v)),
        h('button', { class: 'ghost', text: 'Use theme colours', onclick: () => edit(() => delete k.style, { now: true, rerender: true }) })),
      h('div', { class: 'row end' }, h('button', { class: 'danger', text: 'Delete key', onclick: deleteKey })));
  }

  function sizeInputs(obj) {
    const f = (key, min) => {
      const i = h('input', { type: 'number', step: snap, min, value: obj[key] });
      i.onchange = () => edit(() => (obj[key] = Math.max(min, +i.value || min)), { now: true, rerender: true });
      return h('label', {}, key.toUpperCase(), i);
    };
    return h('div', { class: 'grid4' }, f('x', 0), f('y', 0), f('w', 0.25), f('h', 0.25));
  }

  // Theme -----------------------------------------------------------------------------------
  function renderTheme() {
    const p = prof();
    const t = resolvedTheme();
    const o = () => (p.themeOverrides = p.themeOverrides || {});
    const setO = (k) => (v) => (o()[k] = v);
    const setC = (k) => (v) => {
      o().colors = Object.assign({}, o().colors, { [k]: v });
    };
    const themeOptions = Object.entries(S.themes).map(([id, th]) => [id, th.name || id]);
    const left = h('div', { class: 'cards' },
      card('Theme',
        select('Theme', themeOptions, () => p.theme, (v) => {
          p.theme = v;
          p.themeOverrides = {};
        }, { rerender: true }),
        h('div', { class: 'row end' },
          h('button', { class: 'ghost', text: 'Open themes folder', onclick: () => gk.openThemes() }),
          h('button', { class: 'ghost', text: 'Reset to theme', onclick: () => edit(() => (p.themeOverrides = {}), { now: true, rerender: true }) }))),
      card('Size',
        slider('Key size', () => t.keySize, setO('keySize'), 24, 120, 1),
        slider('Gap', () => t.gap, setO('gap'), 0, 24, 1),
        slider('Corner radius', () => t.radius, setO('radius'), 0, 40, 1),
        slider('Scale', () => t.scale, setO('scale'), 0.25, 3, 0.05),
        slider('Opacity', () => t.opacity, setO('opacity'), 0.05, 1, 0.01),
        slider('Border width', () => t.borderWidth, setO('borderWidth'), 0, 4, 0.5)),
      card('Text',
        row('Font', (() => {
          const i = h('input', { class: 'grow', value: t.font });
          i.onchange = () => edit(() => setO('font')(i.value));
          return i;
        })()),
        slider('Label size', () => t.fontSize, setO('fontSize'), 0.1, 0.5, 0.01),
        slider('Weight', () => t.fontWeight, setO('fontWeight'), 100, 900, 50)),
      card('Colours',
        colorRow('Key', () => t.colors.idle, setC('idle')),
        colorRow('Key border', () => t.colors.idleBorder, setC('idleBorder')),
        colorRow('Text', () => t.colors.idleText, setC('idleText')),
        colorRow('Pressed', () => t.colors.pressed, setC('pressed')),
        colorRow('Pressed text', () => t.colors.pressedText, setC('pressedText')),
        colorRow('Glow', () => t.colors.glow, setC('glow')),
        colorRow('Mouse panel', () => t.colors.panel, setC('panel')),
        colorRow('Indicator', () => t.colors.indicator, setC('indicator'))),
      card('Glass',
        toggle('Background blur', () => t.blur, setO('blur'), { note: 'GPU cost' }),
        slider('Blur amount', () => t.blurPx, setO('blurPx'), 0, 30, 1),
        h('p', { text: 'A browser source cannot see the game behind it, so blur only affects content inside the overlay. The glass look comes from translucency and the highlight; leave blur off unless you use it.' })));
    main.append(left);
  }

  // Mouse ------------------------------------------------------------------------------------
  function renderMouse() {
    const m = prof().layout.mouse;
    const mv = m.movement;
    const b = m.buttons;
    const left = h('div', { class: 'cards' },
      card('Panel',
        toggle('Show mouse panel', () => m.show, (v) => (m.show = v), { rerender: true }),
        toggle('M1 (left)', () => b.m1, (v) => (b.m1 = v)),
        toggle('M2 (right)', () => b.m2, (v) => (b.m2 = v)),
        toggle('Scroll / middle', () => b.scroll, (v) => (b.scroll = v)),
        toggle('Scroll flash', () => m.wheel, (v) => (m.wheel = v)),
        toggle('Side buttons', () => b.m4 || b.m5, (v) => { b.m4 = v; b.m5 = v; }),
        toggle('Click counters', () => m.counters, (v) => (m.counters = v), { note: 'memory only' })),
      card('Movement',
        toggle('Show movement', () => mv.show, (v) => (mv.show = v), { rerender: true }),
        h('div', { class: 'row' }, h('label', { text: 'Style' }), seg([['spring', 'Spring'], ['arrow', 'Arrow'], ['trail', 'Trail']], mv.style, (v) => edit(() => (mv.style = v), { now: true, rerender: true }))),
        slider('Sensitivity', () => mv.sensitivity, (v) => (mv.sensitivity = v), 0.1, 5, 0.05),
        slider('Response curve', () => mv.curve, (v) => (mv.curve = v), 0.2, 1.5, 0.05),
        slider('Smoothing (ms)', () => mv.smoothingMs, (v) => (mv.smoothingMs = v), 0, 200, 1),
        slider('Spring stiffness', () => mv.stiffness, (v) => (mv.stiffness = v), 20, 2000, 10),
        slider('Damping', () => mv.damping, (v) => (mv.damping = v), 0.2, 2, 0.05),
        toggle('Overshoot', () => mv.overshoot, (v) => (mv.overshoot = v), { note: 'slight bounce' }),
        mv.style === 'trail' ? slider('Trail length (ms)', () => mv.trailMs, (v) => (mv.trailMs = v), 50, 1000, 10) : null,
        h('p', { text: 'Lower curve values make slow aim more visible; fast flicks always saturate smoothly.' })));
    main.append(left);
  }

  // Animation ----------------------------------------------------------------------------------
  const ANIM_KEYS = ['attackMs', 'minHoldMs', 'releaseMs', 'releaseEase', 'pressScale', 'stiffness', 'damping', 'glow', 'glowMs'];
  const PRESETS = {
    smooth: { attackMs: 40, minHoldMs: 60, releaseMs: 240, releaseEase: 'easeOutCubic', pressScale: 0.96, stiffness: 700, damping: 0.7, glow: 0.6, glowMs: 280 },
    snappy: { attackMs: 10, minHoldMs: 45, releaseMs: 110, releaseEase: 'easeOutQuad', pressScale: 0.95, stiffness: 1500, damping: 0.85, glow: 0.4, glowMs: 160 },
    instant: { attackMs: 0, minHoldMs: 35, releaseMs: 0, releaseEase: 'linear', pressScale: 1, stiffness: 0, damping: 1, glow: 0, glowMs: 0 }
  };

  function renderAnimation() {
    const a = prof().animation;
    const v = (k) => (a[k] !== undefined ? a[k] : PRESETS[a.preset][k]);
    const set = (k) => (x) => (a[k] = x);
    const custom = ANIM_KEYS.some((k) => a[k] !== undefined);
    const left = h('div', { class: 'cards' },
      card('Preset',
        h('div', { class: 'row' }, seg([['smooth', 'Smooth'], ['snappy', 'Snappy'], ['instant', 'Instant']], a.preset, (p) => edit(() => {
          prof().animation = { preset: p };
        }, { now: true, rerender: true }))),
        h('p', { text: custom ? 'Preset with your adjustments below.' : 'Instant turns all animation off (keys still stay lit for a minimum time so taps are visible).' })),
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
        custom ? h('div', { class: 'row end' }, h('button', { class: 'ghost', text: 'Back to preset', onclick: () => edit(() => (prof().animation = { preset: a.preset }), { now: true, rerender: true }) })) : null));
    main.append(left);
  }

  // Output ---------------------------------------------------------------------------------------
  function renderOutput() {
    const st = S.status;
    const size = GKLayout.outerSize(prof().layout, resolvedTheme());
    const port = h('input', { type: 'number', min: 1024, max: 65535, value: cfg.server.port, style: 'width:110px' });
    port.onchange = () => edit(() => (cfg.server.port = Math.round(+port.value)), { now: true });
    const hk = (key, label) => {
      const i = h('input', { class: 'grow', value: cfg.hotkeys[key], placeholder: 'e.g. CommandOrControl+Alt+Shift+E' });
      i.onchange = () => edit(() => (cfg.hotkeys[key] = i.value.trim()), { now: true });
      return row(label, i);
    };
    const left = h('div', { class: 'stack' },
      card('OBS Browser Source',
        h('div', { class: 'row' }, h('span', { class: 'mono grow', text: S.urls.local }), h('button', { text: 'Copy', onclick: () => gk.copy(S.urls.local).then(() => toast('Copied')) })),
        h('p', {}, 'In OBS: Sources → + → Browser. Paste the URL, set width ', h('b', { text: String(size.width) }), ' and height ', h('b', { text: String(size.height) }), '. Leave "Shutdown source when not visible" off.'),
        row('Port', port, st.error ? h('span', { class: 'err', text: st.error }) : h('span', { class: 'muted', text: st.listening ? 'listening' : '' }))),
      card('LAN access (2-PC setups)',
        toggle('Allow other PCs', () => cfg.server.lan, (v) => (cfg.server.lan = v), { rerender: true }),
        h('p', { text: 'Off: only this PC can load the overlay. On: devices on your local network can open it and see the keys it shows.' }),
        cfg.server.lan ? h('div', { class: 'list' }, S.urls.lan.map((u) => h('div', { class: 'row' }, h('span', { class: 'mono grow', text: u }), h('button', { text: 'Copy', onclick: () => gk.copy(u).then(() => toast('Copied')) })))) : null,
        cfg.server.lan && S.platform === 'win32' ? h('div', { class: 'row' }, h('button', { text: 'Fix firewall (admin)…', onclick: async () => {
          const r = await gk.fixFirewall();
          toast(r.started ? 'Firewall helper started (approve the Windows prompt)' : r.reason);
        } }), h('span', { class: 'muted', text: 'Only if the streaming PC cannot connect.' })) : null),
      card('On-screen overlay',
        toggle('Show overlay window', () => cfg.overlayWindow.enabled, (v) => (cfg.overlayWindow.enabled = v), { rerender: true }),
        toggle('Click-through', () => cfg.overlayWindow.clickThrough, (v) => (cfg.overlayWindow.clickThrough = v)),
        h('div', { class: 'row' }, h('button', { class: S.edit ? 'on' : '', disabled: !cfg.overlayWindow.enabled, text: S.edit ? 'Done moving' : 'Move overlay…', onclick: async () => {
          await gk.setEdit(!S.edit);
          onExternalState(await gk.getState());
          render();
        } }), h('span', { class: 'muted', text: 'Drag it anywhere; the position is saved per monitor.' }))),
      card('Input capture',
        select('Capture', [['auto', 'Raw Input (recommended)'], ['hook', 'Compatibility (hooks)']], () => cfg.input.capture, (v) => (cfg.input.capture = v)),
        h('p', { text: 'Raw Input is passive: no hooks are added to Windows\' input path and mouse movement costs almost nothing. Use Compatibility only if keys do not show up.' })),
      card('Hotkeys', hk('toggleEdit', 'Edit mode'), hk('toggleOverlay', 'Show / hide'),
        h('p', { text: 'Hide also stops sending input to every overlay (handy before typing a password).' })));
    const warnings = st.warnings || [];
    const right = h('div', { class: 'stack' },
      card('Status',
        row('Server', h('span', { text: st.listening ? `127.0.0.1:${st.port}${st.lan ? ' + LAN' : ''}` : 'not running' })),
        row('OBS sources', h('span', { text: String(st.sources) })),
        row('Keys & buttons', h('span', { text: { raw: 'Raw Input (no hooks)', hook: 'uiohook hooks', off: 'off' }[st.capture] || st.capture })),
        row('Mouse movement', h('span', { text: { raw: 'Raw Input (works in games)', hook: 'cursor hook (fallback)', off: 'off' }[st.motion] || st.motion })),
        st.configError ? h('p', { class: 'err', text: st.configError }) : null,
        warnings.length ? h('details', {}, h('summary', { class: 'warn', text: `${warnings.length} setting(s) were fixed when loading config.json` }), h('div', { class: 'list' }, warnings.map((w) => h('span', { class: 'mono', text: w })))) : null),
      card('Files',
        h('div', { class: 'row' }, h('button', { text: 'Show config.json', onclick: () => gk.openConfig() }), h('button', { text: 'Open themes folder', onclick: () => gk.openThemes() })),
        h('p', { text: 'config.json is plain JSON with a schema; edits apply live.' })),
      card('Privacy',
        h('p', { text: 'Keystrokes are never stored, logged or sent anywhere except the overlay pages on this PC (or your LAN, if you allow it). Only keys shown in the layout are forwarded. No telemetry, no update checks.' })));
    main.append(h('div', { class: 'cols' }, left, right));
  }

  // Games ---------------------------------------------------------------------------------------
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
        h('p', { text: 'While a listed game is the focused window, its profile is used. Otherwise the selected profile is used.' }),
        list,
        h('div', { class: 'row' }, h('button', { text: '+ Add rule', onclick: () => edit(() => rules.push({ process: 'game.exe', profile: cfg.activeProfile }), { now: true, rerender: true }) })),
        S.status.gameSwitching === false ? h('p', { class: 'warn', text: 'Needs the Windows raw input module (included in the installer).' }) : null))));
  }

  // ---- boot --------------------------------------------------------------------------------------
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
