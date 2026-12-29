# GlassKeys

A smooth, minimal keyboard and mouse input overlay for streaming and recording on Windows. Use it as an **OBS Browser Source**, or on screen for **NVIDIA (ShadowPlay) clips**.

![GlassKeys, Clear Glass theme over a game](docs/hero.png)

- **Smooth by design.** The animation runs on a fixed physics step, independent of frame rate (60, 144 and 240 Hz look the same). It only changes GPU-composited `transform` and `opacity`, and the render loop **stops completely** when nothing moves.
- **A mouse that looks like a mouse.** M1 and M2 follow the shell, the wheel lights up per scroll direction, and the movement indicator lives inside the body: a spring dot (optional overshoot), a velocity arrow, or a fading trail. A nonlinear response curve makes slow aim and fast flicks both readable. Prefer a flat panel? Switch **Mouse → Style**.
- **Light on your PC.** On Windows, keys, buttons, wheel and motion come from **Raw Input**. No hooks are inserted into Windows' input path, and mouse moves never reach JavaScript. Idle CPU is 0%.
- **Minimal UI, powerful underneath.** One JSON config with a schema, hot-reloaded. A layout editor with a snap grid. Nine ready-made Looks, 13 themes, each a complete look (key style, press effect, board, font), accent colours and a full colour picker. Optional idle fade. Profiles with import/export.
- **Private.** Keystrokes are never stored, logged or sent anywhere except the overlay pages on your PC. Only the keys your layout shows are forwarded. No telemetry. Updates are off until you turn them on.

## Install

Download the newest build (these links never change):

