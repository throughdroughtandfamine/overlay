// Starts the real GlassKeys server + hub with a given profile, for the browser
// harness and screenshots. No Electron needed.
const path = require('path');
const { createServer } = require('../../src/main/server');
const { createHub } = require('../../src/main/hub');
const { defaultProfile } = require('../../src/main/defaults');
const { loadThemes, resolveTheme } = require('../../src/main/themes');
const GKKeys = require('../../src/shared/keys');
const GKLayout = require('../../src/shared/layout');

async function startFixture({ profile = defaultProfile(), themeId, motion, imagesDir } = {}) {
  const themes = loadThemes();
  let pending = { dx: 0, dy: 0 };
  const hub = createHub({ readMotion: () => { const d = pending; pending = { dx: 0, dy: 0 }; return d; } });
  hub.setFilter(GKLayout.inputNames(profile.layout, GKKeys.expand));
  const getConfigMessage = () => ({ t: 'config', profile, theme: resolveTheme(themes, themeId || profile.theme, profile.themeOverrides) });
  const server = createServer({ srcDir: path.join(__dirname, '..', '..', 'src'), imagesDir, hub, getConfigMessage });
  await server.start({ port: 0, lan: false });
  return {
    port: server.status().port,
    hub,
    move(dx, dy) { pending.dx += dx; pending.dy += dy; hub.motion(); },
    close: () => server.close()
  };
}

module.exports = { startFixture };
