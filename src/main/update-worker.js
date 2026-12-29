// One update check, in its own short-lived process (see updater.js):
//   node update-worker.js <config dir> <running version>
// Asks GitHub for the newest release, downloads its installer and checks it against the
// SHA-256 GitHub publishes for it. Sends nothing but the request itself. Prints one JSON
// status per line.
const crypto = require('crypto');
const fs = require('fs');
const { Transform } = require('stream');
const { pipeline } = require('stream/promises');
const u = require('./updater');

const MAX_BYTES = 400 * 1024 * 1024;

async function get(url, ms) {
  const res = await fetch(url, { headers: { 'User-Agent': 'GlassKeys' }, signal: AbortSignal.timeout(ms) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res;
}

async function update({ dir, version, report, canInstall = u.installable(), api = `https://api.github.com/repos/${u.REPO}/releases/latest`, files = `https://github.com/${u.REPO}/releases/download/` }) {
  const rel = await (await get(api, 20000)).json();
  const next = String(rel.tag_name || '').replace(/^v/, '');
  if (!u.newer(next, version)) return report({ state: 'current' });
  const asset = (rel.assets || []).find((a) => a.name === 'GlassKeys-Setup.exe');
  const sum = asset && /^sha256:([0-9a-f]{64})$/.exec(asset.digest || '');
  if (!canInstall || !sum || !String(asset.browser_download_url).startsWith(files)) return report({ state: 'available', version: next });

  const old = u.readPending(dir);
  const file = u.setupFile(dir, next);
  if (old && old.version === next && old.sha256 === sum[1] && (await u.sha256(file)) === sum[1]) {
    return report({ state: old.tried ? 'failed' : 'ready', version: next });
  }
  report({ state: 'downloading', version: next });
  fs.rmSync(u.folder(dir), { recursive: true, force: true });
  fs.mkdirSync(u.folder(dir), { recursive: true });
  const hash = crypto.createHash('sha256');
  let size = 0;
  const part = file + '.part';
  await pipeline((await get(asset.browser_download_url, 30 * 60 * 1000)).body, new Transform({
    transform(chunk, enc, cb) {
      size += chunk.length;
      hash.update(chunk);
      cb(size > MAX_BYTES ? new Error('too large') : null, chunk);
    }
  }), fs.createWriteStream(part));
  if (hash.digest('hex') !== sum[1]) {
    fs.rmSync(part, { force: true });
    throw new Error('checksum mismatch');
  }
  fs.renameSync(part, file);
  u.writePending(dir, { version: next, sha256: sum[1] });
  report({ state: 'ready', version: next });
}

module.exports = { update };

if (require.main === module) {
  const report = (s) => process.stdout.write(JSON.stringify(s) + '\n');
  update({ dir: process.argv[2], version: process.argv[3], report }).catch(() => report({ state: 'error' }));
}