- Installer: [GlassKeys-Setup.exe](https://github.com/throughdroughtandfamine/overlay/releases/download/latest/GlassKeys-Setup.exe)
- Portable: [GlassKeys-Portable.exe](https://github.com/throughdroughtandfamine/overlay/releases/download/latest/GlassKeys-Portable.exe)

Every version also has its own page under [Releases](https://github.com/throughdroughtandfamine/overlay/releases), with what changed in [CHANGELOG.md](CHANGELOG.md).

### Build the .exe (Windows)

You need [Node.js](https://nodejs.org) 20 or newer (22 LTS recommended). Visual Studio is **not** needed, because the native modules ship prebuilt.

```bash
git clone https://github.com/throughdroughtandfamine/overlay.git
```

```bash
cd overlay
```

```bash
npm install
```

```bash
npm run dist
```

`dist/` then contains:

| File | What it is |
|---|---|
| `GlassKeys-Setup.exe` | Installer (per-user, no admin rights needed; you can choose the folder) |
| `GlassKeys-Portable.exe` | Single portable executable. Runs as one process (no separate background process), so it uses more memory than the installed version. |

The builds are unsigned, so Windows SmartScreen may warn the first time: choose *More info → Run anyway*. To run from source without building, use `npm start`.

## OBS setup

GlassKeys opens on its **Setup** tab. Pick **OBS** or **NVIDIA** at the top; it shows the steps and whether it's connected.

![Setup tab](docs/settings-setup.png)

**Browser Source (recommended):** real transparency, glass and glow, no filters.

1. In OBS: **Sources → + → Browser**.
2. Paste the URL from the Setup tab (default `http://127.0.0.1:8766/`).
3. Set the width and height shown there. Any size works: the overlay scales to fill the source and stays sharp, so make the source bigger rather than stretching it in OBS.
4. Leave **"Shutdown source when not visible"** off.

**See-through keys:** drag **Customise → Theme → See-through** up. At 100% only the outlines and labels remain and the game shows through every key; pressed keys still light up.

**2-PC setups:** turn on **Advanced → LAN access** and use the LAN URL shown there on the streaming PC. LAN access is off by default. If the streaming PC can't connect, click **Fix firewall (admin)…**. That's the only thing in GlassKeys that asks for administrator rights, and it only runs when you click it.

## NVIDIA recording (and on-screen overlay)

NVIDIA's recorder (NVIDIA App / ShadowPlay) records your screen, so the overlay has to be on your screen too. **Setup → NVIDIA**:

1. Turn on **Overlay on screen** (GlassKeys restarts once to switch on the GPU).
2. Run the game in **Borderless** or **Windowed** mode. Exclusive fullscreen covers every other window, so the overlay wouldn't show or be recorded.
3. In **NVIDIA App → Settings → Privacy control**, turn on **Desktop capture**.
4. Record with **Alt+F9** or save an Instant Replay with **Alt+F10**. The keys are in the clip.

**Placing it:** the **Position** card shows your monitor to scale. Drag the overlay on it (the real one moves with it), or click one of the nine spots for a corner, an edge or the centre. Close to an edge or the centre line it snaps into place. **Size %** scales it, and it stays in its corner when it grows. You can also press **Ctrl+Alt+Shift+E** (or click *Drag on screen*) and drag the real window; it snaps the same way. Position is remembered per monitor, relative to its edges, so it stays put when you change resolution or scaling. With several monitors, pick one under **Display**.

The window is transparent, frameless, always on top and click-through. You see it too: that's how screen recorders pick it up. Xbox Game Bar records only the game window, so it won't include the overlay.

## Hotkeys and tray

| Default | Action |
|---|---|
| `Ctrl+Alt+Shift+E` | Edit mode (move the on-screen overlay) |
| `Ctrl+Alt+Shift+H` | Show / hide the overlay everywhere. While hidden, **no input is forwarded at all** (handy before typing a password). |

**Next profile** has no keys until you set some. Change them in **Advanced → Hotkeys**: click a field and press the combination (Backspace clears). The tray menu switches profiles, toggles the on-screen overlay, edit mode and hide, and opens settings. Start with `GlassKeys.exe --background` to go straight to the tray (this is what **Advanced → Start with Windows** does). `GlassKeys.exe --quit` stops a running GlassKeys.

## Customising

![Customise: preview in the middle, settings on the right](docs/settings-look.png)

GlassKeys opens on **Customise**: the real overlay large in the middle, settings on the right. The preview responds to your actual keys, clicks and mouse movement. Above it: backdrops (bright, dark, light, transparent or your own screenshot), undo/redo, **Compare** (hold to see the saved look), Fit/100% and **Edit layout**. Click a key, the board or the mouse in the preview to jump to its settings. **Simple** shows the essentials; **Advanced** shows everything. **Find a setting** searches every section. Below 1100 px wide the settings slide in as a drawer.

| Section | What's there |
|---|---|
| **Looks** | Nine ready-made combinations of layout, theme and mouse placement (Clean FPS, Tactical, MMO Desk, Night Rhythm…). Hover to preview, click to use; Undo puts your layout back. The same Looks are offered on first start. |
| **Theme** | 13 themes as tiles drawn with your layout; hover to preview, star your favourites (they sort first). **Accent**, **Key tint**, **Size** (S/M/L/XL), **See-through**, **Focus** (fades keys that aren't pressed). Advanced: key size, opacity, every colour with a picker (saturation/brightness, hue, opacity, hex, swatches, eyedropper). **Save as theme** keeps the current look as your own. |
| **Keys** | Key style (glass, pill, 3D), board and its shape (round, pill, cut corners, floating), label position (centre or corner) and case, press effect (glow, sink, pop, lift, ripple, fill, flash), font (six bundled), icons. Advanced: roundness, border, gap, label shadow, combo caption, blur. **Image**: your own PNG, JPG or WebP (up to 8 MB) behind the board, inside the keys (and mouse), or only on pressed keys; fill or whole, opacity, blur, dim; Advanced: focus point. |
| **Layout** | Start from a template (FPS, MMO, MOBA, WASD, rhythm, arrows, shortcuts). **Edit layout** edits right on the preview: drag keys on a ¼-key snap grid, drag the corner to resize, Shift-click or drag a box to select several, Ctrl+A for all, then align, spread evenly or match sizes. Guide lines show when edges line up. **+ Key**: press keys one after another to add them, Esc to finish. Double-click a key to rename it. Each key can have its own pressed colour. *Press a key…* assigns any key or mouse button. Arrow keys nudge, Delete removes, Ctrl+D duplicates, Esc ends. |
| **Mouse** | Show, place (left, right or below the keys), style (*Classic*, *Pro*, *Contour* or flat *Panel*, picked from drawings), side buttons, labels, click effect (*Same as keys* or *Seam glow*), size (*Fit keys* or *Manual*; dragging the corner switches to manual), movement. Advanced: buttons, scroll flash, click counters, movement tuning. |
| **Motion** | Feel **Smooth / Snappy / Bouncy / Soft / Instant**, idle fade (dims the overlay after a few seconds without input). Advanced: fade-in, minimum visible time, release fade, easing, press scale, spring, glow. |

Undo and redo (Ctrl+Z / Ctrl+Y) cover every change on Customise; deleting or resetting shows an **Undo** button instead of asking first.

The other tabs: **Setup** (OBS Browser Source steps and status; on-screen overlay, screen map, size and click-through) and **Advanced** (hotkeys, port, LAN access, input capture, status, config files). On first start a three-step setup picks OBS or on-screen, a layout and a theme; for OBS, drag the tile into a scene to add the Browser Source at the right size. The settings window remembers its size and position.

Every change applies live, to OBS too, with no restart.

### config.json

All settings live in one human-readable file: `%APPDATA%\GlassKeys\config.json` (**Advanced → Show config.json**). `config.schema.json` sits next to it, so VS Code and other editors autocomplete and validate. Saving the file applies the change immediately (hot reload). If the JSON is broken, GlassKeys keeps the last good settings and says so in the status bar; it never overwrites your file. Values out of range are clamped, and the fixes are listed in **Advanced → Status**.

| Setting | Default | Meaning |
|---|---|---|
| `activeProfile` | `"Default"` | Profile in use |
| `server.port` | `8766` | Overlay port |
| `server.lan` | `false` | Allow other PCs on your LAN |
| `input.capture` | `"auto"` | `auto` = Windows Raw Input (no hooks); `hook` = uiohook compatibility mode |
| `overlayWindow.enabled` / `.clickThrough` | `false` / `true` | On-screen window |
| `hotkeys.toggleEdit` / `.toggleOverlay` | see above | Global hotkeys |
| `profiles.<name>.theme` | `"clear-glass"` | Theme file name |
| `profiles.<name>.themeOverrides` | `{}` | Any theme field (see below), e.g. `{ "keySize": 64, "colors": { "pressed": "#ff4d6d" } }` |
| `profiles.<name>.layout.keys[]` | 13 keys | `{ "label", "codes": ["w"], "x", "y", "w", "h", "combo" }`, positions in key units |
| `profiles.<name>.layout.mouse` | right of keys | `{ "show", "shape" ("mouse"/"pro"/"contour"/"panel"), "size" ("auto"/"manual"), "labels", "click" ("keys"/"seam"), "x", "y", "w", "h", "buttons": { "m1", "m2", "scroll", "side" }, "wheel", "counters", "movement" }` |
| `…mouse.movement` | spring | `style` (`spring`/`arrow`/`trail`), `sensitivity` (0.1–5), `curve` (0.2–1.5), `smoothingMs`, `stiffness`, `damping` (1 = critically damped), `overshoot`, `trailMs` |
| `profiles.<name>.background` | `{}` | `image` (a file in the `images` folder next to the config, set by **Keys → Image**), `show` (`board`/`keys`/`pressed`), `mouse`, `fit` (`cover`/`contain`), `x`/`y` (focus, 0–100), `opacity`, `blur` (px), `dim` (0–0.9). Exported profiles carry the image. |
| `profiles.<name>.animation` | `{ "preset": "smooth" }` | `preset` (`smooth`/`snappy`/`bouncy`/`soft`/`instant`) plus optional `attackMs`, `minHoldMs`, `releaseMs`, `releaseEase`, `pressScale`, `stiffness`, `damping`, `glow`, `glowMs`, `lean` (mouse), `tilt` (board; 0 = off); `maxFps` (0 = every screen refresh); `idleFadeSec` (0 = off) and `idleOpacity` |

**Key names:** `a`–`z`, `0`–`9`, `f1`–`f24`, `space tab enter escape backspace capslock`, `lshift rshift lctrl rctrl lalt ralt lmeta rmeta`, the aliases `shift ctrl alt meta` (either side), `up down left right insert delete home end pageup pagedown`, `semicolon equal comma minus period slash backquote bracketleft backslash bracketright quote`, `numpad0`–`numpad9` and `numpadadd …`, mouse `m1`–`m5`, `wheelup wheeldown`. A key lights up when **any** of its codes is held. With `"combo": true` it lights only while **all** of them are held. `"color": "#ff5f6d"` gives one key its own pressed colour.

### Making a theme

1. Open **Advanced → Files → Open themes folder** (`%APPDATA%\GlassKeys\themes`).
2. Copy [`src/themes/clear-glass.json`](src/themes/clear-glass.json) into it as `my-theme.json`.
3. Edit it. It appears in the Theme list immediately, and saving it updates the overlay live.

| Field | Meaning |
|---|---|
| `name` | Display name |
| `keySize`, `gap`, `radius`, `borderWidth` | Pixels (a 1-unit key is `keySize` wide) |
| `font`, `fontWeight`, `fontSize`, `letterSpacing` | CSS font list (bundled: Inter, Space Grotesk, Rajdhani, Orbitron, Fredoka, JetBrains Mono); label size as a fraction of `keySize` |
| `cap` | Key style: `glass`, `pill`, `keycap` (3D) |
| `effect` | Press effect: `glow`, `sink`, `pop` (grows), `lift` (rises with a shadow), `ripple`, `fill`, `flash` |
| `plate` | Board behind the keys: `none`, `glass`, `frame`, `solid` |
| `board` | Board shape: `rounded`, `pill`, `chamfered`, `floating` |
| `labelPos`, `labelCase` | Label `center` or `corner`; case `asis`, `upper` or `lower` |
| `idleKeys` | Opacity of keys that aren't pressed, 0.1–1 (Focus) |
| `icons` | Arrow, Enter, Shift and similar keys show icons (default `true`) |
| `scale`, `opacity` | Whole-overlay scale and opacity |
| `fill` | Key and mouse-panel fill, 0–1 (1 = as designed, 0 = see-through keys) |
| `shadow` | CSS `box-shadow` for keys, or `"none"` |
| `textShadow` | CSS `text-shadow` for idle labels, keeps them readable over bright games |
| `blur`, `blurPx` | Backdrop blur. A browser source can't see the game behind it, so this only blurs content inside the overlay. It costs GPU and is off by default. |
| `colors.idle / idleBorder / idleText` | Key at rest |
| `colors.highlight / highlightEdge` | Glass top sheen and top edge |
| `colors.pressed / pressedBorder / pressedText` | Pressed key |
| `colors.glow` | Short glow on press |
| `colors.panel / ring / indicator / indicatorGlow` | Mouse panel and movement indicator |
| `colors.plate / plateBorder` | Board fill and edge |

Colours are any CSS colour (`#fff`, `rgba(…)`, `transparent`). Shadows, gradients and blur are painted once, so they never affect animation smoothness.

![All 13 themes](docs/themes.png)

![Colour picker](docs/settings-colours.png)

### Profiles

Use the **⋯** menu next to the profile picker to create, duplicate, rename, delete, **import** and **export** profiles (`*.glasskeys.json`). Ready-made layouts are in [`profiles/`](profiles), each with its own theme: *FPS Compact*, *MMO Bar*, *MOBA Ring*, *MOBA Neon*, *WASD + Space*, *WASD Minimal*, *Rhythm 4K*, *Rhythm Light*, *Arrows + ZXC* and *Shortcuts*. They are also offered under **Layout → Start from…**. **Mouse → Place** puts the mouse left of, right of or below the keys.

![Layouts: FPS Compact, MMO Bar, MOBA Ring, WASD + Space, Rhythm 4K, Arrows + ZXC](docs/layouts.png)

## Performance

GlassKeys is built to cost nothing while you play. These are measured with the harness in `tools/bench` (reproduce with the commands below).

**Animation smoothness** (`node tools/bench/sim.js`): synthetic input replayed through the real animation engine at 60/144/240 Hz. "Step error" is how far each frame's movement deviates from an ideal 1 kHz renderer.

| Display | Engine time p95 | Step error p95 (circle) | Stalled frames | Lag p95 |
|---|---|---|---|---|
| 60 Hz | 0.041 ms | 8.8 % | 1 | 2.2 px |
| 144 Hz | 0.008 ms | 2.7 % | 0 | 1.0 px |
| 240 Hz | 0.005 ms | 1.8 % | 1 | 0.45 px |

The dot path at 60 Hz and 240 Hz differs by at most 1.8 px on a 54 px radius, so it's frame-rate independent. Even with worst-case Windows timer bursts (15.6 ms), 144 Hz shows a 12% step error and no stalls.

**Real browser** (`node tools/bench/browser.js`, headless Chromium, 3 s of 1 kHz mouse input plus key taps):

| | Spring | Arrow | Trail |
|---|---|---|---|
| Frame interval p95 | 16.8 ms | 16.7 ms | 16.8 ms |
| Dropped frames | 0 | 0 | 0 |
| Overlay work per frame p95 | 0.2 ms | 0.2 ms | 0.2 ms |
| Layouts / paints while animating | 0 / 0 | 0 / 0 | 0 / 0 |
| Frames while idle (3 s) | 0 | 0 | 0 |

With the frame cap removed, the overlay ran at about 1,000 fps with a p95 frame time of 1.4–2 ms, well inside the 4.2 ms budget of a 240 Hz display.

**Whole app on Windows** (packaged exe, measured by CI on a GitHub Windows runner, `tools/diag/windows-input.js --app`; private working set = Task Manager's "Memory"):

| Mode | Memory | Processes |
|---|---|---|
| OBS mode (tray only) | **17 MB** | 1 |
| On-screen window | 86 MB | 5 |
| *Before 0.3, OBS mode* | *37 MB* | *3* |

**Whole app on Linux** (`xvfb-run node tools/bench/app-usage.js`, Linux container with software rendering; Windows numbers will differ). *Private* memory is what Windows Task Manager shows as "Memory"; PSS also counts the mapped program file.

| Mode | CPU (one core) | Private memory | PSS | Processes |
|---|---|---|---|---|
| OBS mode, idle (tray only) | **0 %** | **20 MB** | 109 MB | 1 |
| On-screen window, idle | **0 %** | 102 MB | 290 MB | 6 |
| On-screen window, constant mouse movement + keys | 17 % ¹ | 116 MB | 305 MB | 6 |
| *Before 0.3, OBS mode* | *0 %* | *50 MB* | *152 MB* | *5* |

¹ In this container there is no GPU, so compositing runs on the CPU, and input comes through X11 hooks rather than Raw Input. On Windows with a GPU both shares drop. In OBS mode the drawing happens inside OBS, and GlassKeys itself only forwards input.

**How it stays small.** The part that runs all the time (input, the overlay server, config, tray icon and hotkeys) is plain Node with no browser engine. Chromium starts only while Settings or the on-screen window is open, and it exits completely when you close them. CI measures the packaged app on Windows on every build.

**Compared with NohBoard.** NohBoard is a native WinForms app. It redraws its whole keyboard on a 33 ms timer even when nothing happens, and it captures input with low-level hooks. GlassKeys uses less idle CPU (truly 0: no timers, no frames) and adds no hooks to Windows' input path. In OBS mode it now uses about 17 MB, in NohBoard's range (a few tens of MB). With the on-screen window it needs Chromium to draw, so it uses more. NohBoard has not been measured side by side on the same machine.

## Privacy

- **Never stored.** No keystroke, button or mouse movement is written to disk, logged or kept in memory beyond one frame. Only *keys currently held* are tracked, to filter OS auto-repeat.
- **Only to your overlays.** Input goes to the overlay pages served by GlassKeys on `127.0.0.1` (or your LAN, only if you turn that on). WebSocket connections from other web pages, and DNS-rebinding hosts, are rejected.
- **Only what's shown.** Keys that aren't in your layout are never forwarded, and the hide hotkey stops forwarding entirely.
- **No telemetry. No outbound connections** unless you turn on updates (or press *Check now*): then GlassKeys asks GitHub for the newest release and downloads it, sending nothing about you or your input. **No admin elevation** unless you click *Fix firewall*.

You can verify this yourself:

```bash
grep -rnE "writeFile|appendFile|createWriteStream|console\.|localStorage|sessionStorage|indexedDB|fetch\(|https?\.request|sendBeacon" src/
```

The only file writes are `config.json` (settings), a copy of the schema, and profiles you export. There is no logging. `tools/e2e/privacy.e2e.js` runs the real app, types and clicks, then searches every file changed on disk for the typed text: only Chromium's own housekeeping files change, and the typed text appears in none of them.

## Troubleshooting

- **Keys don't show in one game.** If the game runs as administrator, Windows doesn't deliver its input to normal apps (NohBoard has the same limit). Start GlassKeys as administrator yourself only if you need it.
- **Some keys are missing or wrong.** Switch **Advanced → Input capture** to *Compatibility*.
- **OBS shows nothing.** Open `http://127.0.0.1:8766/` in a browser on the same PC. If that's blank too, check **Advanced → Status**; the port may be taken, so pick another.
- **The movement dot doesn't move in a game.** **Advanced → Status → Mouse movement** should say *Raw Input*.

## Development

```bash
npm test
```

```bash
npm run bench
```

`tools/diag/windows-input.js` is the Windows input check: it injects real mouse moves, clicks, wheel and key presses with `SendInput` and verifies they reach an overlay. CI runs it on every build, both in Node and inside the packaged `GlassKeys.exe`.

`npm run bench` needs Playwright with Chromium (`npm i -g playwright`, then `npx playwright install chromium`). The scripts in `tools/e2e/` drive the real app on Linux under Xvfb with xdotool.

The native module (`native/rawinput`, Raw Input plus foreground-app lookup) resolves N-API at runtime, so one prebuilt binary works with any Electron or Node version. To rebuild it, run `npm run build-native` (Linux or WSL with mingw-w64).

```
src/main/      input.js (capture) → hub.js (≤1 message per client frame) → server.js (HTTP+WS)
               core.js (config, themes, profiles), service.js (tray menu, hotkeys)
               daemon.js (background process, plain Node) ⇄ rpc.js ⇄ ui.js (settings and on-screen windows)
               main.js (launcher; in-process mode on Linux and for tests)
src/overlay/   anim.js (physics core, no DOM) + overlay.js (DOM writes: transform/opacity only)
src/settings/  settings window and layout editor (no framework)
src/shared/    key names and layout geometry, used by both sides
```

## License

GPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md). Input capture, the server and the firewall helper are adapted from [KeyCast](https://github.com/yzRobo/KeyCast) (GPL-3.0-or-later). Layout and style concepts are inspired by [NohBoard](https://github.com/ThoNohT/NohBoard) (GPL-2.0-or-later); no NohBoard code is used.
