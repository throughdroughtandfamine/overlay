// The app around core: tray menu, hotkeys, edit/hide toggles, and the RPC the
// UI process (settings and on-screen windows) calls. Runs in the background
// process: plain Node on Windows (no Chromium), or Electron main in-process mode.

// shell: { menu(items), hotkeys([{ id, accel }]), stop() } or null (no tray).
// version: the running version, for update checks (none without it).
// launchUi(args): starts the UI process (or the in-process UI) when none is connected.
const { createUpdater } = require('./updater');

function createService({ core, shell = null, launchUi, quit, version = null, worker }) {
  let ui = null; // peer of the connected UI process
  let launching = false;
  let settingsWanted = false; // asked for settings while the UI was starting
  let crashes = [];
  const HOTKEY_IDS = { toggleEdit: 1, toggleOverlay: 2, nextProfile: 3 };
  let taken = []; // hotkeys another app holds
  const MENU = { settings: 1, quit: 2, overlay: 3, edit: 4, hide: 5, profile0: 100 };
  let profileNames = [];

  const cfg = () => core.store.get();
  const updater = version && createUpdater({ dir: require('path').dirname(core.store.file), version, enabled: () => cfg().updates === 'on', onChange: () => pushState(), worker });
  const overlayWanted = () => Boolean(cfg().overlayWindow.enabled);

  function snapshot() {
    return {
      config: cfg(),
      edit: core.isEdit(),
      hidden: core.isHidden(),
      status: Object.assign(core.status(), { taken, update: updater ? updater.status() : { state: 'idle' } }),
      themes: core.themes(),
      profileName: core.profileName(),
      theme: core.theme(),
      files: { config: core.store.file, themes: core.store.themesDir, images: core.store.imagesDir }
    };
  }

  function pushState() {
    if (ui) ui.emit('state', snapshot());
  }

  function ensureUi(settings) {
    if (settings && updater) updater.opened();
    if (ui) {
      if (settings) ui.emit('settings');
      return;
    }
    if (settings) settingsWanted = true;
    if (launching) return;
    launching = true;
    launchUi({ settings: settingsWanted, gpu: overlayWanted() });
    setTimeout(() => {
      launching = false; // it never connected: allow another try
    }, 15000).unref();
  }

  function attachUi(peer) {
    if (ui) ui.close(); // one UI at a time
    ui = peer;
    launching = false;
    peer.handle(methods);
    peer.on('close', () => {
      if (ui !== peer) return;
      ui = null;
      if (core.isEdit()) setEdit(false);
      // It went away while the on-screen window is wanted: start it again (a crash, or a GPU switch).
      if (overlayWanted() && !stopping) {
        const now = Date.now();
        crashes = crashes.filter((t) => now - t < 60000).concat(now);
        if (crashes.length <= 3) setTimeout(() => !ui && !stopping && ensureUi(false), 300);
      }
    });
    peer.emit('state', snapshot());
    if (settingsWanted) peer.emit('settings');
    settingsWanted = false;
  }

  let updates = null;
  function onChange() {
    if (overlayWanted()) ensureUi(false);
    syncHotkeys();
    syncMenu();
    pushState();
    if (updates !== cfg().updates) {
      updates = cfg().updates;
      if (updater) updater.opened(); // just turned on, or starting with it on
    }
  }

  function setEdit(on) {
    core.setEdit(on);
    syncMenu();
    pushState();
    return core.isEdit();
  }

  function toggleEdit() {
    if (!overlayWanted()) return ensureUi(true);
    setEdit(!core.isEdit());
  }

  function nextProfile() {
    const names = Object.keys(cfg().profiles);
    const next = names[(names.indexOf(cfg().activeProfile) + 1) % names.length];
    if (names.length > 1) core.save(Object.assign({}, cfg(), { activeProfile: next }));
  }

  function toggleOverlay() {
    core.setHidden(!core.isHidden());
  }

  let lastHotkeys = '';
  function syncHotkeys() {
    if (!shell) return;
    const h = cfg().hotkeys;
    const list = Object.keys(HOTKEY_IDS).filter((k) => h[k]).map((k) => ({ id: HOTKEY_IDS[k], accel: h[k] }));
    const key = JSON.stringify(list);
    if (key === lastHotkeys) return;
    lastHotkeys = key;
    taken = [];
    shell.hotkeys(list);
  }

  // Menu model shared by the native tray and Electron's Tray.
  function menuItems() {
    const c = cfg();
    const active = core.profileName();
    profileNames = Object.keys(c.profiles);
    return [
      { id: 0, label: 'GlassKeys', enabled: false },
      { label: 'Profile', submenu: profileNames.map((n, i) => ({ id: MENU.profile0 + i, label: n, radio: true, checked: n === active })) },
      { type: 'separator' },
      { id: MENU.overlay, label: 'On-screen overlay', checked: c.overlayWindow.enabled },
      { id: MENU.edit, label: 'Edit overlay position', checked: core.isEdit(), enabled: c.overlayWindow.enabled },
      { id: MENU.hide, label: 'Hide overlay', checked: core.isHidden() },
      { type: 'separator' },
      { id: MENU.settings, label: 'Settings…', bold: true },
      { id: MENU.quit, label: 'Quit' }
    ];
  }

  function syncMenu() {
    if (shell) shell.menu(menuItems());
  }

  function onShell(ev) {
    try {
      return shellEvent(ev);
    } catch (err) {
      pushState(); // a failed save: the settings window shows why
    }
  }

  function shellEvent(ev) {
    if (ev.type === 'click') return ensureUi(true);
    if (ev.type === 'hotkey') {
      if (ev.id === HOTKEY_IDS.toggleEdit) toggleEdit();
      else if (ev.id === HOTKEY_IDS.toggleOverlay) toggleOverlay();
      else if (ev.id === HOTKEY_IDS.nextProfile) nextProfile();
      return;
    }
    if (ev.type === 'taken') {
      taken = taken.concat(Object.keys(HOTKEY_IDS).filter((k) => HOTKEY_IDS[k] === ev.id));
      return pushState();
    }
    const id = ev.id;
    if (id === MENU.settings) return ensureUi(true);
    if (id === MENU.quit) return quit();
    if (id === MENU.hide) return toggleOverlay();
    if (id === MENU.edit) return setEdit(!core.isEdit());
    if (id === MENU.overlay) {
      const next = JSON.parse(JSON.stringify(cfg()));
      next.overlayWindow.enabled = !next.overlayWindow.enabled;
      return core.save(next);
    }
    const name = profileNames[id - MENU.profile0];
    if (name !== undefined && cfg().profiles[name]) core.save(Object.assign({}, cfg(), { activeProfile: name }));
  }

  // What the UI process may ask for. Settings and status only.
  const methods = {
    save: (c) => {
      core.save(c);
      return true;
    },
    savePosition: (key, pos) => {
      core.savePosition(key, pos);
      pushState();
      return true;
    },
    setEdit: (on) => setEdit(Boolean(on)),
    checkUpdate: () => (updater && updater.check(), true),
    // The installer waits for this process to leave, then opens the new version.
    installUpdate: async () => {
      const ok = Boolean(updater && (await updater.install()));
      if (ok) setImmediate(quit);
      return ok;
    },
    captureKey: () => core.captureNext(),
    // The UI leaves to restart with the GPU; reopen settings if they were open.
    restartUi: (reopen) => {
      if (reopen) settingsWanted = true;
      return true;
    },
    quit: () => {
      setImmediate(quit);
      return true;
    }
  };

  let stopping = false;
  core.events.on('change', onChange);
  core.events.on('error', pushState);

  return {
    start() {
      onChange();
    },
    attachUi,
    onShell,
    setShell(s) {
      shell = s;
      lastHotkeys = '';
      syncHotkeys();
      syncMenu();
    },
    showSettings: () => ensureUi(true),
    menuItems,
    pushState,
    stop() {
      stopping = true;
      if (updater) updater.stop();
      if (ui) ui.emit('quit');
    },
    hasUi: () => ui !== null
  };
}

module.exports = { createService };
