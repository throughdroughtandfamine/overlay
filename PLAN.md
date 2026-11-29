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
