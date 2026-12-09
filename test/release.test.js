const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { notesFor } = require('../tools/release/notes');

const ROOT = path.join(__dirname, '..');
const pkg = require('../package.json');

test('the current version has a changelog section', () => {
  const notes = notesFor(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8'), pkg.version);
  assert.ok(notes && notes.length > 0);
});

test('package-lock.json carries the same version', () => {
  const lock = require('../package-lock.json');
  assert.strictEqual(lock.version, pkg.version);
  assert.strictEqual(lock.packages[''].version, pkg.version);
});

test('notesFor picks one section only', () => {
  const log = '# C\n\n## 1.1.0\n- b\n\n## 1.0.0\n- a\n';
  assert.strictEqual(notesFor(log, '1.1.0'), '- b');
  assert.strictEqual(notesFor(log, '1.0.0'), '- a');
  assert.strictEqual(notesFor(log, '2.0.0'), null);
});

test('installer names carry no version, so the latest link never changes', () => {
  assert.ok(!pkg.build.nsis.artifactName.includes('version'));
  assert.ok(!pkg.build.portable.artifactName.includes('version'));
});
