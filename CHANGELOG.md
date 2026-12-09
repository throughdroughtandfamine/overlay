# Changelog

## 0.3.0
- Much lighter in OBS mode: the background part (input, overlay server, tray, hotkeys) now runs without a browser engine. About 20 MB instead of 50 MB, in one process instead of five (Linux measurement; CI measures Windows).
- Settings and the on-screen window run in a separate process that starts when needed and exits completely when they close.
- Turning on the on-screen window no longer restarts all of GlassKeys, only its window process. Settings stay open.
- `GlassKeys.exe --quit` stops a running GlassKeys.

## 0.2.0
- Real version numbers. Every version gets its own release page and stays downloadable.
- Stable download links: `releases/download/latest/GlassKeys-Setup.exe` and `GlassKeys-Portable.exe` always point at the newest build.

## 0.1.0
- First release: OBS Browser Source and on-screen (NVIDIA) overlay, Raw Input capture, 14 glass themes, colour picker, layout editor, per-game profiles.
