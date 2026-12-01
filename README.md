# GlassKeys

A smooth, minimal keyboard and mouse input overlay for streaming and recording on Windows. Use it as an **OBS Browser Source** or as a click-through **on-screen window**.

![GlassKeys, Clear Glass theme over a game](docs/hero.png)

- **Smooth by design.** The animation runs on a fixed physics step, independent of frame rate (60, 144 and 240 Hz look the same). It only changes GPU-composited `transform` and `opacity`, and the render loop **stops completely** when nothing moves.
- **Mouse movement indicator**: a spring dot (optional overshoot), a velocity arrow, or a fading trail. A nonlinear response curve makes slow aim and fast flicks both readable.
- **Light on your PC.** On Windows, keys, buttons, wheel and motion come from **Raw Input**. No hooks are inserted into Windows' input path, and mouse moves never reach JavaScript. Idle CPU is 0%.
- **Minimal UI, powerful underneath.** One JSON config with a schema, hot-reloaded. A layout editor with a snap grid. Four themes. Profiles with import/export and per-game switching.
- **Private.** Keystrokes are never stored, logged or sent anywhere except the overlay pages on your PC. Only the keys your layout shows are forwarded. No telemetry and no update checks.

## Install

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
| `GlassKeys-Setup-0.1.0.exe` | Installer (per-user, no admin rights needed; you can choose the folder) |
| `GlassKeys-Portable-0.1.0.exe` | Single portable executable |

The builds are unsigned, so Windows SmartScreen may warn the first time: choose *More info → Run anyway*. To run from source without building, use `npm start`.

## OBS setup

GlassKeys opens on its **Setup** tab, which walks you through it and shows when OBS is connected.

![Setup tab](docs/settings-setup.png)

**Browser Source (recommended):** real transparency, glass and glow, no filters.

1. In OBS: **Sources → + → Browser**.
2. Paste the URL from the Setup tab (default `http://127.0.0.1:8766/`).
3. Set the width and height shown there. Any size works: the overlay scales to fill the source and stays sharp, so make the source bigger rather than stretching it in OBS.
4. Leave **"Shutdown source when not visible"** off.

**See-through keys:** drag **See-through %** (Setup or Look tab) up. At 100% only the outlines and labels remain and the game shows through every key; pressed keys still light up.

**Window Capture + Color Key (NohBoard style):** pick it on the Setup tab. GlassKeys shows a window called *GlassKeys Capture* on a solid colour (green by default), with every key drawn opaque over a dark backing so nothing is tinted. In OBS: **Window Capture** of `[GlassKeys.exe]: GlassKeys Capture`, then **Filters → + → Color Key** with that colour. Keep the window open (it can sit behind the game, but not minimized). In this mode see-through is either on (≥ 50%) or off.

**2-PC setups:** turn on **Advanced → Allow other PCs (LAN)** and use the LAN URL shown there on the streaming PC. LAN access is off by default. If the streaming PC can't connect, click **Fix firewall (admin)…**. That's the only thing in GlassKeys that asks for administrator rights, and it only runs when you click it.

## On-screen overlay

Turn on **Setup → Also on my screen**. The window is transparent, frameless, always on top and click-through.

- **Move it:** press **Ctrl+Alt+Shift+E** (or click *Move overlay…*), drag it, then press the hotkey again. The position is remembered per monitor.
- It shows over windowed and borderless games. Games in *exclusive* fullscreen draw over every window, so use the OBS source for those.

## Hotkeys and tray

| Default | Action |
|---|---|
| `Ctrl+Alt+Shift+E` | Edit mode (move the on-screen overlay) |
| `Ctrl+Alt+Shift+H` | Show / hide the overlay everywhere. While hidden, **no input is forwarded at all** (handy before typing a password). |

Change them in **Advanced → Hotkeys**: click a field and press the combination (Backspace clears). The tray menu switches profiles, toggles the on-screen overlay, edit mode and hide, and opens settings. Start with `GlassKeys.exe --background` to go straight to the tray (useful for autostart).

## Customising

![Look tab: seven glass themes](docs/settings-look.png)

