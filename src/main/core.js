// Everything except windows: config, themes, hub, server, input and per-game
// profiles. Electron-free, so tests and benchmarks can run it.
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
  let hidden = false; // hotkey "hide overlay": nothing is shown or forwarded
  let capture = null; // one-shot key capture for the layout editor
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

  // '' = transparent overlay window; '#rrggbb' = solid colour-key window.
  function keyColor() {
    const k = store.get().overlayWindow.keyColor;
    return /^#[0-9a-f]{6}$/i.test(k) ? k : '';
  }

  function configMessage() {
    const p = profile();
    return { t: 'config', name: profileName(), profile: { layout: p.layout, animation: p.animation }, theme: theme(), edit, hidden, keyColor: keyColor() };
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

  let captureMode = null;
  function startInput() {
    captureMode = store.get().input.capture;
    input = createInput({
      onKey(name, down) {
        if (down && capture) {
          const cb = capture;
          capture = null;
          cb(name);
        }
        hub.key(name, down);
      },
      onWheel(dir) {
        if (capture) {
          const cb = capture;
          capture = null;
          cb('wheel' + dir);
        }
        hub.wheel(dir);
      },
      onMotion: hub.motion
    }, { capture: captureMode });
    input.start();
  }

  function apply(reason) {
    if (input && store.get().input.capture !== captureMode) {
      input.stop();
      startInput();
    }
    const p = profile();
    hub.setFilter(hidden ? [] : GKLayout.inputNames(p.layout, GKKeys.expand));
    if (input) input.setMotion(movementShown(p) && !hidden);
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
      if (withInput) startInput();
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
      // Window positions are app-managed (saveQuiet); a settings save carries a stale copy.
      const positions = store.get().overlayWindow.positions;
      const c = store.save(Object.assign({}, next, { overlayWindow: Object.assign({}, next.overlayWindow, { positions }) }));
      apply('save');
      return c;
    },
    // Saves without re-sending the config to overlays (window positions).
    saveQuiet(next) {
      return store.save(next);
    },
    keyColor,
    setEdit(on) {
      edit = Boolean(on);
      server.broadcastConfig();
    },
    isEdit: () => edit,
    setHidden(on) {
      hidden = Boolean(on);
      apply('hidden');
    },
    isHidden: () => hidden,
    // Next key/button name pressed (layout editor "Press a key…"), or null after the timeout.
    captureNext(timeoutMs = 8000) {
      if (capture) capture(null); // a newer request replaces a pending one
      return new Promise((resolve) => {
        const timer = setTimeout(() => {
          capture = null;
          resolve(null);
        }, timeoutMs);
        capture = (name) => {
          clearTimeout(timer);
          resolve(name);
        };
      });
    },
    configMessage,
    foregroundProcess: () => (input ? input.foregroundProcess() : null),
    profileName,
    profile,
    theme,
    themes: () => themes,
    status() {
      return Object.assign({ sources: server.obsSourceCount(), motion: input ? input.motionSource() : 'off', capture: input ? input.captureMode() : 'off', gameSwitching: input ? input.hasForeground : false, profile: profileName(), game: gameProfile, configError: store.error(), warnings: store.warnings() }, server.status());
    }
  };
}

module.exports = { createCore };
