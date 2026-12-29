// Windows check: "Start with Windows" writes the Run value that build/installer.nsh removes,
// and reads back as on. Run: npx electron tools/diag/windows-login.js
const { app } = require('electron');
const { spawnSync } = require('child_process');

app.setAppUserModelId('com.glasskeys.app');
const item = { path: 'C:\\Some Folder\\GlassKeys.exe', args: ['--background'] };
const query = () => spawnSync('reg.exe', ['query', 'HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Run', '/v', 'com.glasskeys.app'], { encoding: 'utf8' }).stdout;
app.whenReady().then(() => {
  app.setLoginItemSettings(Object.assign({ openAtLogin: true }, item));
  const value = query();
  const on = app.getLoginItemSettings(item).openAtLogin;
  app.setLoginItemSettings(Object.assign({ openAtLogin: false }, item));
  const off = !app.getLoginItemSettings(item).openAtLogin && !query().includes('GlassKeys.exe');
  const ok = value.includes('"C:\\Some Folder\\GlassKeys.exe" --background') && on && off;
  console.log(ok ? 'PASS: start with Windows' : 'FAIL: start with Windows', JSON.stringify({ value, on, off }));
  app.exit(ok ? 0 : 1);
});
