// Prints the CHANGELOG.md section for a version (default: package.json's). CI uses it as release notes.
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');

function notesFor(changelog, version) {
  const m = changelog.split(/^## /m).find((s) => s.split('\n')[0].trim() === version);
  return m ? m.slice(m.indexOf('\n') + 1).trim() : null;
}

if (require.main === module) {
  const version = process.argv[2] || require(path.join(ROOT, 'package.json')).version;
  const notes = notesFor(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), version);
  if (!notes) {
    console.error(`CHANGELOG.md has no section for ${version}`);
    process.exit(1);
  }
  process.stdout.write(notes + '\n');
}

module.exports = { notesFor };
