// Key names shared by main and the overlay page: lowercased uiohook names, sided
// modifiers (lctrl, rctrl…), m1-m5, wheelup/wheeldown. "ctrl" etc. match either side.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GKKeys = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const ALIASES = {
    ctrl: ['lctrl', 'rctrl'],
    shift: ['lshift', 'rshift'],
    alt: ['lalt', 'ralt'],
    meta: ['lmeta', 'rmeta']
  };

  const LABELS = {
    lctrl: 'CTRL', rctrl: 'CTRL', ctrl: 'CTRL',
    lshift: 'SHIFT', rshift: 'SHIFT', shift: 'SHIFT',
    lalt: 'ALT', ralt: 'ALT', alt: 'ALT',
    lmeta: 'WIN', rmeta: 'WIN', meta: 'WIN',
    space: 'SPACE', tab: 'TAB', enter: 'ENTER', escape: 'ESC', backspace: 'BKSP',
    capslock: 'CAPS', up: '↑', down: '↓', left: '←', right: '→',
    m1: 'M1', m2: 'M2', m3: 'M3', m4: 'M4', m5: 'M5',
    wheelup: '▲', wheeldown: '▼',
    semicolon: ';', equal: '=', comma: ',', minus: '-', period: '.', slash: '/',
    backquote: '`', bracketleft: '[', backslash: '\\', bracketright: ']', quote: "'"
  };

  // Every name a layout can use (for suggestions in the layout editor).
  const KNOWN = [].concat(
    'abcdefghijklmnopqrstuvwxyz0123456789'.split(''),
    Array.from({ length: 24 }, (_, i) => 'f' + (i + 1)),
    ['space', 'tab', 'enter', 'escape', 'backspace', 'capslock', 'shift', 'lshift', 'rshift', 'ctrl', 'lctrl', 'rctrl',
      'alt', 'lalt', 'ralt', 'meta', 'lmeta', 'rmeta', 'up', 'down', 'left', 'right', 'insert', 'delete', 'home', 'end',
      'pageup', 'pagedown', 'semicolon', 'equal', 'comma', 'minus', 'period', 'slash', 'backquote', 'bracketleft',
      'backslash', 'bracketright', 'quote', 'numlock', 'scrolllock', 'printscreen'],
    Array.from({ length: 10 }, (_, i) => 'numpad' + i),
    ['numpadmultiply', 'numpadadd', 'numpadsubtract', 'numpaddecimal', 'numpaddivide', 'numpadenter',
      'm1', 'm2', 'm3', 'm4', 'm5', 'wheelup', 'wheeldown']
  );

  function expand(code) {
    return ALIASES[code] || [code];
  }

  function defaultLabel(code) {
    return LABELS[code] || String(code).toUpperCase();
  }

  return { ALIASES, KNOWN, expand, defaultLabel };
});
