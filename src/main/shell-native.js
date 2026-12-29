// Tray icon, tray menu and global hotkeys through the native module (Windows), for
// the background process that runs without Electron. Same menu model as Electron's Tray.
const { parseAccelerator } = require('./accel');

function serialize(items, out = []) {
  for (const it of items) {
    if (it.type === 'separator') {
      out.push('-\t0\t');
      continue;
    }
    const label = String(it.label).replace(/[\t\n]/g, ' ');
    if (it.submenu) {
      out.push(`>\t0\t${label}`);
      serialize(it.submenu, out);
      out.push('<\t0\t');
      continue;
    }
    const flags = (it.checked ? 'c' : '') + (it.radio ? 'r' : '') + (it.enabled === false ? 'd' : '') + (it.bold ? 'b' : '') || 'n';
    out.push(`${flags}\t${it.id || 0}\t${label}`);
  }
  return out;
}

function createNativeShell(native, { icon, tooltip = 'GlassKeys', onEvent }) {
  if (!native || typeof native.shellStart !== 'function') return null;
  const state = native.shellStart((v) => {
    const kind = Math.floor(v / 65536);
    const id = v % 65536;
    onEvent(kind === 1 ? { type: 'click' } : kind === 3 ? { type: 'hotkey', id } : kind === 4 ? { type: 'taken', id } : { type: 'menu', id });
  }, icon, tooltip);
  if (!state) return null;
  return {
    trayShown: state === 2,
    menu: (items) => native.shellMenu(serialize(items).join('\n')),
    hotkeys: (list) => native.shellHotkeys(list.map((h) => {
      const a = parseAccelerator(h.accel);
      return a ? `${h.id},${a.mods},${a.vk}` : '';
    }).filter(Boolean).join(';')),
    tip: (t) => native.shellTip(String(t)),
    stop: () => native.shellStop()
  };
}

module.exports = { createNativeShell, serialize };
