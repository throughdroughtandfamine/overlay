// Everything except windows: config, themes, hub, server and input.
// Electron-free, so tests and benchmarks can run it.
const path = require('path');
const { EventEmitter } = require('events');
const { createConfigStore } = require('./config');
const { loadThemes, resolveTheme } = require('./themes');
const { createHub } = require('./hub');
const { createServer } = require('./server');
const { pruneImages } = require('./images');
const GKKeys = require('../shared/keys');
const GKLayout = require('../shared/layout');

const SRC_DIR = path.join(__dirname, '..');

function createCore({ configDir, createInput = require('./input').createInput }) {
  const events = new EventEmitter();
  events.on('error', () => {}); // status() carries the message; an unheard 'error' would throw
  let themes = {};
  let edit = false;
  let hidden = false; // hotkey "hide overlay": nothing is shown or forwarded
  let capture = null; // one-shot key capture for the layout editor
  let input = null;

  const store = createConfigStore({
    dir: configDir,
    onChange: () => apply('file'),
    onError: (msg) => events.emit('error', msg)
  });

  const hub = createHub({ readMotion: () => (input ? input.readMotion() : { dx: 0, dy: 0 }) });

  function profileName() {
    const c = store.get();
    return c.activeProfile;
  }

  function profile() {
    return store.get().profiles[profileName()];
  }

  // An OBS source can be pinned to a profile (?profile=<name>); a name that is gone shows the active one.
  const named = (name) => (name !== undefined && Object.hasOwn(store.get().profiles, name) ? name : profileName());

  function theme(p = profile()) {
    return resolveTheme(themes, p.theme, p.themeOverrides);
  }

  function configMessage(name) {
    const p = store.get().profiles[named(name)];
    return { t: 'config', name: named(name), profile: { layout: p.layout, animation: p.animation, background: p.background }, theme: theme(p), edit, hidden };
  }

  const server = createServer({ srcDir: SRC_DIR, imagesDir: store.imagesDir, hub, getConfigMessage: configMessage, getView: (name) => (name === undefined ? null : viewOf(store.get().profiles[named(name)])), onSources: syncMotion });

  function movementShown(p) {
    const m = p.layout.mouse;
    return Boolean(m && m.show && m.movement && m.movement.show);
  }

  // What a profile's overlay may receive: only the keys its layout shows.
  const viewOf = (p) => ({ names: hidden ? [] : GKLayout.inputNames(p.layout, GKKeys.expand), motion: movementShown(p) && !hidden });

  function syncMotion() {
    if (input) input.setMotion(!hidden && [undefined, ...server.pinned()].some((n) => movementShown(store.get().profiles[named(n)])));
  }

  let serverOpts = null;
  let stopped = false;
  let serverQueue = Promise.resolve();
  // One change at a time: overlapping restarts could leave an old port (or LAN access) open.
  const syncServer = () => (serverQueue = serverQueue.then(applyServer));
  async function applyServer() {
    if (stopped) return;
    const s = store.get().server;
    if (serverOpts && serverOpts.port === s.port && serverOpts.lan === s.lan && server.status().listening) return;
    serverOpts = { port: s.port, lan: s.lan };
    try {
      await server.restart(serverOpts);
    } catch (err) {
      events.emit('error', server.status().error);
    }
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
    const v = viewOf(profile());
    hub.setFilter(v.names, v.motion);
    syncMotion();
    syncServer().then(() => server.broadcastConfig());
    events.emit('change', reason);
  }

  return {
    events,
    store,
    hub,
    server,
    async start({ withInput = true } = {}) {
      store.load();
      if (!store.error()) pruneImages(store.imagesDir, configDir); // no settings window yet, so nothing to undo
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
      if (input) input.stop();
      store.close();
      stopped = true;
      await serverQueue; // a restart under way would open the port again
      await server.close();
    },
    save(next) {
      // Window positions are app-managed (savePosition); a settings save carries a stale copy.
      const positions = store.get().overlayWindow.positions;
      const c = store.save(Object.assign({}, next, { overlayWindow: Object.assign({}, next.overlayWindow, { positions }) }));
      apply('save');
      return c;
    },
    // On-screen window position for one monitor; the most recent one is listed last.
    savePosition(key, pos) {
      const c = JSON.parse(JSON.stringify(store.get()));
      delete c.overlayWindow.positions[key];
      c.overlayWindow.positions[key] = pos;
      return store.save(c);
    },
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
    profileName,
    profile,
    theme,
    themes: () => themes,
    status() {
      return Object.assign({ sources: server.obsSourceCount(), motion: input ? input.motionSource() : 'off', capture: input ? input.captureMode() : 'off', keyLabels: input && input.keyLabels ? input.keyLabels() : {}, profile: profileName(), configError: store.error(), warnings: store.warnings() }, server.status());
    }
  };
}

module.exports = { createCore };
