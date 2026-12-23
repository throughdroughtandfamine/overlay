// The one JSON config: atomic saves and hot reload. Writes settings only, never input.
const fs = require('fs');
const path = require('path');
const { normalize } = require('./schema');
const { fitMouse } = require('../shared/layout');
const { defaultConfig, defaultProfile } = require('./defaults');

const SCHEMA_FILE = path.join(__dirname, '..', 'config.schema.json');

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

// Normalize and repair cross-field invariants (at least one profile, valid
// active profile, game rules pointing at existing profiles).
// Settings removed in later versions, dropped quietly (no warning).
const RETIRED = { holo: 'velvet', sakura: 'coral-reef', mint: 'glacier', champagne: 'gold-line' };

function migrate(raw) {
  if (!raw || typeof raw !== 'object') return raw;
  raw = Object.assign({}, raw);
  delete raw.gameProfiles; // per-game switching, removed in 0.8
  for (const p of Object.values(raw.profiles || {})) {
    const m = p && p.layout && p.layout.mouse;
    if (m && m.shape === 'ergo') m.shape = 'mouse'; // ergo mouse, removed in 0.8
    if (m && m.shape === 'sleek') m.shape = 'pro'; // sleek, float and compact, replaced in 0.12
    if (m && m.shape === 'float') m.shape = 'contour';
    if (m && m.shape === 'compact') m.shape = 'mouse';
    if (p && RETIRED[p.theme]) p.theme = RETIRED[p.theme]; // themes replaced in 0.10
  }
  return raw;
}

function clean(raw, warnings) {
  raw = migrate(raw);
  const c = normalize(raw, undefined, '', warnings);
  if (!c) return null;
  if (Object.keys(c.profiles).length === 0) {
    warnings.push('profiles: no profiles, added "Default"');
    c.profiles.Default = normalize(defaultProfile(), { $ref: '#/definitions/profile' });
  }
  for (const p of Object.values(c.profiles)) fitMouse(p.layout); // auto-sized mice follow the keys
  if (!c.profiles[c.activeProfile]) {
    const first = Object.keys(c.profiles)[0];
    warnings.push(`activeProfile: "${c.activeProfile}" does not exist, using "${first}"`);
    c.activeProfile = first;
  }
  return c;
}

