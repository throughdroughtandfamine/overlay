const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const WebSocket = require('ws');
const { normalize, SCHEMA } = require('../src/main/schema');
const { clean, createProfile, renameProfile, deleteProfile, exportProfile, importProfile } = require('../src/main/config');
const { defaultConfig, defaultLayout } = require('../src/main/defaults');
const { createCore } = require('../src/main/core');
const { loadThemes } = require('../src/main/themes');

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'glasskeys-'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

test('schema layout default matches defaults.js', () => {
  assert.deepStrictEqual(SCHEMA.definitions.profile.properties.layout.default, defaultLayout());
});

test('a minimal profile is filled from schema defaults', () => {
  const w = [];
  const c = clean({ profiles: { Mine: { theme: 'neon-glass' } } }, w);
  assert.strictEqual(c.activeProfile, 'Mine');
  assert.strictEqual(c.server.port, 8766);
  assert.strictEqual(c.server.lan, false, 'LAN access is off by default');
  assert.strictEqual(c.profiles.Mine.layout.keys.length, 13);
  assert.strictEqual(c.profiles.Mine.layout.mouse.movement.style, 'spring');
  assert.strictEqual(c.profiles.Mine.animation.preset, 'smooth');
});

test('bad values are clamped or replaced, with warnings', () => {
  const w = [];
  const raw = defaultConfig();
  raw.server.port = 80;
  raw.profiles.Default.layout.mouse.movement.style = 'wobble';
  raw.profiles.Default.layout.mouse.movement.stiffness = 99999;
  raw.profiles.Default.layout.keys.push({ label: 'X', codes: [] });
  raw.profiles.Default.typo = 1;
  const c = clean(raw, w);
  assert.strictEqual(c.server.port, 1024);
  assert.strictEqual(c.profiles.Default.layout.mouse.movement.style, 'spring');
  assert.strictEqual(c.profiles.Default.layout.mouse.movement.stiffness, 2000);
  assert.strictEqual(c.profiles.Default.layout.keys.length, 13, 'key without codes dropped');
  assert.ok(w.length >= 5, w.join('\n'));
});

test('default config is valid without warnings', () => {
  const w = [];
  clean(defaultConfig(), w);
  assert.deepStrictEqual(w, []);
});

test('built-in themes are complete and valid', () => {
  const themes = loadThemes();
  assert.strictEqual(Object.values(themes).filter((t) => !t.retired).length, 13);
  assert.strictEqual(Object.values(themes).filter((t) => t.retired).length, 30); // still load for overlays that use one
  const required = ['idle', 'idleBorder', 'idleText', 'highlight', 'highlightEdge', 'pressed', 'pressedBorder', 'pressedText', 'glow', 'panel', 'ring', 'indicator', 'indicatorGlow'];
  for (const [id, t] of Object.entries(themes)) {
    const w = [];
    delete t.retired;
    normalize(t, { $ref: '#/definitions/theme' }, id, w);
    assert.deepStrictEqual(w, [], id);
    for (const k of required) assert.ok(t.colors[k], `${id} colors.${k}`);
    for (const k of ['cap', 'effect', 'plate', 'font']) assert.ok(t[k], `${id} ${k}`); // a complete look
  }
});

test('profile helpers: create, rename, delete, export/import', () => {
  let c = clean(defaultConfig(), []);
  const created = createProfile(c, 'CS2', 'Default');
  c = created.config;
  c = renameProfile(c, 'CS2', 'Counter-Strike');
  assert.ok(c.profiles['Counter-Strike']);
  const exported = JSON.parse(JSON.stringify(exportProfile(c, 'Counter-Strike')));
  const imported = importProfile(c, exported);
  assert.strictEqual(imported.name, 'Counter-Strike 2');
  assert.deepStrictEqual(imported.config.profiles['Counter-Strike 2'], c.profiles['Counter-Strike']);
  c = deleteProfile(imported.config, 'Counter-Strike');
  c = deleteProfile(deleteProfile(c, 'Counter-Strike 2'), 'Default');
  assert.deepStrictEqual(Object.keys(c.profiles), ['Default'], 'the last profile cannot be deleted');
  assert.throws(() => importProfile(c, 'nope'));
});

