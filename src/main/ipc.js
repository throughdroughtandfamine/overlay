// ipc.js - handlers behind preload.js. Settings and status only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { app, ipcMain, dialog, shell, clipboard, BrowserWindow } = require('electron');
const { createProfile, renameProfile, deleteProfile, exportProfile, importProfile } = require('./config');
const { defaultLayout } = require('./defaults');
const { DEFAULT_THEME, loadThemes } = require('./themes');

// Starting layouts for "Start from template" (the example profiles).
function loadTemplates() {
  const dir = path.join(__dirname, '..', '..', 'profiles');
  try {
    return fs.readdirSync(dir).filter((f) => f.endsWith('.glasskeys.json')).map((f) => {
      const d = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
      return { name: d.name, layout: d.profile.layout };
    });
  } catch (err) {
    return [];
  }
}

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(a.address);
  }
  return out;
}

function registerIpc(core, { firewallScript, overlay }) {
  const templates = loadTemplates();
  const state = () => {
    const s = core.status();
    const port = s.port || core.store.get().server.port;
    return {
      config: core.store.get(),
      status: s,
      edit: core.isEdit(),
      hidden: core.isHidden(),
      themes: core.themes(),
      urls: { local: `http://127.0.0.1:${port}/`, lan: s.lan ? lanAddresses().map((ip) => `http://${ip}:${port}/`) : [] },
      defaultLayout: defaultLayout(),
      templates,
      defaultTheme: DEFAULT_THEME,
      overlay: overlay.info(),
      version: app.getVersion(),
      platform: process.platform
    };
  };
  const save = (c) => core.save(c);
  const parentWin = (e) => BrowserWindow.fromWebContents(e.sender);

  ipcMain.handle('state:get', state);
  ipcMain.handle('config:save', async (e, next) => {
    await save(next);
    return state();
  });
  ipcMain.handle('profile:create', async (e, name, copyFrom) => {
    const r = createProfile(core.store.get(), name, copyFrom);
    r.config.activeProfile = r.name;
    await save(r.config);
    return r.name;
  });
  ipcMain.handle('profile:rename', async (e, from, to) => {
    await save(renameProfile(core.store.get(), from, to));
    return core.store.get().activeProfile;
  });
  ipcMain.handle('profile:delete', async (e, name) => {
    await save(deleteProfile(core.store.get(), name));
  });
  ipcMain.handle('profile:activate', async (e, name) => {
    const c = core.store.get();
    if (c.profiles[name]) await save(Object.assign({}, c, { activeProfile: name }));
  });
  ipcMain.handle('profile:export', async (e, name) => {
    const r = await dialog.showSaveDialog(parentWin(e), {
      title: 'Export profile',
      defaultPath: `${name}.glasskeys.json`,
      filters: [{ name: 'GlassKeys profile', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePath) return false;
    fs.writeFileSync(r.filePath, JSON.stringify(exportProfile(core.store.get(), name), null, 2) + '\n');
    return true;
  });
  ipcMain.handle('profile:import', async (e) => {
    const r = await dialog.showOpenDialog(parentWin(e), {
      title: 'Import profile',
      properties: ['openFile'],
      filters: [{ name: 'GlassKeys profile', extensions: ['json'] }]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const file = r.filePaths[0];
    const data = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, ''));
    const res = importProfile(core.store.get(), data, path.basename(file).replace(/(\.glasskeys)?\.json$/i, ''));
    res.config.activeProfile = res.name;
    await save(res.config);
    return { name: res.name, warnings: res.warnings };
  });
  ipcMain.handle('key:capture', () => core.captureNext());
  // Settings > Games > Detect: the user switches to the game within a few seconds.
  ipcMain.handle('game:detect', () => new Promise((r) => setTimeout(() => r(core.foregroundProcess()), 4000)));
  ipcMain.handle('edit:set', (e, on) => core.setEdit(on));
  ipcMain.handle('overlay:move', (e, displayId, x, y, final) => overlay.moveTo(displayId, +x, +y, final === 'key' ? 'key' : Boolean(final)));
  ipcMain.handle('overlay:place', (e, displayId, anchor) => overlay.place(displayId, String(anchor)));
  ipcMain.handle('shell:config', () => shell.showItemInFolder(core.store.file));
  // Save the current look as a user theme; resolves once the theme list has it.
  ipcMain.handle('theme:save', async (e, name, theme) => {
    name = String(name || '').trim().slice(0, 60);
    if (!name || !theme || typeof theme !== 'object' || !theme.colors) throw new Error('Bad theme');
    const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'theme';
    const builtin = loadThemes(null);
    const id = builtin[slug] ? slug + '-custom' : slug;
    const out = Object.assign({}, theme, { name });
    delete out.id;
    fs.mkdirSync(core.store.themesDir, { recursive: true });
    fs.writeFileSync(path.join(core.store.themesDir, id + '.json'), JSON.stringify(out, null, 2) + '\n');
    for (let i = 0; i < 30 && !core.themes()[id]; i++) await new Promise((r) => setTimeout(r, 100));
    return id;
  });
  ipcMain.handle('shell:themes', () => shell.openPath(core.store.themesDir));
  ipcMain.handle('clipboard:write', (e, text) => clipboard.writeText(String(text)));

  // Only on an explicit click (LAN settings). The script self-elevates (UAC).
  ipcMain.handle('firewall:fix', () => {
    if (process.platform !== 'win32') return { started: false, reason: 'Windows only.' };
    if (!fs.existsSync(firewallScript)) return { started: false, reason: 'Helper script not found.' };
    const args = ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', firewallScript, '-Port', String(core.store.get().server.port)];
    if (app.isPackaged) args.push('-ExePath', process.execPath);
    const child = spawn('powershell.exe', args, { stdio: 'ignore', windowsHide: true });
    child.on('error', () => {});
    return { started: true };
  });

  return { state };
}

module.exports = { registerIpc };
