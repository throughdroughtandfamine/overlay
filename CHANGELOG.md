# Changelog

## 0.14.0
- **New look**: light catches the rim of the keys, the board and the mouse, and pressed keys glow from within. In every theme.
- Smooth, the default feel: keys press deeper, spring back livelier and glow richer.
- **Motion → Mouse lean** and **Board tilt** (both off by default): the mouse leans into its movement, and the board gives toward the key you press.
- The overlay fades in and out when it starts, when you hide it and when the profile changes.
- **Themes**: 13 instead of 38, reworked as one family: clear or dark glass, colour in the edges, soft pressed keys and near-white letters. New: **Onyx**, **Blush**, **Haze**, **Sky** and **Lilac**. An overlay using a theme that is gone keeps it.
- **Theme → Accent** recolours the edges as well as pressed keys, in softer colours.
- **Overlay**: lit keys and mouse buttons cast light around them, letters have a crisp edge, the movement circle is a soft dish, and mouse buttons have round corners.
- **Fast clicks**: every click shows. A button that is still lit blinks on the next click instead of staying solid, and very fast bursts (auto clickers) are never dropped.
- **Looks**: five instead of nine, led by Clear Glass, Candy and Onyx.
- **Settings, new look**: a quiet black window lit by your overlay and its backdrop, its own title bar, screens and sections as plain words, one set of round controls. Notifications carry a picture and wait while the mouse is on them. Follows the Windows "reduce motion" setting.
- **Setup** and the first start are redrawn around a picture of your overlay: drag it into OBS, or drag it to its place on the screen. Turning the on-screen overlay on brings you back to Setup.
- Fixed: OBS 30 showed a faint box around a pressed mouse button.
- Lighter on fast monitors: up to 120 frames per second by default (Motion → Frame rate, Advanced), instead of every refresh. Settings no longer blurs areas with nothing behind them.
- **Updates**: GlassKeys asks once whether to update automatically. When on, it looks for a new version each time it opens, downloads it in the background, checks it, and installs it at the next start (or when you press **Restart**), never while you are streaming. Off until you turn it on: no requests are made before that. The portable version tells you and links to the download.
- **Advanced → Start with Windows**.
- **Setup → OBS → Profile**: an OBS source can stay on one profile, so each scene can show its own overlay.
- **Next profile** hotkey. A hotkey another app already uses is marked "In use".

## 0.13.0
- **Keys → Image**: put your own picture (PNG, JPG or WebP) behind the board, inside every key and the mouse, or only on pressed keys. Fill or whole, opacity, blur, dim and focus point.
- Exported profiles carry their image.
- Glass themes: labels and icons stay readable on bright scenes, keys and mouse keep a fine edge, and the mouse is clear glass instead of a dark patch. The board's shadow no longer ends in a hard edge.
- **Setup → OBS**: drag the overlay straight into OBS. First start is shorter, with everything in view.
- New keys are labelled as in your keyboard layout (Ü, Ö, Ñ…).
- Fixed: a key let go inside a UAC prompt, the lock screen or an admin window stayed lit.
- Fixed: a key let go while the overlay was reconnecting stayed lit.
- Fixed: in OBS 30 the board, key backgrounds and per-key colours were missing.
- Fixed: GlassKeys didn't open when its port was in use. It now opens and says so.
- Fixed: a mistake in config.json could lose every profile at the next change. The file is now kept as `config.json.bad`.
- Fixed: a malformed request could stop the background process; quitting or changing the port could hang; two quick changes could leave LAN access on.
- Fixed: the profile menu opened behind the preview, and "Instant" was cut off in Motion.
- Fixed: F13–F24 lit the wrong key or none.
- Seam glow keeps its soft fill in every theme. Settings: focus is visible on switches and stays put with the keyboard.

## 0.12.0
- Redrawn mouse: every style is a real outline, each button is cut to the shell, and a click lights only that button.
- Mouse styles: Classic, Pro (esports shape with long buttons), Contour (a raised cover inside a rim) and Panel (movement on top, side buttons under it, M1 | wheel | M2 below). Sleek becomes Pro, Floating becomes Contour, Compact becomes Classic.
- Side buttons sit on the left flank; the wheel is ribbed.
- Mouse → Click: **Same as keys** or **Seam glow** (a softer fill with glowing edges). Mouse → Labels.
- The mouse sizes itself to the keys; drag its corner to size it by hand.
- Long key labels shrink to fit. Corner keys stay inside pill, rounded and cut-corner boards. Tighter board padding.

## 0.11.0
- Mouse styles: Classic, Sleek (long esports shape with a DPI button), Compact, Floating (buttons without a body) and Panel. Mouse → Style shows each one drawn in your theme.
- Press effects: **Pop** (the key grows and springs back) and **Lift** (it rises off a shadow).
- Motion → Feel: **Bouncy** (a small spring bounce) and **Soft** (slow, gentle fades).
- Four new themes: Prism, Carbon, Mist and Arcade (38 in all). Candy now pops; Porcelain and Velvet lift.

## 0.10.1
- Fixed: the preview could stay blank when a GlassKeys from an earlier version or another copy was still running in the tray. Starting GlassKeys now replaces it.
- Fixed: the portable exe no longer leaves a background process running from files it has deleted; it runs as one process.
- The preview says "Preview not loading" instead of staying blank.

## 0.10.0
- 14 new themes: Obsidian, Porcelain, Sandstone, Forest, Steel, Blueprint, Lava, Ink, Gold Line, Coral Reef, Matcha, Signal, Velvet, Glacier (34 in all). Holo, Sakura, Mint and Champagne are retired; profiles using them switch to Velvet, Coral Reef, Glacier and Gold Line.
- **Looks**: nine ready-made combinations of layout, theme and mouse placement, in their own tab and on first start.
- Board shapes: round, pill, cut corners, floating.
- Labels: centred or in the corner; as typed, UPPER or lower.
- **Focus**: fades keys that aren't pressed so presses stand out.

## 0.9.0
- **+ Key** keeps going: press keys one after another to add them side by side, Esc to finish.
- Double-click a key on the preview to rename it there.
- Pressed colour per key (Layout → select a key), or `"color": "#rrggbb"` in config.json.

## 0.8.0
- Settings open on **Customise**: the real overlay large in the middle (Fit or 100%), settings on the right in five sections (Theme, Keys, Layout, Mouse, Motion).
- Preview backdrops: bright, dark, light, transparent, or your own screenshot (kept on this PC).
- Click a key, the board or the mouse in the preview to jump to its settings. Hold **Compare** to see the saved look.
- **Edit layout** edits keys right on the preview.
- **Simple** shows the essentials (Accent, Key tint, Size S/M/L/XL, See-through); **Advanced** shows everything. **Find a setting** searches every section.
- Undo and redo for every change; deleting or resetting shows an Undo button instead of asking.
- Theme tiles are drawn with your layout, preview on hover, and can be starred as favourites.
- The settings window takes the theme's accent, opens larger and remembers its size and position. Below 1100 px the settings become a drawer.
- Removed: per-game profile switching and the Ergo mouse shape (existing configs switch to the Mouse shape).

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
