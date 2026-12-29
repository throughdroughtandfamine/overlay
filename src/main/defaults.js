// Default config and profile. The default layout is the GlassKeys look:
//   TAB Q W E R / SHIFT A S D F / CTRL ALT SPACE, mouse panel on the right.

function key(label, codes, x, y, w = 1, h = 1) {
  return { label, codes, x, y, w, h };
}

function defaultLayout() {
  return {
    keys: [
      key('TAB', ['tab'], 0, 0, 1.5), key('Q', ['q'], 1.5, 0), key('W', ['w'], 2.5, 0), key('E', ['e'], 3.5, 0), key('R', ['r'], 4.5, 0),
      key('SHIFT', ['shift'], 0, 1, 1.5), key('A', ['a'], 1.5, 1), key('S', ['s'], 2.5, 1), key('D', ['d'], 3.5, 1), key('F', ['f'], 4.5, 1),
      key('CTRL', ['ctrl'], 0, 2, 1.5), key('ALT', ['alt'], 1.5, 2), key('SPACE', ['space'], 2.5, 2, 3)
    ],
    mouse: {
      show: true,
      shape: 'mouse',
      x: 5.8, y: 0, w: 1.75, h: 3,
      buttons: { m1: true, m2: true, scroll: true },
      wheel: true,
      counters: false,
      movement: {
        show: true,
        style: 'spring',
        sensitivity: 1,
        curve: 0.6,
        smoothingMs: 35,
        stiffness: 220,
        damping: 1,
        overshoot: false,
        trailMs: 320
      }
    }
  };
}

function defaultProfile() {
  return {
    theme: 'clear-glass',
    themeOverrides: {},
    layout: defaultLayout(),
    animation: { preset: 'smooth' }
  };
}

function defaultConfig() {
  return {
    $schema: './config.schema.json',
    version: 1,
    activeProfile: 'Default',
    server: { port: 8766, lan: false },
    input: { capture: 'auto' },
    overlayWindow: { enabled: false, clickThrough: true, positions: {} },
    hotkeys: { toggleEdit: 'CommandOrControl+Alt+Shift+E', toggleOverlay: 'CommandOrControl+Alt+Shift+H', nextProfile: '' },
    updates: 'ask',
    profiles: { Default: defaultProfile() }
  };
}

module.exports = { defaultConfig, defaultProfile, defaultLayout };
