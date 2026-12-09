# GlassKeys plan

## Licenses
- **KeyCast**: GPL-3.0-or-later. We reuse parts of its code, so GlassKeys is **GPL-3.0-or-later**.
- **NohBoard**: the LICENSE file is GPL v2, and every source header says "version 2 … or (at your option) any later version". That makes it GPL-2.0-or-later, which is compatible with GPL-3.0. Even so, it is C#/WinForms, so **we take ideas only and copy no code**: element types (keyboard key, mouse key, scroll, speed indicator), a layout kept separate from styles, a default style with per-element overrides, and press/release substyles.

## Reuse from KeyCast (adapted, with attribution in NOTICE.md)
| KeyCast | GlassKeys |
|---|---|
| `src/listener.js` (uiohook keycode map, drag-event fix, warp filter, raw/hook fallback) | `src/main/input.js`, reworked to feed a per-frame batcher instead of emitting per event |
| `native/rawinput/rawinput.c` (message-only window, RIDEV_INPUTSINK, relative deltas only) | `native/rawinput/rawinput.c`, extended to capture **keys, buttons and wheel through Raw Input too**, so Windows needs no low-level hooks and mouse moves never reach JS. Also adds `foregroundProcess()` for per-game profiles. N-API is resolved at runtime, so it **cross-compiles with mingw** and ships prebuilt (no Visual Studio needed for `npm run dist`). uiohook stays as the compatibility fallback. |
| `src/server.js` (static + WS on one port, path containment, no-store) | `src/main/server.js`: binds **127.0.0.1** by default (LAN is opt-in), checks Origin/Host (blocks web pages and DNS rebinding from reading keystrokes), applies per-client frame-rate pacing |
| `scripts/fix-connection.ps1` | `scripts/fix-firewall.ps1`; runs only when the user clicks it in the LAN settings |

## Rewritten
- Overlay renderer: a new physics/animation core (`src/overlay/anim.js`, a pure module that is unit-tested and benchmarked in Node) plus a DOM layer that changes only `transform` and `opacity`, with the trail on a single canvas.
- Config: one JSON file plus a JSON Schema; the schema also drives defaults and validation, and `fs.watch` hot-reloads it. Profiles, per-game rules, import/export.
- Settings UI (minimal), layout editor, the on-screen overlay window, tray, hotkeys.
- Dropped: KeyCast's auto-updater (GlassKeys makes no network calls at all), KPS counter, combo-success flashes.

## Architecture
```
uiohook-napi ─┐                       ┌─ WS ─> OBS Browser Source (overlay page)
raw-input.node┴─> input.js ─> Batcher ─┤
 (relative)        (state)   (≤1 msg   ├─ WS ─> On-screen overlay window (same page)
                              /frame)  └─ WS ─> Settings live preview (same page)
config.json <─fs.watch─> config.js ─> broadcast {config}
```
- The **Batcher** keeps the down/up transitions and summed mouse deltas since the last send, sends one message per client frame (each client reports its measured refresh rate), and sends immediately (leading edge) after a quiet period so latency stays low. Nothing is kept after a send.
- **Renderer** loop: `requestAnimationFrame` with a fixed 240 Hz physics step (an accumulator, results interpolated for display) and a frame dt clamp. The loop stops completely once every spring has settled and every fade has finished, and an incoming message wakes it.
- Mouse: per-frame delta → velocity → time-based EMA → nonlinear response curve → spring/arrow/trail.
- Keys: press amount (attack, minimum visible hold, eased release fade), a depress spring (scale to about 0.96), and a glow pulse. Each key is three composited layers (idle, pressed, glow) whose opacity or transform is animated.

## Performance vs NohBoard (honest)
- **CPU**: NohBoard redraws its whole GDI+ form on a 33 ms timer even when idle. GlassKeys idles at **0 frames and 0 timers** and only renders while something moves. The target is a lower idle and active CPU than NohBoard.
- **RAM**: Electron cannot match a native WinForms app (NohBoard ≈ 30–50 MB). To reduce it: in OBS-only mode no window exists at all (the rendering happens inside OBS), the settings window is destroyed when closed, and there is no updater. Measured numbers go in the README.
- **GPU**: compositor-only animation; no per-frame blur, box-shadow or layout.

## Milestones
1. Input capture, batcher, server (+ native addon cross-compiled and load-tested under wine).
2. Overlay renderer and animation core, plus a test harness (60/144/240 Hz replay, frame times, layout-count check).
3. Themes (Glass Dark, Mono Light, Neon Outline, Flat Dark), schema, hot reload, profiles.
4. Settings UI, layout editor, overlay window (click-through, edit mode, position per monitor), hotkeys, tray.
5. electron-builder (NSIS + portable), `npm run dist`, README, example profiles, privacy audit, perf report.

## Round 2 (0.2 → 0.7)
Measured baseline (Linux, Xvfb): OBS mode 153 MB PSS in 5 processes (Electron main alone 93 MB). The same core run as plain Node inside the Electron binary (`ELECTRON_RUN_AS_NODE`): one process, about 19 MB private memory.

1. **Releases (0.2.0)**: the version in `package.json`, `CHANGELOG.md`. CI publishes a permanent `vX.Y.Z` release once per version and keeps rebuilding the rolling `latest`. Asset names carry no version, so `releases/download/latest/GlassKeys-Setup.exe` never changes.
2. **Memory (0.3.0)**: the background app runs as Node inside the Electron binary: server, input, config, plus tray and hotkeys in the native addon. Chromium starts only for Settings or the on-screen window, and exits when neither is open. One Electron process talks to the background over a local pipe. In-process mode stays for Linux and tests.
3. **Placement (0.4.0)**: position stored per display as an anchor plus offset in DIP, re-resolved when monitors or scaling change, with a fallback to the primary display. Pure functions with tests for mixed DPI and negative origins.
4. **Overlay look (0.5.0)**: keycap styles (glass, pill, 3D), press effects (sink, glow, ripple, fill, flash), drawn key icons, a click ripple, a spinning wheel, side buttons and a second mouse silhouette, six bundled fonts, themes as complete looks (about 24), board plate variants, and a combo caption (off by default). Everything animates only transform and opacity.
5. **Layouts (0.5.0)**: gaming and minimal templates. The mouse is a switch that can sit left, right or below.
6. **Settings (0.6.0)**: first-run setup (OBS or NVIDIA, layout, theme, drag into OBS), acrylic window, theme preview grid, save as theme, editor multi-select, marquee, align/distribute and snap guides, and keyboard control of the picker and screen map.

Out: controller, shift legends, keys-per-second counter, demo loop, autostart, profile hotkeys, NohBoard import, signing.
