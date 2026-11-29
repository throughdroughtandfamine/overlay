// preload.js - the settings window's only bridge to the main process.
// Moves settings and status. There is no method that reads input history
// (none exists); captureKey returns one key name, once, on request.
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
  setEdit: call('edit:set'),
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