| Settings tab | What's there |
|---|---|
| **Layout** | Start from a template (WASD, MOBA, Rhythm, Shortcuts) or drag keys on a ¼-key snap grid; drag the corner to resize. Undo/redo with Ctrl+Z / Ctrl+Y. *Press a key…* assigns any key or mouse button. Add keys and combos (e.g. Ctrl+C). Arrow keys nudge, Delete removes, Ctrl+D duplicates. |
| **Setup** | How OBS captures GlassKeys (Browser Source or Color Key), step by step, with live connection status. |
| **Look** | Seven glass themes as live tiles, See-through %, key size, gap, roundness, border, font, label shadow, fine-tune colours. |
| **Mouse** | Panel buttons (M1, M2, scroll/middle), scroll flash, click counters, movement style and tuning, with a live preview that responds to your real input. |
| **Animation** | Presets **Smooth / Snappy / Instant**, plus fade-in, minimum visible time, release fade and easing, press scale, spring stiffness and damping, glow. |
| **Advanced** | Hotkey recorder, port, LAN access, input capture mode, status, config files. |
| **Games** | Per-game profiles: `cs2.exe → CS2` switches automatically while that game is focused. *Detect game…* fills in the name for you. |

A **live preview of the real overlay** is docked at the bottom of every tab. It responds to your actual keys, clicks and mouse movement, so you can see it working before you go live.

Every change applies live, to OBS too, with no restart.

### config.json

All settings live in one human-readable file: `%APPDATA%\GlassKeys\config.json` (**Advanced → Show config.json**). `config.schema.json` sits next to it, so VS Code and other editors autocomplete and validate. Saving the file applies the change immediately (hot reload). If the JSON is broken, GlassKeys keeps the last good settings and says so in the status bar; it never overwrites your file. Values out of range are clamped, and the fixes are listed in **Output → Status**.

| Setting | Default | Meaning |
|---|---|---|
| `activeProfile` | `"Default"` | Profile used when no game rule matches |
| `server.port` | `8766` | Overlay port |
| `server.lan` | `false` | Allow other PCs on your LAN |
| `input.capture` | `"auto"` | `auto` = Windows Raw Input (no hooks); `hook` = uiohook compatibility mode |
| `overlayWindow.enabled` / `.clickThrough` | `false` / `true` | On-screen window |
| `overlayWindow.keyColor` | `""` | `""` = transparent window; `"#00ff00"` = colour-key window for OBS Window Capture |
| `hotkeys.toggleEdit` / `.toggleOverlay` | see above | Global hotkeys |
| `gameProfiles` | `[]` | `[{ "process": "cs2.exe", "profile": "CS2" }]` |
| `profiles.<name>.theme` | `"clear-glass"` | Theme file name |
| `profiles.<name>.themeOverrides` | `{}` | Any theme field (see below), e.g. `{ "keySize": 64, "colors": { "pressed": "#ff4d6d" } }` |
| `profiles.<name>.layout.keys[]` | 13 keys | `{ "label", "codes": ["w"], "x", "y", "w", "h", "combo" }`, positions in key units |
| `profiles.<name>.layout.mouse` | right of keys | `{ "show", "x", "y", "w", "h", "buttons": { "m1", "m2", "scroll" }, "wheel", "counters", "movement" }` |
| `…mouse.movement` | spring | `style` (`spring`/`arrow`/`trail`), `sensitivity` (0.1–5), `curve` (0.2–1.5), `smoothingMs`, `stiffness`, `damping` (1 = critically damped), `overshoot`, `trailMs` |
| `profiles.<name>.animation` | `{ "preset": "smooth" }` | `preset` (`smooth`/`snappy`/`instant`) plus optional `attackMs`, `minHoldMs`, `releaseMs`, `releaseEase`, `pressScale`, `stiffness`, `damping`, `glow`, `glowMs` |

**Key names:** `a`–`z`, `0`–`9`, `f1`–`f24`, `space tab enter escape backspace capslock`, `lshift rshift lctrl rctrl lalt ralt lmeta rmeta`, the aliases `shift ctrl alt meta` (either side), `up down left right insert delete home end pageup pagedown`, `semicolon equal comma minus period slash backquote bracketleft backslash bracketright quote`, `numpad0`–`numpad9` and `numpadadd …`, mouse `m1`–`m5`, `wheelup wheeldown`. A key lights up when **any** of its codes is held. With `"combo": true` it lights only while **all** of them are held.

### Making a theme

1. Open **Look → Fine-tune colours → Open themes folder** (`%APPDATA%\GlassKeys\themes`).
2. Copy [`src/themes/clear-glass.json`](src/themes/clear-glass.json) into it as `my-theme.json`.
3. Edit it. It appears in the Theme list immediately, and saving it updates the overlay live.

| Field | Meaning |
|---|---|
| `name` | Display name |
| `keySize`, `gap`, `radius`, `borderWidth` | Pixels (a 1-unit key is `keySize` wide) |
| `font`, `fontWeight`, `fontSize` | CSS font list; label size as a fraction of `keySize` |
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

