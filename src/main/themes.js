// Theme loading and resolution. Built-in themes live in src/themes; users can
// drop more *.json files into <userData>/themes (same format).
const fs = require('fs');
const path = require('path');

const BUILTIN_DIR = path.join(__dirname, '..', 'themes');
const DEFAULT_THEME = 'clear-glass';

function readThemes(dir) {
  const out = {};
  let files = [];
  try {
    files = fs.readdirSync(dir).filter((f) => f.endsWith('.json'));
  } catch (err) {
    return out;
  }
  for (const f of files) {
    try {
      const t = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (t && typeof t === 'object' && t.colors) out[path.basename(f, '.json')] = t;
    } catch (err) {
      // A broken user theme is skipped, not fatal.
    }
  }
  return out;
}

// Themes no longer offered: they still load, so an overlay using one keeps its look.
function loadThemes(userDir) {
  const old = readThemes(path.join(BUILTIN_DIR, 'retired'));
  for (const t of Object.values(old)) t.retired = true;
  return Object.assign(old, readThemes(BUILTIN_DIR), userDir ? readThemes(userDir) : {});
}

// Base theme + per-profile overrides (colors merged key by key).
function resolveTheme(themes, id, overrides) {
  const base = themes[id] || themes[DEFAULT_THEME];
  const o = overrides || {};
  const t = Object.assign({}, base, o);
  t.colors = Object.assign({}, base.colors, o.colors || {});
  t.id = themes[id] ? id : DEFAULT_THEME;
  return t;
}

module.exports = { loadThemes, resolveTheme, DEFAULT_THEME };