test('hot reload: editing config.json updates connected overlays live; broken JSON keeps last good', async () => {
  const dir = tmp();
  const core = createCore({ configDir: dir });
  const errors = [];
  core.events.on('error', (e) => errors.push(e));
  // use a free port
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(Object.assign(defaultConfig(), { server: { port: 18766 + Math.floor(Math.random() * 1000), lan: false } })));
  await core.start({ withInput: false });
  const port = core.server.status().port;
  try {
    const msgs = [];
    const ws = new WebSocket(`ws://127.0.0.1:${port}/?role=preview`);
    ws.on('message', (d) => msgs.push(JSON.parse(d)));
    await new Promise((r) => ws.on('open', r));
    await wait(100);
    assert.strictEqual(msgs[0].theme.id, 'clear-glass');

    const file = path.join(dir, 'config.json');
    const cfg = JSON.parse(fs.readFileSync(file, 'utf8'));
    cfg.profiles.Default.theme = 'neon-glass';
    cfg.profiles.Default.themeOverrides = { keySize: 70 };
    fs.writeFileSync(file, JSON.stringify(cfg, null, 2));
    await wait(600);
    const last = msgs.filter((m) => m.t === 'config').pop();
    assert.strictEqual(last.theme.id, 'neon-glass');
    assert.strictEqual(last.theme.keySize, 70);

    fs.writeFileSync(file, '{ "profiles": ');
    await wait(600);
    assert.ok(errors.some((e) => /not valid JSON/.test(e)), errors.join());
    assert.strictEqual(core.theme().id, 'neon-glass', 'kept the last good settings');
    assert.strictEqual(fs.readFileSync(file, 'utf8'), '{ "profiles": ', 'never overwrites the user file');
    ws.close();
  } finally {
    await core.stop();
  }
});

test('example profiles import cleanly', () => {
  const dir = path.join(__dirname, '..', 'profiles');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.glasskeys.json'));
  assert.ok(files.length >= 4);
  let c = clean(defaultConfig(), []);
  for (const f of files) {
    const r = importProfile(c, JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')));
    assert.deepStrictEqual(r.warnings, [], f);
    c = r.config;
  }
  assert.strictEqual(Object.keys(c.profiles).length, files.length + 1);
});

test('a settings save never overwrites the overlay window position saved meanwhile', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(Object.assign(defaultConfig(), { server: { port: 19766 + Math.floor(Math.random() * 1000), lan: false } })));
  const core = createCore({ configDir: dir });
  await core.start({ withInput: false });
  try {
    const stale = JSON.parse(JSON.stringify(core.store.get())); // what the settings window holds
    core.savePosition('id:1', { fx: 0.25, fy: 1 }); // user dragged the overlay window
    stale.profiles.Default.theme = 'frost';
    core.save(stale);
    const saved = JSON.parse(fs.readFileSync(path.join(dir, 'config.json'), 'utf8'));
    assert.deepStrictEqual(saved.overlayWindow.positions['id:1'], { fx: 0.25, fy: 1 });
    assert.strictEqual(saved.profiles.Default.theme, 'frost');
  } finally {
    await core.stop();
  }
});

test('every bundled layout is valid, uses known keys and a bundled theme', () => {
  const { KNOWN } = require('../src/shared/keys');
  const known = new Set(KNOWN);
  const themes = new Set(fs.readdirSync(path.join(__dirname, '../src/themes')).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')));
  const dir = path.join(__dirname, '../profiles');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.glasskeys.json'))) {
    const { profile } = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
    const w = [];
    const c = clean({ activeProfile: 'P', profiles: { P: profile } }, w);
    assert.deepStrictEqual(w, [], f);
    assert.strictEqual(c.profiles.P.layout.keys.length, profile.layout.keys.length, f);
    assert.ok(themes.has(profile.theme), `${f}: theme ${profile.theme}`);
    for (const k of profile.layout.keys) for (const code of k.codes) assert.ok(known.has(code), `${f}: ${code}`);
  }
});

