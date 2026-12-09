// Generates the GlassKeys icons (no dependencies): a glassy rounded key with a
// lit dot. Writes build/icon.png (512 px, electron-builder makes the .ico from
// it) and src/assets/tray.png + tray@2x.png.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

function crc32(buf) {
  let c;
  const table = crc32.table || (crc32.table = Array.from({ length: 256 }, (_, n) => {
    c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  }));
  let crc = 0xffffffff;
  for (const b of buf) crc = table[(crc ^ b) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function png(size, pixel) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (size * 4 + 1)] = 0;
    for (let x = 0; x < size; x++) {
      const [r, g, b, a] = pixel((x + 0.5) / size, (y + 0.5) / size, 1 / size);
      const o = y * (size * 4 + 1) + 1 + x * 4;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b; raw[o + 3] = a;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(crc32(td));
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

// .ico with 32-bit BMP entries (the native tray loads it with LoadImage).
function ico(sizes, pixel) {
  const imgs = sizes.map((size) => {
    const hdr = Buffer.alloc(40);
    hdr.writeUInt32LE(40, 0);
    hdr.writeInt32LE(size, 4);
    hdr.writeInt32LE(size * 2, 8); // colour + mask
    hdr.writeUInt16LE(1, 12);
    hdr.writeUInt16LE(32, 14);
    const px = Buffer.alloc(size * size * 4);
    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const [r, g, b, a] = pixel((x + 0.5) / size, (y + 0.5) / size, 1 / size);
        const o = ((size - 1 - y) * size + x) * 4; // bottom-up BGRA
        px[o] = b; px[o + 1] = g; px[o + 2] = r; px[o + 3] = a;
      }
    }
    const mask = Buffer.alloc(Math.ceil(size / 32) * 4 * size);
    return { size, data: Buffer.concat([hdr, px, mask]) };
  });
  const head = Buffer.alloc(6 + 16 * imgs.length);
  head.writeUInt16LE(1, 2);
  head.writeUInt16LE(imgs.length, 4);
  let off = head.length;
  imgs.forEach((im, i) => {
    const e = 6 + i * 16;
    head[e] = im.size; head[e + 1] = im.size;
    head.writeUInt16LE(1, e + 4);
    head.writeUInt16LE(32, e + 6);
    head.writeUInt32LE(im.data.length, e + 8);
    head.writeUInt32LE(off, e + 12);
    off += im.data.length;
  });
  return Buffer.concat([head, ...imgs.map((im) => im.data)]);
}

// signed distance to a rounded box
function sdBox(x, y, cx, cy, hw, hh, r) {
  const qx = Math.abs(x - cx) - hw + r;
  const qy = Math.abs(y - cy) - hh + r;
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - r;
}

const cov = (d, px) => Math.min(1, Math.max(0, 0.5 - d / px));
const mix = (c, k) => c.map((v) => v + (255 - v) * k);

function icon(x, y, px) {
  const outer = sdBox(x, y, 0.5, 0.5, 0.44, 0.44, 0.14);
  const a = cov(outer, px);
  if (a <= 0) return [0, 0, 0, 0];
  const t = (y - 0.06) / 0.88;
  let c = [36 - 16 * t, 39 - 16 * t, 48 - 16 * t];
  // thin light rim, brighter at the top (glass edge)
  const rimBand = 1 - cov(outer + Math.max(px * 1.5, 0.018), px);
  c = mix(c, rimBand * (0.12 + 0.3 * (1 - t)));
  // top sheen
  c = mix(c, 0.06 * Math.max(0, 1 - t * 2));
  // lit dot (mouse indicator) with a soft halo
  const dd = Math.hypot(x - 0.62, y - 0.38);
  c = mix(c, Math.max(cov(dd - 0.11, px), Math.max(0, 1 - dd / 0.28) * 0.3));
  // spacebar
  c = mix(c, 0.92 * cov(sdBox(x, y, 0.5, 0.72, 0.27, 0.055, 0.05), px));
  return [Math.round(c[0]), Math.round(c[1]), Math.round(c[2]), Math.round(a * 255)];
}

const root = path.join(__dirname, '..');
fs.mkdirSync(path.join(root, 'build'), { recursive: true });
fs.mkdirSync(path.join(root, 'src', 'assets'), { recursive: true });
fs.writeFileSync(path.join(root, 'build', 'icon.png'), png(512, icon));
fs.writeFileSync(path.join(root, 'src', 'assets', 'tray.png'), png(16, icon));
fs.writeFileSync(path.join(root, 'src', 'assets', 'tray@2x.png'), png(32, icon));
fs.writeFileSync(path.join(root, 'src', 'assets', 'icon.png'), png(256, icon));
fs.writeFileSync(path.join(root, 'src', 'assets', 'tray.ico'), ico([16, 20, 24, 32, 48], icon));
console.log('icons written');
