// Key icons, all on one 24-unit grid with the same stroke, drawn in the label colour.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GKIcons = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const arrow = (rot) => `<g transform="rotate(${rot} 12 12)"><path d="M12 19V5"/><path d="M6.5 10.5 12 5l5.5 5.5"/></g>`;
  const PATHS = {
    up: arrow(0),
    right: arrow(90),
    down: arrow(180),
    left: arrow(270),
    enter: '<path d="M19 5v6.5a3 3 0 0 1-3 3H5.5"/><path d="M9.5 10.5 5.5 14.5l4 4"/>',
    backspace: '<path d="M8.5 5.5H19a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H8.5L3 12z"/><path d="M11.5 9.5l5 5M16.5 9.5l-5 5"/>',
    tab: '<path d="M3.5 12h14"/><path d="M13 7.5l4.5 4.5-4.5 4.5"/><path d="M20.5 6.5v11"/>',
    shift: '<path d="M12 3.5 20 12h-4.25v7.5h-7.5V12H4z"/>',
    capslock: '<path d="M12 3.5 19 11h-3.75v5h-6.5v-5H5z"/><path d="M8.75 20h6.5"/>',
    meta: '<path d="M4.5 4.5h6.5v6.5H4.5zM13 4.5h6.5v6.5H13zM4.5 13h6.5v6.5H4.5zM13 13h6.5v6.5H13z"/>'
  };
  // Which key names get which icon.
  const FOR_CODE = {
    up: 'up', down: 'down', left: 'left', right: 'right',
    enter: 'enter', numpadenter: 'enter', backspace: 'backspace', tab: 'tab',
    shift: 'shift', lshift: 'shift', rshift: 'shift', capslock: 'capslock',
    meta: 'meta', lmeta: 'meta', rmeta: 'meta'
  };
  // Labels that just name the key, so an icon can replace them.
  const PLAIN = new Set(['', '↑', '↓', '←', '→', 'UP', 'DOWN', 'LEFT', 'RIGHT', 'ENTER', 'RETURN', '↵', '⏎', 'BKSP', 'BACKSPACE', '⌫',
    'TAB', '⇥', 'SHIFT', 'LSHIFT', 'RSHIFT', '⇧', 'CAPS', 'CAPSLOCK', 'CAPS LOCK', '⇪', 'WIN', 'META', 'SUPER', '⊞']);

  // Icon name for a key (codes + label), or null to show the label.
  function iconFor(codes, label) {
    if (!codes || codes.length !== 1) return null;
    const name = FOR_CODE[codes[0]];
    return name && PLAIN.has(String(label || '').trim().toUpperCase()) ? name : null;
  }

  function svg(name) {
    return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${PATHS[name]}</svg>`;
  }

  return { iconFor, svg, NAMES: Object.keys(PATHS) };
});
