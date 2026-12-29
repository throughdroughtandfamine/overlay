// Windows input diagnostic. Starts the GlassKeys core with real capture,
// injects input with SendInput (mouse moves, clicks, wheel, keys) and checks
// that it reaches an overlay connection. Mouse movement is injected once
// before the overlay connects (that used to stop movement for good).
// Run on Windows:  node tools/diag/windows-input.js
// Inside the app:   set ELECTRON_RUN_AS_NODE=1, then GlassKeys.exe tools\diag\windows-input.js
// Full app:         node tools/diag/windows-input.js --app dist/win-unpacked/GlassKeys.exe
//                   (real Electron with its overlay window open, as users run it)
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawn, spawnSync } = require('child_process');
const WebSocket = require('ws');
const { createCore } = require('../../src/main/core');
const { defaultConfig } = require('../../src/main/defaults');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const CSHARP = `
using System; using System.Runtime.InteropServices; using System.Threading;
public static class Inj {
  [StructLayout(LayoutKind.Sequential)] struct MI { public int dx, dy; public uint data, flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Sequential)] struct KI { public ushort vk, scan; public uint flags, time; public IntPtr extra; }
  [StructLayout(LayoutKind.Explicit)] struct U { [FieldOffset(0)] public MI mi; [FieldOffset(0)] public KI ki; }
  [StructLayout(LayoutKind.Sequential)] struct INPUT { public uint type; public U u; }
  [DllImport("user32.dll")] static extern uint SendInput(uint n, INPUT[] i, int size);
  static void Send(INPUT x) { SendInput(1, new INPUT[] { x }, Marshal.SizeOf(typeof(INPUT))); Thread.Sleep(12); }
  public static void Mouse(int dx, int dy, uint flags, int data) { INPUT x = new INPUT(); x.type = 0; x.u.mi.dx = dx; x.u.mi.dy = dy; x.u.mi.flags = flags; x.u.mi.data = (uint)data; Send(x); }
  static INPUT[] Clicks(int n) { INPUT[] a = new INPUT[n * 2]; for (int i = 0; i < a.Length; i++) { a[i].type = 0; a[i].u.mi.flags = i % 2 == 0 ? 2u : 4u; } return a; }
  // All in one call, no pauses. Prints how many events Windows accepted.
  public static void Burst(int n) { INPUT[] a = Clicks(n); Console.WriteLine("  accepted " + SendInput((uint)a.Length, a, Marshal.SizeOf(typeof(INPUT))) + " of " + a.Length); }
  // An auto clicker: n clicks at a steady rate.
  public static void Steady(int n, int perSecond) { INPUT[] a = Clicks(1); int size = Marshal.SizeOf(typeof(INPUT)); uint ok = 0; var w = System.Diagnostics.Stopwatch.StartNew(); for (int i = 0; i < n; i++) { while (w.Elapsed.TotalMilliseconds * perSecond < i * 1000.0) Thread.SpinWait(50); ok += SendInput(2, a, size); } Console.WriteLine("  accepted " + ok + " of " + n * 2 + " in " + w.ElapsedMilliseconds + " ms"); }
  public static void Key(ushort vk, ushort scan, bool up) { INPUT x = new INPUT(); x.type = 1; x.u.ki.vk = vk; x.u.ki.scan = scan; x.u.ki.flags = up ? 2u : 0u; Send(x); }
}`;

// GlassKeys processes with their private working set (Task Manager's "Memory" column).
function usage(label) {
  const ps = "Get-CimInstance Win32_PerfFormattedData_PerfProc_Process | Where-Object { $_.Name -like 'GlassKeys*' } | ForEach-Object { '{0} {1:N1} {2:N1}' -f $_.IDProcess, ($_.WorkingSetPrivate / 1MB), ($_.WorkingSet / 1MB) }";
  const out = execFileSync('powershell.exe', ['-NoProfile', '-Command', ps], { encoding: 'utf8' }).trim();
  const rows = out ? out.split(/\r?\n/) : [];
  const total = rows.reduce((s, r) => s + Number(r.split(' ')[1].replace(/,/g, '')), 0);
  console.log(`memory, ${label}: ${rows.length} process(es), ${total.toFixed(1)} MB private working set [pid private MB, working set MB: ${rows.join(' | ')}]`);
  return rows.length;
}

function inject(lines) {
  const script = `Add-Type -TypeDefinition @'\n${CSHARP}\n'@\n${lines.join('\n')}`;
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], { stdio: 'inherit' });
}

const move = (n) => Array.from({ length: n }, () => '[Inj]::Mouse(15, -6, 1, 0)');
const click = (down, up) => [`[Inj]::Mouse(0, 0, ${down}, 0)`, `[Inj]::Mouse(0, 0, ${up}, 0)`];
const key = (vk, scan) => [`[Inj]::Key(${vk}, ${scan}, $false)`, `[Inj]::Key(${vk}, ${scan}, $true)`];

