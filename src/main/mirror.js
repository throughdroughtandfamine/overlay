// The UI process's view of the background: the core API that ipc.js and
// overlay-window.js use, served from the last state snapshot plus RPC calls.
const { EventEmitter } = require('events');
const GKLayout = require('../shared/layout');

function createMirror(peer) {
  const events = new EventEmitter();
  let s = null;
  const ready = new Promise((resolve) => {
    peer.on('state', (snap) => {
      const first = !s;
      s = snap;
      if (first) resolve();
      events.emit('change');
    });
  });

  return {
    events,
    ready,
    peer,
    store: {
      get: () => s.config,
      get file() { return s.files.config; },
      get themesDir() { return s.files.themes; },
      get imagesDir() { return s.files.images; }
    },
    server: { status: () => ({ listening: s.status.listening, port: s.status.port, lan: s.status.lan }) },
    status: () => s.status,
    themes: () => s.themes,
    theme: () => s.theme,
    profileName: () => s.profileName,
    profile: () => s.config.profiles[s.profileName] || s.config.profiles[s.config.activeProfile],
    outerSize: () => GKLayout.outerSize((s.config.profiles[s.profileName] || s.config.profiles[s.config.activeProfile]).layout, s.theme),
    isEdit: () => s.edit,
    isHidden: () => s.hidden,
    save: (c) => peer.request('save', c),
    savePosition: (key, pos) => peer.request('savePosition', key, pos),
    setEdit: (on) => peer.request('setEdit', on),
    checkUpdate: () => peer.request('checkUpdate'),
    installUpdate: () => peer.request('installUpdate'),
    captureNext: () => peer.request('captureKey'),
    quitAll: () => peer.request('quit')
  };
}

module.exports = { createMirror };
