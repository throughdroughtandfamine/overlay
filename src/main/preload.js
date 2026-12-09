// The settings window's only bridge to main: settings and status, plus one-key capture on request.
const { contextBridge, ipcRenderer } = require('electron');

const call = (ch) => (...args) => ipcRenderer.invoke(ch, ...args);

contextBridge.exposeInMainWorld('gk', {
  getState: call('state:get'),
  save: call('config:save'),
  createProfile: call('profile:create'),
  renameProfile: call('profile:rename'),
  deleteProfile: call('profile:delete'),
  activateProfile: call('profile:activate'),
  exportProfile: call('profile:export'),
  importProfile: call('profile:import'),
  captureKey: call('key:capture'),
  detectGame: call('game:detect'),
  setEdit: call('edit:set'),
  moveOverlay: call('overlay:move'),
  saveTheme: call('theme:save'),
  placeOverlay: call('overlay:place'),
  openConfig: call('shell:config'),
  openThemes: call('shell:themes'),
  fixFirewall: call('firewall:fix'),
  copy: call('clipboard:write'),
  onState(cb) {
    const h = (e, s) => cb(s);
    ipcRenderer.on('state:changed', h);
    return () => ipcRenderer.removeListener('state:changed', h);
  }
});
