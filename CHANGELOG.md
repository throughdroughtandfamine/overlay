# Changelog

## 0.7.0
- First start: a three-step setup (OBS or on screen, layout, theme). For OBS, drag the tile into a scene to add the Browser Source at the right size.
- Layout editor: select several keys (Shift-click, drag a box, Ctrl+A), then align, spread evenly or match sizes. Guide lines show when edges line up.
- Save as theme: keeps the current look as your own theme.
- Theme tiles show each theme's key style, font and board.
- Keyboard: the colour picker's colour area and the screen map's overlay move with the arrow keys; Escape closes the picker.
- Windows 11: the settings window has an acrylic background.

## 0.6.0
- Six new layouts under Layout → Start from: FPS Compact, MMO Bar (with side buttons), MOBA Ring, WASD + Space, Rhythm 4K and Arrows + ZXC.
- Mouse → Place: put the mouse left of, right of or below the keys in one click.

## 0.5.0
- 24 themes, each a complete look: ten new (Arctic, Candy, Cyber, Esports, Graphite, Mono Line, Paper, Retro, Sunset, Terminal), the rest refreshed.
- Key styles: glass, pill and 3D keycaps.
- Press effects: glow, sink, ripple, fill and flash. Each theme picks one; Look → Style changes it.
- Boards: glass, frame or solid plate behind the keys.
- Six bundled fonts: Inter, Space Grotesk, Rajdhani, Orbitron, Fredoka, JetBrains Mono.
- Icons on arrow, Enter, Backspace, Tab, Shift, Caps Lock and Windows keys.
- Mouse: click ripple, the wheel spins a notch per scroll, side buttons, and an ergonomic shape.
- Combo caption: shows held keys as “Ctrl + Shift + W” under the keys. Off by default.

## 0.4.0
- On-screen overlay placement holds up with several monitors and display scaling. Each monitor remembers the spot as a position relative to its edges, so a corner stays a corner after changing resolution or scaling (100/125/150 %), resizing the overlay, or unplugging and replugging a monitor.
- The overlay moves back to its spot as soon as Windows reports a monitor change.
- Monitors are recognised by their id, then by name, so a monitor on another port keeps its spot.
- Screen map: the monitor list shows each display's scaling.

## 0.3.0
- Much lighter in OBS mode: the background part (input, overlay server, tray, hotkeys) now runs without a browser engine. On Windows: 17 MB in one process instead of 37 MB in three.
- Settings and the on-screen window run in a separate process that starts when needed and exits completely when they close.
- Turning on the on-screen window no longer restarts all of GlassKeys, only its window process. Settings stay open.
- `GlassKeys.exe --quit` stops a running GlassKeys.

## 0.2.0
- Real version numbers. Every version gets its own release page and stays downloadable.
- Stable download links: `releases/download/latest/GlassKeys-Setup.exe` and `GlassKeys-Portable.exe` always point at the newest build.

## 0.1.0
- First release: OBS Browser Source and on-screen (NVIDIA) overlay, Raw Input capture, 14 glass themes, colour picker, layout editor, per-game profiles.
