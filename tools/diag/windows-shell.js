// Windows check of the native tray, tray menu and global hotkeys (used by the
// background process instead of Electron). Run: node tools/diag/windows-shell.js
const path = require('path');
const { execFileSync } = require('child_process');
const { createNativeShell } = require('../../src/main/shell-native');

const native = require(path.join(__dirname, '..', '..', 'native', 'rawinput', 'prebuilt', 'win32-x64', 'rawinput.node'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const KEYS = `
using System; using System.Runtime.InteropServices; using System.Threading;
public static class K {
  [DllImport("user32.dll")] static extern void keybd_event(byte vk, byte scan, uint flags, UIntPtr extra);
  public static void Combo(byte[] vks) { foreach (var v in vks) { keybd_event(v, 0, 0, UIntPtr.Zero); Thread.Sleep(15); } Array.Reverse(vks); foreach (var v in vks) { keybd_event(v, 0, 2, UIntPtr.Zero); Thread.Sleep(15); } }
}`;

(async () => {
  const events = [];
  const shell = createNativeShell(native, { icon: path.join(__dirname, '..', '..', 'src', 'assets', 'tray.ico'), onEvent: (e) => events.push(e) });
  if (!shell) {
    console.log('FAIL: native shell did not start');
    process.exit(1);
  }
  console.log('tray icon shown:', shell.trayShown);
  shell.menu([{ id: 7, label: 'Settings…', bold: true }, { type: 'separator' }, { label: 'Profile', submenu: [{ id: 100, label: 'Default', radio: true, checked: true }] }, { id: 2, label: 'Quit' }]);
  shell.hotkeys([{ id: 1, accel: 'CommandOrControl+Alt+Shift+F11' }, { id: 2, accel: 'CommandOrControl+Alt+Shift+F11' }]); // the second is taken
  await sleep(300);
  native.shellCommand('7'); // a menu pick, as the popup menu reports it
  // Ctrl+Alt+Shift+F11 through SendInput: RegisterHotKey must see it.
  execFileSync('powershell.exe', ['-NoProfile', '-Command', `Add-Type -TypeDefinition @"\n${KEYS}\n"@; [K]::Combo([byte[]](0x11,0x12,0x10,0x7A))`]);
  await sleep(500);
  shell.stop();
  console.log('events:', JSON.stringify(events));
  const menuOk = events.some((e) => e.type === 'menu' && e.id === 7);
  const hotkeyOk = events.some((e) => e.type === 'hotkey' && e.id === 1);
  const takenOk = events.some((e) => e.type === 'taken' && e.id === 2);
  if (!menuOk || !hotkeyOk || !takenOk) {
    console.log(`FAIL: menu ${menuOk ? 'ok' : 'missing'}, hotkey ${hotkeyOk ? 'ok' : 'missing'}, taken hotkey ${takenOk ? 'ok' : 'missing'}`);
    process.exit(1);
  }
  console.log('PASS: native tray menu and global hotkey');
  process.exit(0);
})();
