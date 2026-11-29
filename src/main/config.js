// config.js - the one human-readable JSON config, hot-reloaded.
//
// PRIVACY: this is the only module that writes files, and it writes settings
// only (config.json, a copy of the schema, exported profiles the user asked
// for). It never receives input data.
const fs = require('fs');
const path = require('path');
const { normalize } = require('./schema');
const { defaultConfig, defaultProfile } = require('./defaults');

const SCHEMA_FILE = path.join(__dirname, '..', 'config.schema.json');

function clone(v) {
  return JSON.parse(JSON.stringify(v));
}

// Normalize and repair cross-field invariants (at least one profile, valid
// active profile, game rules pointing at existing profiles).
function clean(raw, warnings) {
  const c = normalize(raw, undefined, '', warnings);
  if (!c) return null;
  if (Object.keys(c.profiles).length === 0) {
    warnings.push('profiles: no profiles, added "Default"');
    c.profiles.Default = normalize(defaultProfile(), { $ref: '#/definitions/profile' });
  }
  if (!c.profiles[c.activeProfile]) {
    const first = Object.keys(c.profiles)[0];
    warnings.push(`activeProfile: "${c.activeProfile}" does not exist, using "${first}"`);
    c.activeProfile = first;
  }
  c.gameProfiles = c.gameProfiles.filter((g) => {
    if (c.profiles[g.profile]) return true;
    warnings.push(`gameProfiles: profile "${g.profile}" does not exist, rule for ${g.process} ignored`);
    return false;
  });
  return c;
}

function createConfigStore({ dir, onChange = () => {}, onError = () => {} }) {
  const file = path.join(dir, 'config.json');
  let current = null;
  let warnings = [];
  let lastText = null;
  let error = null;
  let watchers = [];

  function writeText(text) {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, text);
    fs.renameSync(tmp, file);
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
      current = clean(defaultConfig(), w);
      writeText(JSON.stringify(current, null, 2) + '\n');
      return current;
    }
    if (!readFile()) {
      // unreadable on startup: run on defaults, but never overwrite the user's file
      current = clean(defaultConfig(), []);
    }
    return current;
  }

  function save(next) {
    const w = [];
    const c = clean(clone(next), w);
    if (!c) throw new Error('Invalid settings');
    writeText(JSON.stringify(c, null, 2) + '\n');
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
    }));
    if (onThemes) {
      let ttimer = null;
      watchers.push(fs.watch(path.join(dir, 'themes'), () => {
        clearTimeout(ttimer);
        ttimer = setTimeout(onThemes, 150);
      }));
    }
  }

  function close() {
    for (const w of watchers) w.close();
    watchers = [];
  }

  return {
    file,
    themesDir: path.join(dir, 'themes'),
    load,
    save,
    watch,
    close,
    get: () => current,
    warnings: () => warnings,
    error: () => error
  };
}

// ---- profile helpers (pure: take a config, return a new one) ----------------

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
  for (const g of c.gameProfiles) if (g.profile === from) g.profile = n;
  return c;
}

function deleteProfile(config, name) {
  const c = clone(config);
  if (!c.profiles[name] || Object.keys(c.profiles).length <= 1) return c;
  delete c.profiles[name];
  if (c.activeProfile === name) c.activeProfile = Object.keys(c.profiles)[0];
  c.gameProfiles = c.gameProfiles.filter((g) => g.profile !== name);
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

module.exports = { createConfigStore, clean, createProfile, renameProfile, deleteProfile, exportProfile, importProfile, uniqueName };
