// core.js - everything except windows: config + themes + hub + server + input
// + per-game profile switching. Electron-free, so it runs in tests and the
// benchmark harness.
//
// PRIVACY: input flows input.js -> hub -> server -> local overlay clients and
// is dropped after each send. Nothing here logs or stores input.
const path = require('path');
const { EventEmitter } = require('events');
const { createConfigStore } = require('./config');
const { loadThemes, resolveTheme } = require('./themes');
const { createHub } = require('./hub');
const { createServer } = require('./server');
const GKKeys = require('../shared/keys');
const GKLayout = require('../shared/layout');

const SRC_DIR = path.join(__dirname, '..');
const FOREGROUND_POLL_MS = 1500;

function createCore({ configDir, createInput = require('./input').createInput }) {
  const events = new EventEmitter();
  let themes = {};
  let edit = false;
  let gameProfile = null; // profile picked by a per-game rule, or null
  let foregroundTimer = null;
  let input = null;

  const store = createConfigStore({
    dir: configDir,
    onChange: () => apply('file'),
    onError: (msg) => events.emit('error', msg)
  });

  const hub = createHub({ readMotion: () => (input ? input.readMotion() : { dx: 0, dy: 0 }) });

  function profileName() {
    const c = store.get();
    return gameProfile && c.profiles[gameProfile] ? gameProfile : c.activeProfile;
  }

  function profile() {
    return store.get().profiles[profileName()];
  }

  function theme() {
    const p = profile();
    return resolveTheme(themes, p.theme, p.themeOverrides);
  }

  function configMessage() {
    const p = profile();
    return { t: 'config', name: profileName(), profile: { layout: p.layout, animation: p.animation }, theme: theme(), edit };
  }

  const server = createServer({ srcDir: SRC_DIR, hub, getConfigMessage: configMessage });

  function movementShown(p) {
    const m = p.layout.mouse;
    return Boolean(m && m.show && m.movement && m.movement.show);
  }

  let serverOpts = null;
  async function syncServer() {
    const s = store.get().server;
    if (serverOpts && serverOpts.port === s.port && serverOpts.lan === s.lan && server.status().listening) return;
    serverOpts = { port: s.port, lan: s.lan };
    try {
      await server.restart(serverOpts);
    } catch (err) {
      events.emit('error', server.status().error);
    }
  }

  function syncForegroundPolling() {
    const rules = store.get().gameProfiles;
    const want = rules.length > 0 && input && input.hasForeground;
    if (want && !foregroundTimer) {
      foregroundTimer = setInterval(checkForeground, FOREGROUND_POLL_MS);
      foregroundTimer.unref();
    } else if (!want && foregroundTimer) {
      clearInterval(foregroundTimer);
      foregroundTimer = null;
      setGameProfile(null);
    }
  }

  function checkForeground() {
    const exe = input ? input.foregroundProcess() : null;
    if (!exe) return; // unknown (no native module) or nothing focused: keep current
    const rule = store.get().gameProfiles.find((g) => g.process.toLowerCase() === exe);
    // Our own windows (settings, overlay) must not switch the profile away.
    if (!rule && /^(glasskeys|electron)\.exe$/.test(exe)) return;
    setGameProfile(rule ? rule.profile : null);
  }

  function setGameProfile(name) {
    if (name === gameProfile) return;
    gameProfile = name;
    apply('game');
  }

  function apply(reason) {
    const p = profile();
    hub.setFilter(GKLayout.inputNames(p.layout, GKKeys.expand));
    if (input) input.setMotion(movementShown(p));
    syncServer().then(() => server.broadcastConfig());
    syncForegroundPolling();
    events.emit('change', reason);
  }

  return {
    events,
    store,
    hub,
    server,
    async start({ withInput = true } = {}) {
      store.load();
      themes = loadThemes(store.themesDir);
      store.watch({
        onThemes: () => {
          themes = loadThemes(store.themesDir);
          apply('themes');
        }
      });
      if (withInput) {
        input = createInput({ onKey: hub.key, onWheel: hub.wheel, onMotion: hub.motion });
        input.start();
      }
      await syncServer();
      apply('start');
    },
    async stop() {
      if (foregroundTimer) clearInterval(foregroundTimer);
      foregroundTimer = null;
      if (input) input.stop();
      store.close();
      await server.close();
    },
    save(next) {
      const c = store.save(next);
      apply('save');
      return c;
    },
    setEdit(on) {
      edit = Boolean(on);
      server.broadcastConfig();
    },
    isEdit: () => edit,
    configMessage,
    profileName,
    profile,
    theme,
    themes: () => themes,
    input: () => input,
    status() {
      return Object.assign({ sources: server.obsSourceCount(), motion: input ? input.motionSource() : 'off', profile: profileName(), game: gameProfile, configError: store.error(), warnings: store.warnings() }, server.status());
    }
  };
}

module.exports = { createCore };