(async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-diag-'));
  const cfg = defaultConfig();
  cfg.server.port = 18000 + Math.floor(Math.random() * 2000);
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
  const appExe = process.argv[2] === '--app' ? process.argv[3] : null;
  let core = null;
  let app = null;
  let port = cfg.server.port;
  const appEnv = Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir });
  if (appExe) {
    // Started like a user would: the launcher leaves, the background process stays.
    app = spawn(appExe, ['--background'], { env: appEnv, stdio: 'ignore', detached: true }); // own process group
    await sleep(8000);
    console.log(`launcher exit code: ${app.exitCode}`);
    usage('OBS mode (tray only)');
    cfg.overlayWindow.enabled = true; // hot reload: the UI process starts with the overlay window
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
    await sleep(8000);
    usage('on-screen window');
    console.log(`host: full app ${path.basename(appExe)} with its overlay window, port ${port}`);
  } else {
    core = createCore({ configDir: dir });
    await core.start();
    const st = core.status();
    port = st.port;
    console.log(`host: ${process.versions.electron ? 'Electron ' + process.versions.electron : 'Node ' + process.version}`);
    console.log(`key labels: ${JSON.stringify(st.keyLabels)}`);
    console.log(`capture: ${st.capture}, movement: ${st.motion}, server: ${st.listening ? 'port ' + st.port : st.error}`);
  }

  inject(move(10)); // mouse moves before any overlay is connected
  await sleep(200);

  const msgs = [];
  const ws = new WebSocket(`ws://127.0.0.1:${port}/?role=overlay`);
  ws.on('message', (d) => msgs.push(JSON.parse(d)));
  await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
  ws.send(JSON.stringify({ t: 'hello', hz: 60 }));
  await sleep(200);

  inject([
    ...move(20),
    ...click(0x2, 0x4), // left
    ...click(0x8, 0x10), // right
    '[Inj]::Mouse(0, 0, 0x800, 120)', // wheel up
    '[Inj]::Mouse(0, 0, 0x800, -120)', // wheel down
    ...key(0x57, 0x11), // W
    ...key(0x20, 0x39), // Space
    ...key(0xa0, 0x2a), // left Shift
    ...move(20)
  ]);
  await sleep(800);

  const events = msgs.filter((m) => m.t === 'in').flatMap((m) => m.e || []);
  const motion = msgs.filter((m) => m.m).reduce((s, m) => s + Math.hypot(m.m[0], m.m[1]), 0);
  const want = ['+m1', '-m1', '+m2', '-m2', '*wheelup', '*wheeldown', '+w', '-w', '+space', '-space', '+lshift', '-lshift'];
  const missing = want.filter((e) => !events.includes(e));
  console.log(`events received: ${events.join(' ') || '(none)'}`);
  console.log(`movement received: ${motion.toFixed(1)} px in ${msgs.filter((m) => m.m).length} messages`);
  const native = core && process.platform === 'win32' ? require(`../../native/rawinput/prebuilt/win32-${process.arch}/rawinput.node`) : null;
  for (const [name, n, call] of [['100 clicks a second', 200, '[Inj]::Steady(200, 100)'], ['1000 clicks a second', 2000, '[Inj]::Steady(2000, 1000)'], ['all at once', 500, '[Inj]::Burst(500)']]) {
    const seen = msgs.length;
    const was = native ? native.stats() : null;
    inject([call]);
    await sleep(1500);
    const got = msgs.slice(seen).flatMap((m) => m.e || []);
    const clicks = [got.filter((e) => e === '+m1').length, got.filter((e) => e === '-m1').length];
    console.log(`clicks, ${name}: ${clicks[0]} presses and ${clicks[1]} releases of ${n}` + (native ? ` (Windows reported ${native.stats().map((v, i) => v - was[i]).join(', not read ').replace(/not read (\d+)$/, 'dropped $1')})` : ''));
    // Hundreds in one instant: Windows itself merges a few, so what counts is passing on all it reports.
    const due = name !== 'all at once' ? n : native ? native.stats()[0] - was[0] : clicks[0];
    if (!due || clicks[0] !== due || clicks[1] !== due) missing.push(`clicks (${name})`);
  }
  ws.close();
  if (core) await core.stop();
  if (app) {
    spawnSync(appExe, ['--quit'], { env: appEnv, stdio: 'ignore', detached: true });
    await sleep(3000);
    const left = usage('after --quit');
    if (left) {
      console.log('FAIL: GlassKeys processes still running after --quit');
      process.exit(1);
    }
    // For comparison: the old all-in-Electron mode, OBS mode.
    cfg.overlayWindow.enabled = false;
    fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(cfg));
    const old = spawn(appExe, ['--background'], { env: Object.assign({}, appEnv, { GLASSKEYS_MODE: 'inproc' }), stdio: 'ignore', detached: true });
    await sleep(8000);
    usage('in-process mode (before 0.3), OBS mode');
    spawnSync('taskkill', ['/PID', String(old.pid), '/T', '/F'], { stdio: 'ignore' });
  }
  if (missing.length || motion === 0) {
    console.log(`FAIL: missing ${[...missing, motion === 0 ? 'movement' : ''].filter(Boolean).join(', ')}`);
    process.exit(1);
  }
  console.log('PASS: keys, mouse buttons, wheel and movement all reach the overlay');
  process.exit(0);
})().catch((e) => {
  console.error('FAIL', e);
  process.exit(1);
});
