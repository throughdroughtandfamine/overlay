# Notices and attribution

GlassKeys is free software: you can redistribute it and/or modify it under the
terms of the GNU General Public License as published by the Free Software
Foundation, either version 3 of the License, or (at your option) any later
version. See [LICENSE](LICENSE).

Copyright (C) 2026 GlassKeys contributors.

## Code derived from KeyCast (GPL-3.0-or-later)

<https://github.com/yzRobo/KeyCast>, Copyright (C) KeyCast contributors.

These files are adapted from KeyCast and modified for GlassKeys (changes made
in November 2026):

| GlassKeys file | Derived from | Main changes |
|---|---|---|
| `src/main/input.js` | `src/listener.js` | Feeds a per-frame batcher; Raw Input capture for keys/buttons/wheel on Windows; uiohook kept as the fallback |
| `native/rawinput/rawinput.c` | `native/rawinput/rawinput.c` | N-API resolved at runtime (mingw cross-compile), keyboard/button/wheel capture, wake-on-input, foreground process lookup |
| `src/main/server.js` | `src/server.js` | Binds to loopback by default, Origin/Host checks, per-client frame pacing |
| `scripts/fix-firewall.ps1` | `scripts/fix-connection.ps1` | Renamed to GlassKeys, same behaviour |

## Ideas from NohBoard (GPL-2.0-or-later), no code copied

<https://github.com/ThoNohT/NohBoard>, Copyright (C) 2016 Eric Bataille.

NohBoard's source headers grant "version 2 of the License, or (at your option)
any later version", which is compatible with GPL-3.0. GlassKeys still copies
no NohBoard code or layout files. It takes these concepts: layout elements
(keyboard keys, mouse keys, scroll, speed indicator) defined separately from
styles, a default style with per-element overrides, and separate idle and
pressed substyles.

## Third-party runtime dependencies

- [uiohook-napi](https://github.com/SnosMe/uiohook-napi): MIT
- [ws](https://github.com/websockets/ws): MIT
- [Electron](https://www.electronjs.org/): MIT (bundles Chromium and Node.js under their own licenses)

## Fonts
`src/overlay/fonts/` bundles Inter, JetBrains Mono, Space Grotesk, Orbitron, Rajdhani and Fredoka (latin subsets, via Fontsource), each under the SIL Open Font License 1.1. See `src/overlay/fonts/OFL.txt` for the copyright holders and the license text.