function createConfigStore({ dir, onChange = () => {}, onError = () => {} }) {
  const file = path.join(dir, 'config.json');
  let current = null;
  let warnings = [];
  let lastText = null;
  let error = null;
  let watchers = [];
  let unread = false; // the file holds something we could not use: keep a copy before replacing it

  function writeText(text) {
    if (unread) fs.copyFileSync(file, file + '.bad');
    const tmp = file + '.tmp';
    const fd = fs.openSync(tmp, 'w');
    try {
      fs.writeSync(fd, text);
      fs.fsyncSync(fd); // or a power cut can leave an empty file
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(tmp, file);
    unread = false;
    lastText = text;
  }

  // Returns the new config if the file changed and is valid, else null.
  function readFile() {
    let text;
    try {
      text = fs.readFileSync(file, 'utf8');
    } catch (err) {
      return null;
    }
    if (text === lastText) return null;
    lastText = text;
    unread = true;
    let raw;
    try {
      raw = JSON.parse(text.replace(/^﻿/, ''));
    } catch (err) {
      error = `config.json is not valid JSON (${err.message}). Keeping the last good settings.`;
      return null;
    }
    const w = [];
    const c = clean(raw, w);
    if (!c) {
      error = 'config.json is missing required settings. Keeping the last good settings.';
      return null;
    }
    current = c;
    warnings = w;
    error = null;
    unread = false;
    return c;
  }

  function load() {
    fs.mkdirSync(dir, { recursive: true });
    fs.mkdirSync(path.join(dir, 'themes'), { recursive: true });
    try {
      fs.copyFileSync(SCHEMA_FILE, path.join(dir, 'config.schema.json'));
    } catch (err) { /* editor validation only */ }
    if (!fs.existsSync(file)) {
      const w = [];
      current = clean(Object.assign(defaultConfig(), { welcome: true }), w); // first run
      writeText(JSON.stringify(current, null, 2) + '\n');
      return current;
    }
    if (!readFile()) {
      // unreadable on startup: run on defaults, but never overwrite the user's file
      current = clean(defaultConfig(), []);
      unread = true;
      error = error || 'config.json could not be read. Using default settings.';
    }
    return current;
  }

  function save(next) {
    const w = [];
    const c = clean(clone(next), w);
    if (!c) throw new Error('Invalid settings');
    try {
      writeText(JSON.stringify(c, null, 2) + '\n');
    } catch (err) {
      error = `Settings could not be saved (${err.code || err.message}).`;
      throw err;
    }
    current = c;
    warnings = w;
    error = null;
    return c;
  }

  function watch({ onThemes } = {}) {
    let timer = null;
    const reload = () => {
      const c = readFile();
      if (c) onChange(c);
      else if (error) onError(error);
    };
    watchers.push(fs.watch(dir, (event, name) => {
      if (name && name !== 'config.json') return;
      clearTimeout(timer);
      timer = setTimeout(reload, 120); // editors write in several steps
    }).on('error', () => {})); // the folder was deleted: no hot reload
    if (onThemes) {
      let ttimer = null;
      watchers.push(fs.watch(path.join(dir, 'themes'), () => {
        clearTimeout(ttimer);
        ttimer = setTimeout(onThemes, 150);
      }).on('error', () => {}));
    }
  }

  function close() {
    for (const w of watchers) w.close();
    watchers = [];
  }

  return {
    file,
    themesDir: path.join(dir, 'themes'),
    imagesDir: path.join(dir, 'images'),
    load,
    save,
    watch,
    close,
    get: () => current,
    warnings: () => warnings,
    error: () => error
  };
}

// Profile helpers: take a config, return a new one.

function uniqueName(config, wanted) {
  const base = String(wanted || 'Profile').trim() || 'Profile';
  let name = base;
  for (let i = 2; config.profiles[name]; i++) name = `${base} ${i}`;
  return name;
}

function createProfile(config, name, copyFrom) {
  const c = clone(config);
  const n = uniqueName(c, name);
  c.profiles[n] = copyFrom && c.profiles[copyFrom] ? clone(c.profiles[copyFrom]) : defaultProfile();
  return { config: c, name: n };
}

function renameProfile(config, from, to) {
  const c = clone(config);
  if (!c.profiles[from] || from === to) return c;
  const n = uniqueName(c, to);
  const rebuilt = {};
  for (const k of Object.keys(c.profiles)) rebuilt[k === from ? n : k] = c.profiles[k];
  c.profiles = rebuilt;
  if (c.activeProfile === from) c.activeProfile = n;
  return c;
}

function deleteProfile(config, name) {
  const c = clone(config);
  if (!c.profiles[name] || Object.keys(c.profiles).length <= 1) return c;
  delete c.profiles[name];
  if (c.activeProfile === name) c.activeProfile = Object.keys(c.profiles)[0];
  return c;
}

function exportProfile(config, name) {
  return { glasskeysProfile: 1, name, profile: clone(config.profiles[name]) };
}

// Accepts the export format or a bare profile object.
function importProfile(config, data, fallbackName) {
  const isExport = data && data.glasskeysProfile && data.profile;
  const profile = isExport ? data.profile : data;
  const warnings = [];
  const p = normalize(profile, { $ref: '#/definitions/profile' }, 'profile', warnings);
  if (!p) throw new Error('Not a GlassKeys profile');
  const c = clone(config);
  const name = uniqueName(c, (isExport && data.name) || fallbackName);
  c.profiles[name] = p;
  return { config: c, name, warnings };
}

module.exports = { createConfigStore, clean, createProfile, renameProfile, deleteProfile, exportProfile, importProfile };
