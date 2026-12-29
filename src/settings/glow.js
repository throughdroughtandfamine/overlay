// The light in the window: the pictures on screen, shrunk to a few pixels, melted together
// and laid under the interface. Baked once into a small bitmap, so it costs nothing at rest.
(function () {
  const COLS = 6, ROWS = 4;
  const W = 256, H = 160;
  const root = document.getElementById('glow');
  const surface = (w, h) => Object.assign(document.createElement('canvas'), { width: w, height: h });
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  let last = '';

  // 1% noise, or the dark colours show stripes
  const n = surface(128, 128);
  const nc = n.getContext('2d');
  const grain = nc.createImageData(128, 128);
  for (let i = 0; i < grain.data.length; i += 4) {
    grain.data[i] = grain.data[i + 1] = grain.data[i + 2] = Math.random() < 0.5 ? 0 : 255;
    grain.data[i + 3] = Math.random() * 6;
  }
  nc.putImageData(grain, 0, 0);
  root.style.setProperty('--grain', `url(${n.toDataURL()})`);

  // Text has to stay readable on it: a white picture gives a grey light, not a white one.
  const MAX = 0.25;
  const lin = (v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  function tame(ctx, w) {
    const d = ctx.getImageData(0, 0, w, ROWS);
    for (let i = 0; i < d.data.length; i += 4) {
      const lum = 0.2126 * lin(d.data[i]) + 0.7152 * lin(d.data[i + 1]) + 0.0722 * lin(d.data[i + 2]);
      if (lum <= MAX) continue;
      const k = (MAX / lum) ** (1 / 2.2);
      for (let j = 0; j < 3; j++) d.data[i + j] *= k;
    }
    ctx.putImageData(d, 0, 0);
  }

  // pictures: functions that draw themselves into (ctx, x, y, w, h). None: plain black.
  function set(pictures) {
    const px = surface(COLS * Math.max(1, pictures.length), ROWS);
    const pc = px.getContext('2d', { willReadFrequently: true });
    pictures.forEach((draw, i) => draw(pc, i * COLS, 0, COLS, ROWS));
    tame(pc, px.width);
    const key = pictures.length ? px.toDataURL() : '';
    if (key === last) return;
    last = key;
    const old = [...root.children];
    const c = surface(W, H);
    if (pictures.length) {
      const g = c.getContext('2d');
      g.filter = 'blur(26px) saturate(1.45)';
      g.imageSmoothingQuality = 'high';
      g.drawImage(px, -50, -50, W + 100, H + 100); // past the edges, or the blur darkens them
      g.filter = 'none';
      const veil = g.createLinearGradient(0, 0, 0, H);
      for (const [at, shown] of [[0, 0.46], [0.25, 0.34], [0.5, 0.13], [1, 0.09]]) veil.addColorStop(at, `rgba(12, 12, 14, ${1 - shown})`);
      g.fillStyle = veil;
      g.fillRect(0, 0, W, H);
    }
    root.append(c);
    const done = () => old.forEach((o) => o.remove());
    if (still.matches || !old.length) return done();
    c.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 300, easing: 'cubic-bezier(0.33, 1, 0.68, 1)' }).onfinish = done;
  }

  self.GKGlow = { set };
})();
