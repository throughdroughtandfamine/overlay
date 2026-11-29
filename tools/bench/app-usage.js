// Measures the real Electron app's CPU and memory (Linux, under Xvfb):
//   A. OBS mode: started with --background, no windows open
//   B. on-screen overlay window enabled, idle
//   C. on-screen overlay window enabled, during input (mouse + keys)
// CPU = utime+stime of every GlassKeys process over the window, as % of one
// core. Memory = PSS (shared pages split fairly between processes).
// Run: xvfb-run -a -s "-screen 0 1920x1080x24" node tools/bench/app-usage.js
const { spawn, execSync } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const ELECTRON = path.join(ROOT, 'node_modules', 'electron', 'dist', 'electron');
const HZ = 100; // USER_HZ
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function tree(pid) {
  const out = [pid];
  for (let i = 0; i < out.length; i++) {
    try {
      const kids = fs.readFileSync(`/proc/${out[i]}/task/${out[i]}/children`, 'utf8').trim();
      if (kids) out.push(...kids.split(/\s+/).map(Number));
    } catch (err) { /* exited */ }
  }
  return out;
}

function sample(pid) {
  let ticks = 0;
  let pss = 0;
  const procs = [];
  for (const p of tree(pid)) {
    try {
      const stat = fs.readFileSync(`/proc/${p}/stat`, 'utf8');
      const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ');
      ticks += Number(f[11]) + Number(f[12]);
      const roll = fs.readFileSync(`/proc/${p}/smaps_rollup`, 'utf8');
      const kb = Number((roll.match(/^Pss:\s+(\d+)/m) || [0, 0])[1]);
      pss += kb;
      const cmd = fs.readFileSync(`/proc/${p}/cmdline`, 'utf8');
      const type = (cmd.match(/--type=([a-z-]+)/) || [0, 'main'])[1];
      procs.push(`${type}:${Math.round(kb / 1024)}MB`);
    } catch (err) { /* exited */ }
  }
  return { ticks, pssMB: pss / 1024, procs };
}

async function measure(pid, seconds, during) {
  const a = sample(pid);
  const t0 = Date.now();
  const work = during ? during() : null;
  await sleep(seconds * 1000);
  if (work) work.stop();
  const b = sample(pid);
  const secs = (Date.now() - t0) / 1000;
  return { cpu: ((b.ticks - a.ticks) / HZ / secs) * 100, pss: b.pssMB, procs: b.procs };
}

function inputLoad() {
  let on = true;
  (async () => {
    let i = 0;
    while (on) {
      execSync(`xdotool mousemove_relative -- ${i % 2 ? 9 : -9} ${i % 3 ? 4 : -4}`);
      if (i % 12 === 0) execSync('xdotool key w');
      i++;
      await sleep(8);
    }
  })();
  return { stop: () => (on = false) };
}

async function run(label, windowEnabled, scenarios) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'gk-usage-'));
  const { defaultConfig } = require(path.join(ROOT, 'src', 'main', 'defaults'));
  const c = defaultConfig();
  c.overlayWindow.enabled = windowEnabled;
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify(c));
  const child = spawn(ELECTRON, [ROOT, '--no-sandbox', '--background'], { env: Object.assign({}, process.env, { GLASSKEYS_CONFIG_DIR: dir }), stdio: 'ignore' });
  await sleep(6000); // startup settles
  const rows = [];
  for (const [name, secs, load] of scenarios) {
    const r = await measure(child.pid, secs, load);
    rows.push({ scenario: `${label}: ${name}`, 'CPU % of one core': +r.cpu.toFixed(2), 'memory PSS MB': +r.pss.toFixed(0), processes: r.procs.join(' ') });
  }
  child.kill();
  await sleep(1000);
  return rows;
}

(async () => {
  const rows = [];
  rows.push(...(await run('A. OBS mode (tray only)', false, [['idle 20 s', 20]])));
  rows.push(...(await run('B/C. on-screen window', true, [['idle 20 s', 20], ['input 10 s', 10, inputLoad]])));
  console.table(rows);
})();