Colours are any CSS colour (`#fff`, `rgba(…)`, `transparent`). Shadows, gradients and blur are painted once, so they never affect animation smoothness.

![Themes: Clear Glass, Smoke Glass, Frost, Outline, Neon Glass, Aurora, Ember](docs/themes.png)

### Profiles

Use the **⋯** menu next to the profile picker to create, duplicate, rename, delete, **import** and **export** profiles (`*.glasskeys.json`). Examples are in [`profiles/`](profiles): *WASD Minimal* (Outline, arrow indicator), *MOBA Neon* (Neon Glass, QWER, click counters), *Rhythm Light* (Frost, Z/X plus mouse buttons, instant animation) and *Shortcuts* (Smoke Glass, combo keys, no mouse). They are also offered under **Layout → Start from…**.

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

**Whole app** (`xvfb-run node tools/bench/app-usage.js`, Linux container with software rendering; Windows numbers will differ):

| Mode | CPU (one core) | Memory (PSS, all processes) |
|---|---|---|
| OBS mode, idle (tray only) | **0 %** | 136 MB (GPU process skipped) |
| On-screen window, idle | **0.05 %** | 255 MB |
| On-screen window, constant mouse movement + keys | 20.7 % ¹ | 270 MB |

¹ In this container there is no GPU, so compositing runs on the CPU, and input comes through X11 hooks rather than Raw Input. On Windows with a GPU both shares drop. In OBS mode the drawing happens inside OBS, and GlassKeys itself only forwards input.

**Compared with NohBoard.** NohBoard is a native WinForms app. It redraws its whole keyboard on a 33 ms timer even when nothing happens, and it captures input with low-level hooks. GlassKeys uses less idle CPU (truly 0: no timers, no frames) and adds no hooks to Windows' input path. **Memory is the one thing it can't match**: Electron's baseline is roughly 100–200 MB, while NohBoard typically uses a few tens of MB. To keep this low, no window and no GPU process run in OBS mode (turning on the on-screen window restarts GlassKeys once with the GPU), the settings window is destroyed when you close it, and there is no updater. NohBoard has not been measured side by side on the same machine.

## Privacy

- **Never stored.** No keystroke, button or mouse movement is written to disk, logged or kept in memory beyond one frame. Only *keys currently held* are tracked, to filter OS auto-repeat.
- **Only to your overlays.** Input goes to the overlay pages served by GlassKeys on `127.0.0.1` (or your LAN, only if you turn that on). WebSocket connections from other web pages, and DNS-rebinding hosts, are rejected.
- **Only what's shown.** Keys that aren't in your layout are never forwarded, and the hide hotkey stops forwarding entirely.
- **No telemetry, no update checks, no outbound connections. No admin elevation** unless you click *Fix firewall*.

You can verify this yourself:

```bash
grep -rnE "writeFile|appendFile|createWriteStream|console\.|localStorage|sessionStorage|indexedDB|fetch\(|https?\.request|sendBeacon" src/
```

The only file writes are `config.json` (settings), a copy of the schema, and profiles you export. There is no logging. `tools/e2e/privacy.e2e.js` runs the real app, types and clicks, then searches every file changed on disk for the typed text: only Chromium's own housekeeping files change, and the typed text appears in none of them.

## Troubleshooting

- **Keys don't show in one game.** If the game runs as administrator, Windows doesn't deliver its input to normal apps (NohBoard has the same limit). Start GlassKeys as administrator yourself only if you need it.
- **Some keys are missing or wrong.** Switch **Advanced → Input capture** to *Compatibility*.
- **OBS shows nothing.** Open `http://127.0.0.1:8766/` in a browser on the same PC. If that's blank too, check **Output → Status**; the port may be taken, so pick another.
- **The movement dot doesn't move in a game.** **Output → Status → Mouse movement** should say *Raw Input*.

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
               core.js (config, themes, profiles, game rules), main.js (tray, hotkeys, windows)
src/overlay/   anim.js (physics core, no DOM) + overlay.js (DOM writes: transform/opacity only)
src/settings/  settings window and layout editor (no framework)
src/shared/    key names and layout geometry, used by both sides
```

## License

GPL-3.0-or-later. See [LICENSE](LICENSE) and [NOTICE.md](NOTICE.md). Input capture, the server and the firewall helper are adapted from [KeyCast](https://github.com/yzRobo/KeyCast) (GPL-3.0-or-later). Layout and style concepts are inspired by [NohBoard](https://github.com/ThoNohT/NohBoard) (GPL-2.0-or-later); no NohBoard code is used.
