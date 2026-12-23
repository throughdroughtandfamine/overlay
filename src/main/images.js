// User images for the overlay background. Copied into the config folder under a name
// made from their contents, so the config never holds a path from the user's PC.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const MAX_BYTES = 8 * 1024 * 1024;
const NAME = /^[a-f0-9]{16}\.(png|jpg|webp)$/; // the only names the server will serve

// Type from the file's first bytes, never from its name.
function sniff(buf) {
  if (buf.length > 8 && buf.readUInt32BE(0) === 0x89504e47) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

// Stores the image; returns its name, or throws with a short reason.
function saveImage(dir, buf) {
  if (buf.length > MAX_BYTES) throw new Error('Image is over 8 MB');
  const ext = sniff(buf);
  if (!ext) throw new Error('Not a PNG, JPG or WebP image');
  const name = crypto.createHash('sha256').update(buf).digest('hex').slice(0, 16) + '.' + ext;
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, name);
  if (fs.existsSync(file) && fs.statSync(file).size === buf.length) {
    fs.utimesSync(file, new Date(), new Date()); // picked again: its age restarts (see pruneImages)
    return name;
  }
  fs.writeFileSync(file + '.tmp', buf);
  fs.renameSync(file + '.tmp', file);
  return name;
}

// Deletes images no config file mentions, once they are a month old. Looks at the raw
// text of every config.json* in the folder, so hand-made backups keep theirs.
const KEEP_MS = 30 * 24 * 3600 * 1000;
function pruneImages(dir, configDir) {
  try {
    if (!fs.existsSync(dir)) return;
    const used = fs.readdirSync(configDir).filter((f) => f.startsWith('config.json')).map((f) => fs.readFileSync(path.join(configDir, f), 'utf8')).join('\n');
    for (const f of fs.readdirSync(dir)) {
      const file = path.join(dir, f);
      if (NAME.test(f) && !used.includes(f) && Date.now() - fs.statSync(file).mtimeMs > KEEP_MS) fs.unlinkSync(file);
    }
  } catch (err) { /* tidying up must never stop a start */ }
}

function readImage(dir, name) {
  return NAME.test(name) ? fs.readFileSync(path.join(dir, name)) : null;
}

module.exports = { MAX_BYTES, NAME, sniff, saveImage, readImage, pruneImages };
