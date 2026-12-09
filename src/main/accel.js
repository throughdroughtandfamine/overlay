// Electron accelerator text ("CommandOrControl+Alt+Shift+E") -> Win32 RegisterHotKey
// modifiers and virtual key, for the native tray process (no Electron there).
const MODS = { commandorcontrol: 2, cmdorctrl: 2, control: 2, ctrl: 2, alt: 1, option: 1, shift: 4, super: 8, meta: 8, command: 8, cmd: 8 };
const KEYS = {
  space: 0x20, tab: 0x09, return: 0x0d, enter: 0x0d, escape: 0x1b, esc: 0x1b, backspace: 0x08,
  up: 0x26, down: 0x28, left: 0x25, right: 0x27, home: 0x24, end: 0x23, pageup: 0x21, pagedown: 0x22,
  insert: 0x2d, delete: 0x2e, '-': 0xbd, '=': 0xbb, '[': 0xdb, ']': 0xdd, ';': 0xba, "'": 0xde,
  ',': 0xbc, '.': 0xbe, '/': 0xbf, '\\': 0xdc, '`': 0xc0
};

// Returns { mods, vk } or null if the text isn't a usable hotkey.
function parseAccelerator(text) {
  if (!text) return null;
  let mods = 0;
  let vk = 0;
  for (const raw of String(text).split('+')) {
    const p = raw.trim().toLowerCase();
    if (MODS[p] !== undefined) mods |= MODS[p];
    else if (vk) return null; // two non-modifier keys
    else if (/^[a-z]$/.test(p)) vk = p.toUpperCase().charCodeAt(0);
    else if (/^[0-9]$/.test(p)) vk = p.charCodeAt(0);
    else if (/^f([1-9]|1[0-9]|2[0-4])$/.test(p)) vk = 0x6f + Number(p.slice(1));
    else if (/^num[0-9]$/.test(p)) vk = 0x60 + Number(p.slice(3));
    else if (KEYS[p] !== undefined) vk = KEYS[p];
    else return null;
  }
  return vk ? { mods, vk } : null;
}

module.exports = { parseAccelerator };