test('removed settings migrate quietly: per-game rules, ergo mouse, retired themes', () => {
  const raw = defaultConfig();
  raw.gameProfiles = [{ process: 'cs2.exe', profile: 'Default' }];
  raw.profiles.Default.layout.mouse.shape = 'ergo';
  raw.profiles.Default.theme = 'sakura';
  const w = [];
  const c = clean(raw, w);
  assert.deepStrictEqual(w, []);
  assert.strictEqual(c.gameProfiles, undefined);
  assert.strictEqual(c.profiles.Default.layout.mouse.shape, 'mouse');
  assert.strictEqual(c.profiles.Default.theme, 'coral-reef');
  raw.profiles.Default.layout.mouse.shape = 'sleek';
  assert.strictEqual(clean(raw, []).profiles.Default.layout.mouse.shape, 'pro');
});

test('a key colour must be #rrggbb', () => {
  const raw = defaultConfig();
  raw.profiles.Default.layout.keys[0].color = '#ff5f6d';
  raw.profiles.Default.layout.keys[1].color = 'red;background:url(x)';
  const w = [];
  const c = clean(raw, w);
  assert.strictEqual(c.profiles.Default.layout.keys[0].color, '#ff5f6d');
  assert.strictEqual(c.profiles.Default.layout.keys[1].color, undefined);
  assert.strictEqual(w.length, 1);
});

test('every Look names a bundled layout and theme', () => {
  const themes = loadThemes();
  const dir = path.join(__dirname, '../profiles');
  const names = new Set(['Default'].concat(fs.readdirSync(dir).filter((x) => x.endsWith('.glasskeys.json')).map((f) => JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')).name)));
  const looks = require('../src/looks.json');
  assert.ok(looks.length >= 8);
  for (const l of looks) {
    assert.ok(names.has(l.layout), `${l.name}: layout ${l.layout}`);
    assert.ok(themes[l.theme] && !themes[l.theme].retired, `${l.name}: theme ${l.theme}`);
    assert.ok(['left', 'right', 'below', 'none'].includes(l.mouse), `${l.name}: mouse ${l.mouse}`);
  }
});

test('a busy port at startup is reported, not fatal; the next port works', async () => {
  const blocker = require('net').createServer();
  await new Promise((r) => blocker.listen(0, '127.0.0.1', r));
  const dir = tmp();
  const cfg = defaultConfig();
  cfg.server.port = blocker.address().port;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
  const core = createCore({ configDir: dir });
  await core.start({ withInput: false });
  assert.match(core.status().error, /already in use/);
  // two quick changes: only the last one may stay open
  const base = 21000 + Math.floor(Math.random() * 9000);
  const at = (port, lan) => Object.assign({}, core.store.get(), { server: Object.assign({}, core.store.get().server, { port, lan }) });
  core.save(at(base, true));
  core.save(at(base + 1, false));
  for (let i = 0; i < 40 && core.status().port !== base + 1; i++) await wait(50);
  assert.strictEqual(core.status().port, base + 1);
  assert.strictEqual(core.status().lan, false);
  const open = await new Promise((r) => { const s = require('net').connect(base, '127.0.0.1', () => { s.destroy(); r(true); }); s.on('error', () => r(false)); });
  assert.strictEqual(open, false, 'the first port is closed');
  await core.stop();
  blocker.close();
});

test('a config with a typo is kept as config.json.bad before a save replaces it', async () => {
  const dir = tmp();
  const broken = '{ "profiles": { "Mine": { } }, oops';
  fs.writeFileSync(path.join(dir, 'config.json'), broken);
  const core = createCore({ configDir: dir });
  await core.start({ withInput: false });
  assert.ok(core.status().configError);
  core.savePosition('x', { anchor: 'br', dx: 0, dy: 0 });
  assert.strictEqual(fs.readFileSync(path.join(dir, 'config.json.bad'), 'utf8'), broken);
  await core.stop();
});
