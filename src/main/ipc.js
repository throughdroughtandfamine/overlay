// ipc.js - handlers behind preload.js. Settings and status only.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { app, ipcMain, dialog, shell, clipboard, BrowserWindow } = require('electron');
const { createProfile, renameProfile, deleteProfile, exportProfile, importProfile } = require('./config');
const { defaultLayout } = require('./defaults');
const { DEFAULT_THEME, loadThemes } = require('./themes');
const { saveImage, readImage } = require('./images');
const { PAGE } = require('./updater');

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

// Start with Windows (HKCU Run key, so no admin rights): straight to the tray.
const LOGIN = app.isPackaged && process.platform === 'win32'
  ? { path: process.env.PORTABLE_EXECUTABLE_FILE || process.execPath, args: ['--background'] }
  : null;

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
      looks: require('../looks.json'),
      defaultTheme: DEFAULT_THEME,
      overlay: overlay.info(),
      startup: LOGIN && app.getLoginItemSettings(LOGIN).openAtLogin,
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
    const out = exportProfile(core.store.get(), name);
    const img = out.profile.background && out.profile.background.image;
    if (img) {
      // the image travels with the profile
      try { out.images = { [img]: readImage(core.store.imagesDir, img).toString('base64') }; } catch (err) { /* missing: export without it */ }
    }
    fs.writeFileSync(r.filePath, JSON.stringify(out, null, 2) + '\n');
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
    const bg = data && data.profile && data.profile.background;
    if (bg && bg.image && data.images && typeof data.images[bg.image] === 'string') {
      try { bg.image = saveImage(core.store.imagesDir, Buffer.from(data.images[bg.image], 'base64')); } catch (err) { bg.image = ''; }
    }
    const res = importProfile(core.store.get(), data, path.basename(file).replace(/(\.glasskeys)?\.json$/i, ''));
    res.config.activeProfile = res.name;
    await save(res.config);
    return { name: res.name, warnings: res.warnings };
  });
  // Background image: the user picks a file; a copy goes into the config folder.
  ipcMain.handle('image:pick', async (e) => {
    const r = await dialog.showOpenDialog(parentWin(e), {
      title: 'Choose an image',
      properties: ['openFile'],
      filters: [{ name: 'Images', extensions: ['png', 'jpg', 'jpeg', 'webp'] }]
    });
    if (r.canceled || !r.filePaths[0]) return null;
    try {
      const file = r.filePaths[0];
      if (fs.statSync(file).size > 8 * 1024 * 1024) return { error: 'Image is over 8 MB' };
      return { name: saveImage(core.store.imagesDir, fs.readFileSync(file)) };
    } catch (err) {
      return { error: err.message };
    }
  });
  ipcMain.handle('key:capture', () => core.captureNext());
  // Settings > Games > Detect: the user switches to the game within a few seconds.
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
    delete out.retired;
    fs.mkdirSync(core.store.themesDir, { recursive: true });
    fs.writeFileSync(path.join(core.store.themesDir, id + '.json'), JSON.stringify(out, null, 2) + '\n');
    for (let i = 0; i < 30 && !core.themes()[id]; i++) await new Promise((r) => setTimeout(r, 100));
    return id;
  });
  ipcMain.handle('shell:themes', () => shell.openPath(core.store.themesDir));
  ipcMain.handle('startup:set', (e, on) => {
    if (LOGIN) app.setLoginItemSettings(Object.assign({ openAtLogin: Boolean(on) }, LOGIN));
    return state();
  });
  ipcMain.handle('update:check', () => core.checkUpdate());
  ipcMain.handle('update:install', () => core.installUpdate());
  ipcMain.handle('update:page', () => shell.openExternal(PAGE));
  // the settings window draws its own title bar
  ipcMain.handle('win:do', (e, what) => {
    const w = BrowserWindow.fromWebContents(e.sender);
    if (what === 'minimise') w.minimize();
    else if (what === 'maximise') w.isMaximized() ? w.unmaximize() : w.maximize();
    else if (what === 'close') w.close();
  });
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
