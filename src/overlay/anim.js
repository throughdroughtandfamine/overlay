// anim.js - GlassKeys animation core. Pure (no DOM), runs in the browser and
// in Node (tests, benchmark harness).
//
// * Physics runs at a fixed 240 Hz step; render values are interpolated
//   between the last two steps, so 60/144/240 Hz displays all see the same
//   motion (delta-time based, never frame-count based).
// * Input is queued and applied at the start of the next frame. Animation is
//   never driven by when messages arrive.
// * frame() returns false once everything has settled: the caller stops
//   requesting frames (zero CPU while idle, even with a key held down).
// * No allocations per frame (no GC pauses mid-stream).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.GKAnim = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  const STEP_MS = 1000 / 240;
  const MAX_FRAME_MS = 100; // after a stall, don't fast-forward seconds of physics
  const TRAIL_CAP = 320;
  const REF_SPEED = 1500; // px/s that maps to n = 1 at sensitivity 1

  const EASE = {
    linear: (u) => u,
    easeOutQuad: (u) => 1 - (1 - u) * (1 - u),
    easeOutCubic: (u) => 1 - (1 - u) * (1 - u) * (1 - u),
    easeOutQuart: (u) => 1 - Math.pow(1 - u, 4),
    easeOutExpo: (u) => (u >= 1 ? 1 : 1 - Math.pow(2, -10 * u)),
    easeInOutCubic: (u) => (u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) / 2)
  };

  const PRESETS = {
    smooth: { attackMs: 40, minHoldMs: 60, releaseMs: 240, releaseEase: 'easeOutCubic', pressScale: 0.96, stiffness: 700, damping: 0.7, glow: 0.6, glowMs: 280 },
    snappy: { attackMs: 10, minHoldMs: 45, releaseMs: 110, releaseEase: 'easeOutQuad', pressScale: 0.95, stiffness: 1500, damping: 0.85, glow: 0.4, glowMs: 160 },
    instant: { attackMs: 0, minHoldMs: 35, releaseMs: 0, releaseEase: 'linear', pressScale: 1, stiffness: 0, damping: 1, glow: 0, glowMs: 0 }
  };

  const MOUSE_DEFAULTS = {
    style: 'spring', // spring | arrow | trail
    sensitivity: 1,
    curve: 0.6, // response exponent: <1 boosts slow movement, saturates fast flicks
    smoothingMs: 35, // EMA time constant for velocity
    stiffness: 220,
    damping: 1, // damping ratio: 1 = critically damped
    overshoot: false, // multiplies the damping ratio by 0.7 (about 5% bounce)
    trailMs: 320
  };

  const clamp01 = (x) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const wrapPi = (a) => a - 2 * Math.PI * Math.floor((a + Math.PI) / (2 * Math.PI));

  function resolveAnimation(a) {
    const base = PRESETS[(a && a.preset) || 'smooth'] || PRESETS.smooth;
    const out = Object.assign({}, base, pickDefined(a));
    out.ease = EASE[out.releaseEase] || EASE.easeOutCubic;
    out.depth = 1 - out.pressScale;
    out.stiffness = Math.min(Math.max(out.stiffness, 0), 4000);
    return out;
  }

  // Values explicitly set alongside a named preset override it ("advanced").
  function pickDefined(a) {
    const o = {};
    if (!a) return o;
    for (const k of Object.keys(PRESETS.smooth)) if (a[k] !== undefined && a[k] !== null) o[k] = a[k];
    return o;
  }

  function createEngine() {
    let A = resolveAnimation(null);
    let M = Object.assign({}, MOUSE_DEFAULTS);
    let mouseOn = false;

    // --- key state (struct of arrays, sized by setKeyCount) ---
    let n = 0;
    let down, t0, p0, rel, pr, glowAt, glowFrom, dep, depV, depPrev;
    const out = {
      press: new Float32Array(0),
      scale: new Float32Array(0),
      glow: new Float32Array(0),
      dotX: 0, dotY: 0, dotOpacity: 0,
      arrowAngle: 0, arrowLen: 0,
      trail: new Float64Array(TRAIL_CAP * 3), trailStart: 0, trailCount: 0, trailMs: M.trailMs, now: 0
    };

    // --- queued input (applied at the next frame) ---
    const qType = [];
    const qKey = [];
    let inX = 0, inY = 0, inDt = 0;

    // --- mouse physics ---
    let sampleX = 0, sampleY = 0; // velocity sample of the last frame, px/s
    let vx = 0, vy = 0; // EMA velocity, px/s
    let px = 0, py = 0, pvx = 0, pvy = 0, ppx = 0, ppy = 0; // spring dot (unit disc)
    let ang = 0, angV = 0, angPrev = 0, len = 0, lenV = 0, lenPrev = 0;

    let last = null; // last frame time
    let sim = 0; // physics clock
    let acc = 0;
    let trailHead = 0, trailCount = 0;

    function setKeyCount(count) {
      n = count;
      down = new Uint8Array(n);
      t0 = new Float64Array(n);
      p0 = new Float64Array(n);
      rel = new Float64Array(n).fill(-Infinity);
      pr = new Float64Array(n);
      glowAt = new Float64Array(n).fill(-Infinity);
      glowFrom = new Float64Array(n);
      dep = new Float64Array(n);
      depV = new Float64Array(n);
      depPrev = new Float64Array(n);
      out.press = new Float32Array(n);
      out.scale = new Float32Array(n).fill(1);
      out.glow = new Float32Array(n);
      qType.length = 0;
      qKey.length = 0;
    }

    function pressCurve(i, t) {
      const u = A.attackMs > 0 ? clamp01((t - t0[i]) / A.attackMs) : 1;
      return p0[i] + (1 - p0[i]) * EASE.easeOutCubic(u);
    }

    function pressValue(i, t) {
      if (t < rel[i]) return pressCurve(i, t);
      if (rel[i] === -Infinity) return 0;
      const u = A.releaseMs > 0 ? clamp01((t - rel[i]) / A.releaseMs) : 1;
      return pr[i] * (1 - A.ease(u));
    }

    // Short glow pulse on press: finite ease-out over glowMs (no long tail).
    function glowValue(i, t) {
      if (A.glow <= 0 || A.glowMs <= 0) return 0;
      const u = (t - glowAt[i]) / A.glowMs;
      if (u >= 1 || u < 0) return 0;
      return glowFrom[i] * (1 - u) * (1 - u);
    }

    function applyDown(i, t) {
      if (down[i]) return;
      p0[i] = pressValue(i, t);
      t0[i] = t;
      rel[i] = Infinity;
      down[i] = 1;
      if (A.glow > 0) {
        glowFrom[i] = Math.max(glowValue(i, t), A.glow);
        glowAt[i] = t;
      }
    }

    function applyUp(i, t) {
      if (!down[i]) return;
      down[i] = 0;
      rel[i] = Math.max(t, t0[i] + A.minHoldMs);
      pr[i] = pressCurve(i, rel[i]);
    }

    function physicsStep(dtMs) {
      const dt = dtMs / 1000;
      sim += dtMs;
      // key depress springs
      if (A.depth > 0 && A.stiffness > 0) {
        const k = A.stiffness;
        const c = 2 * A.damping * Math.sqrt(k);
        for (let i = 0; i < n; i++) {
          const target = sim < rel[i] ? 1 : 0;
          depPrev[i] = dep[i];
          const a = k * (target - dep[i]) - c * depV[i];
          depV[i] += a * dt;
          dep[i] += depV[i] * dt;
          if (Math.abs(target - dep[i]) < 1e-3 && Math.abs(depV[i]) < 1e-2) {
            dep[i] = target;
            depV[i] = 0;
          }
        }
      }
      if (!mouseOn) return;
      // velocity EMA (time-based, so identical at any frame rate)
      const kE = M.smoothingMs > 0 ? 1 - Math.exp(-dtMs / M.smoothingMs) : 1;
      vx += (sampleX - vx) * kE;
      vy += (sampleY - vy) * kE;
      const speed = Math.hypot(vx, vy);
      if (speed < 0.5 && sampleX === 0 && sampleY === 0) {
        vx = vy = 0;
      }
      const nrm = (speed * M.sensitivity) / REF_SPEED;
      const r = nrm > 0 ? 1 - Math.exp(-Math.pow(nrm, M.curve)) : 0;
      const tx = speed > 0 ? (vx / speed) * r : 0;
      const ty = speed > 0 ? (vy / speed) * r : 0;
      const K = M.stiffness;
      const zeta = M.overshoot ? M.damping * 0.7 : M.damping;
      const C = 2 * zeta * Math.sqrt(K);
      // spring dot
      ppx = px; ppy = py;
      pvx += (K * (tx - px) - C * pvx) * dt;
      pvy += (K * (ty - py) - C * pvy) * dt;
      px += pvx * dt;
      py += pvy * dt;
      // arrow: length follows speed, angle along the shortest path
      lenPrev = len;
      lenV += (K * (r - len) - 2 * Math.sqrt(K) * lenV) * dt;
      len += lenV * dt;
      angPrev = ang;
      if (nrm > 0.03) {
        const diff = wrapPi(Math.atan2(ty, tx) - ang);
        const Ka = K * 1.5;
        angV += (Ka * diff - 2 * Math.sqrt(Ka) * angV) * dt;
      } else {
        angV *= Math.exp(-dt * 20);
      }
      ang += angV * dt;
      if (ang > Math.PI || ang < -Math.PI) {
        const w = wrapPi(ang);
        angPrev += w - ang;
        ang = w;
      }
    }

    function mouseSettled() {
      return vx === 0 && vy === 0 && inX === 0 && inY === 0 &&
        Math.abs(px) < 1e-3 && Math.abs(py) < 1e-3 && Math.abs(pvx) < 1e-2 && Math.abs(pvy) < 1e-2 &&
        len < 1e-3 && Math.abs(lenV) < 1e-2;
    }

    // Advance to frame time t (ms). Returns true while anything is animating.
    function frame(t) {
      let dt = last === null ? STEP_MS : t - last;
      if (dt < 0) dt = 0;
      if (dt > MAX_FRAME_MS) dt = MAX_FRAME_MS;
      last = t;
      if (sim === 0 || t - sim > MAX_FRAME_MS * 2) sim = t - dt; // (re)align after sleep

      // 1. apply queued input, stamped at the previous frame boundary (input
      //    arrived somewhere in between), so the first frame already shows it.
      const tIn = t - dt;
      for (let j = 0; j < qType.length; j++) {
        const i = qKey[j];
        if (qType[j] === 1) applyDown(i, tIn);
        else if (qType[j] === 0) applyUp(i, tIn);
        else { applyDown(i, tIn); applyUp(i, tIn); }
      }
      qType.length = 0;
      qKey.length = 0;

      // 2. mouse: per-frame delta -> velocity sample, held until a physics step consumes it
      inDt += dt;
      acc += dt;
      const steps = Math.floor(acc / STEP_MS);
      if (steps > 0) {
        if (mouseOn) {
          sampleX = inDt > 0 ? (inX / inDt) * 1000 : 0;
          sampleY = inDt > 0 ? (inY / inDt) * 1000 : 0;
        }
        inX = inY = inDt = 0;
        for (let s = 0; s < steps; s++) physicsStep(STEP_MS);
        acc -= steps * STEP_MS;
      }
      const alpha = acc / STEP_MS;

      // 3. render values
      let active = false;
      for (let i = 0; i < n; i++) {
        const p = pressValue(i, t);
        out.press[i] = p;
        const g = glowValue(i, t);
        out.glow[i] = g;
        let d;
        if (A.depth <= 0) d = 0;
        else if (A.stiffness <= 0) d = t < rel[i] ? 1 : 0;
        else d = depPrev[i] + (dep[i] - depPrev[i]) * alpha;
        out.scale[i] = 1 - A.depth * d;
        if (g > 0) active = true;
        else if (t < rel[i]) {
          // held: animating only during the attack, or while a release is pending (min hold)
          if ((A.attackMs > 0 && t - t0[i] < A.attackMs) || rel[i] !== Infinity) active = true;
        } else if (rel[i] !== -Infinity && t - rel[i] < A.releaseMs) {
          active = true; // release fade
        }
        if (!active && A.depth > 0 && A.stiffness > 0 && (dep[i] !== (t < rel[i] ? 1 : 0) || depV[i] !== 0)) active = true;
      }

      out.now = t;
      out.trailMs = M.trailMs;
      if (mouseOn) {
        const x = ppx + (px - ppx) * alpha;
        const y = ppy + (py - ppy) * alpha;
        out.dotX = x;
        out.dotY = y;
        const l = Math.max(0, lenPrev + (len - lenPrev) * alpha);
        out.arrowLen = l;
        out.arrowAngle = angPrev + wrapPi(ang - angPrev) * alpha;
        out.dotOpacity = clamp01(0.35 + 0.65 * Math.min(1, Math.hypot(x, y) * 1.4));
        const settled = mouseSettled();
        if (M.style === 'trail') {
          // drop expired points
          while (trailCount > 0) {
            const oldest = (trailHead - trailCount + TRAIL_CAP) % TRAIL_CAP;
            if (t - out.trail[oldest * 3 + 2] <= M.trailMs) break;
            trailCount--;
          }
          if (!settled) {
            out.trail[trailHead * 3] = x;
            out.trail[trailHead * 3 + 1] = y;
            out.trail[trailHead * 3 + 2] = t;
            trailHead = (trailHead + 1) % TRAIL_CAP;
            if (trailCount < TRAIL_CAP) trailCount++;
          }
          out.trailStart = (trailHead - trailCount + TRAIL_CAP) % TRAIL_CAP;
          out.trailCount = trailCount;
          if (trailCount > 0) active = true;
        }
        if (!settled) active = true;
        else {
          px = py = pvx = pvy = ppx = ppy = 0;
          len = lenV = lenPrev = 0;
        }
      }
      if (!active) {
        last = null; // next wake starts a fresh clock
        sim = 0;
        acc = 0;
        sampleX = sampleY = 0;
      }
      return active;
    }

    return {
      out,
      setKeyCount,
      setAnimation(a) { A = resolveAnimation(a); },
      setMouse(m) {
        M = Object.assign({}, MOUSE_DEFAULTS, m || {});
        M.trailMs = Math.min(Math.max(M.trailMs, 30), 1000);
        M.stiffness = Math.min(Math.max(M.stiffness, 10), 4000);
        mouseOn = Boolean(m && m.enabled !== false);
        trailCount = 0;
      },
      keyDown(i) { qType.push(1); qKey.push(i); },
      keyUp(i) { qType.push(0); qKey.push(i); },
      pulse(i) { qType.push(2); qKey.push(i); },
      // Hold every listed key down immediately (snapshot on connect), no animation.
      setHeld(i) {
        down[i] = 1; p0[i] = 1; t0[i] = -1e9; rel[i] = Infinity; dep[i] = depPrev[i] = 1;
      },
      addMotion(dx, dy) { if (mouseOn) { inX += dx; inY += dy; } },
      frame,
      isDown: (i) => down[i] === 1
    };
  }

  return { createEngine, PRESETS, MOUSE_DEFAULTS, EASE, STEP_MS, resolveAnimation };
});
