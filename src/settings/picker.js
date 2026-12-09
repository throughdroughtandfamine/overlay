// Colour picker popover: saturation/brightness area, hue and opacity sliders, hex field,
// eyedropper and swatches. GKPicker.open(anchorEl, cssColour, onChange) - onChange gets a CSS colour.
(function () {
  const cctx = document.createElement('canvas').getContext('2d');
  const SWATCHES = ['#ffffff', '#c9d1dd', '#7a8494', '#2a2f3a', '#000000', '#22e6ff', '#3a7bfd',
    '#7b5cff', '#c77dff', '#ff7ac8', '#ff5f6d', '#ff9f43', '#ffd166', '#3ee089'];

  // Any CSS colour (or the first colour of a gradient) -> { r, g, b, a }, or null.
  function parse(str) {
    str = String(str || '').trim();
    if (!CSS.supports('color', str)) {
      const m = str.match(/#[0-9a-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\)/i);
      if (!m) return null;
      str = m[0];
    }
    cctx.fillStyle = '#000';
    cctx.fillStyle = str;
    const v = cctx.fillStyle;
    if (v[0] === '#') return { r: parseInt(v.slice(1, 3), 16), g: parseInt(v.slice(3, 5), 16), b: parseInt(v.slice(5, 7), 16), a: 1 };
    const n = v.match(/[\d.]+/g).map(Number);
    return { r: n[0], g: n[1], b: n[2], a: n[3] ?? 1 };
  }

  const hex2 = (x) => Math.round(x).toString(16).padStart(2, '0');
  const hex = (c) => '#' + hex2(c.r) + hex2(c.g) + hex2(c.b);
  function toCss(c) {
    return c.a >= 0.995 ? hex(c) : `rgba(${Math.round(c.r)}, ${Math.round(c.g)}, ${Math.round(c.b)}, ${+c.a.toFixed(2)})`;
  }

  function rgbToHsv({ r, g, b }) {
    r /= 255; g /= 255; b /= 255;
    const max = Math.max(r, g, b);
    const d = max - Math.min(r, g, b);
    let h = 0;
    if (d) h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return { h: (h * 60 + 360) % 360, s: max ? d / max : 0, v: max };
  }

  function hsvToRgb(h, s, v) {
    const f = (n) => {
      const k = (n + h / 60) % 6;
      return (v - v * s * Math.max(0, Math.min(k, 4 - k, 1))) * 255;
    };
    return { r: f(5), g: f(3), b: f(1) };
  }

  function el(tag, cls, parent) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (parent) parent.append(e);
    return e;
  }

  let pop = null;
  let detach = null;

  function close() {
    if (!pop) return;
    pop.remove();
    pop = null;
    detach();
  }

  function open(anchor, value, onChange) {
    if (pop && pop.anchor === anchor) return close();
    close();
    const start = parse(value) || { r: 255, g: 255, b: 255, a: 1 };
    let { h, s, v } = rgbToHsv(start);
    let a = start.a;

    pop = el('div', 'pk', document.body);
    pop.anchor = anchor;
    const sv = el('div', 'pk-sv', pop);
    const thumb = el('div', 'pk-thumb', sv);
    sv.tabIndex = 0;
    sv.setAttribute('role', 'slider');
    sv.setAttribute('aria-label', 'Saturation and brightness');
    const mid = el('div', 'pk-mid', pop);
    let eye = null;
    if (window.EyeDropper) {
      eye = el('button', 'pk-eye', mid);
      eye.type = 'button';
      eye.title = 'Pick from screen';
      eye.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 5.5l4 4M17 3l4 4-3 3-4-4zM14 6l-9 9-1 5 5-1 9-9"/></svg>';
    }
    const sliders = el('div', 'pk-sliders', mid);
    const hue = el('input', 'pk-hue', sliders);
    Object.assign(hue, { type: 'range', min: 0, max: 360, step: 1 });
    const alpha = el('input', 'pk-alpha', sliders);
    Object.assign(alpha, { type: 'range', min: 0, max: 100, step: 1 });
    const chip = el('i', null, el('div', 'pk-chip checker', mid));
    const fields = el('div', 'pk-row', pop);
    const hexIn = el('input', 'pk-hex', fields);
    hexIn.spellcheck = false;
    const aIn = el('input', 'pk-a', fields);
    Object.assign(aIn, { type: 'number', min: 0, max: 100, step: 1 });
    el('span', 'pk-pct', fields).textContent = '%';
    const sw = el('div', 'pk-sw', pop);
    for (const c of SWATCHES) {
      const b = el('button', null, sw);
      b.type = 'button';
      b.title = c;
      b.style.background = c;
      b.onclick = () => set(parse(c), true);
    }

    const rgb = () => Object.assign(hsvToRgb(h, s, v), { a });
    function paint() {
      const c = rgb();
      sv.style.backgroundColor = `hsl(${h} 100% 50%)`;
      thumb.style.left = s * 100 + '%';
      thumb.style.top = (1 - v) * 100 + '%';
      thumb.style.background = hex(c);
      hue.value = h;
      alpha.value = Math.round(a * 100);
      alpha.style.setProperty('--track', `linear-gradient(90deg, transparent, ${hex(c)}), repeating-conic-gradient(#8b8f99 0 25%, #c7cad1 0 50%) 0 0 / 8px 8px`);
      chip.style.background = toCss(c);
      if (document.activeElement !== hexIn) hexIn.value = hex(c).toUpperCase();
      if (document.activeElement !== aIn) aIn.value = Math.round(a * 100);
    }
    const emit = () => onChange(toCss(rgb()));
    function set(c, keepAlpha) {
      if (!c) return;
      ({ h, s, v } = rgbToHsv(c));
      if (!keepAlpha) a = c.a;
      paint();
      emit();
    }

    sv.onpointerdown = (e) => {
      sv.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const r = sv.getBoundingClientRect();
        s = Math.min(1, Math.max(0, (ev.clientX - r.left) / r.width));
        v = 1 - Math.min(1, Math.max(0, (ev.clientY - r.top) / r.height));
        paint();
        emit();
      };
      move(e);
      sv.onpointermove = move;
      sv.onpointerup = sv.onlostpointercapture = () => (sv.onpointermove = null);
    };
    // Arrows: left/right saturation, up/down brightness; Shift for bigger steps.
    sv.onkeydown = (e) => {
      const d = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
      if (!d) return;
      e.preventDefault();
      const step = e.shiftKey ? 0.1 : 0.02;
      s = Math.min(1, Math.max(0, s + d[0] * step));
      v = Math.min(1, Math.max(0, v + d[1] * step));
      paint();
      emit();
    };
    hue.setAttribute('aria-label', 'Hue');
    alpha.setAttribute('aria-label', 'Opacity');
    hexIn.setAttribute('aria-label', 'Hex');
    hue.oninput = () => {
      h = +hue.value;
      paint();
      emit();
    };
    alpha.oninput = () => {
      a = +alpha.value / 100;
      paint();
      emit();
    };
    hexIn.onchange = () => set(parse(hexIn.value), !/rgba|hsla|#[0-9a-f]{8}\b/i.test(hexIn.value));
    hexIn.onkeydown = (e) => e.key === 'Enter' && hexIn.blur();
    aIn.onchange = () => {
      a = Math.min(100, Math.max(0, +aIn.value || 0)) / 100;
      paint();
      emit();
    };
    if (eye) eye.onclick = () => new window.EyeDropper().open().then((r) => set(parse(r.sRGBHex), true), () => {});

    // Below the anchor, or above it when there is no room; kept inside the window.
    const r = anchor.getBoundingClientRect();
    const pw = pop.offsetWidth;
    const ph = pop.offsetHeight;
    pop.style.left = Math.max(8, Math.min(innerWidth - pw - 8, r.left)) + 'px';
    pop.style.top = (r.bottom + ph + 8 < innerHeight ? r.bottom + 6 : Math.max(8, r.top - ph - 6)) + 'px';
    paint();
    sv.focus();

    const outside = (e) => !pop.contains(e.target) && !anchor.contains(e.target) && close();
    const key = (e) => {
      if (e.key !== 'Escape') return;
      close();
      anchor.focus(); // keyboard users land back on the swatch
    };
    document.addEventListener('pointerdown', outside, true);
    document.addEventListener('keydown', key);
    detach = () => {
      document.removeEventListener('pointerdown', outside, true);
      document.removeEventListener('keydown', key);
    };
  }

  self.GKPicker = { open, close, parse, toCss, hex };
})();
