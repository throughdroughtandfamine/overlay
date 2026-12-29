// Coalesces input into at most one message per client frame (each overlay reports
// its refresh rate); the first event after a quiet period goes out at once.
// Only keys the layout shows are forwarded, and a batch is dropped once sent.

const MAX_BATCH = 256;
const DEFAULT_HZ = 60;
// A key "pressed" again after this long without OS auto-repeat means its
// release was lost (e.g. released inside an admin window); treat it as a new press.
const LOST_RELEASE_MS = 1500;
const MOUSE_BUTTON = /^m[1-5]$/;

function createHub({ readMotion, now = () => performance.now(), timers = { setTimeout, clearTimeout } }) {
  const clients = new Set();
  const down = new Map(); // name -> last time seen down (current state, not history)
  // What a client may get: { names: Set of physical names, motion }. Clients without
  // their own (an OBS source pinned to a profile) use the shared one; null = nothing.
  let shared = null;

  let unread = false; // a motion wake nobody wanted: the raw input module waits for a read
  function rearm() {
    if (unread) readMotion();
    unread = false;
  }

  const viewOf = (c) => c.view || shared;
  const allowed = (c, name) => {
    const v = viewOf(c);
    return v !== null && v.names.has(name);
  };
  const wantsMotion = (c) => {
    const v = viewOf(c);
    return v === null || v.motion;
  };

  function pullMotion() {
    const d = readMotion();
    if (!d.dx && !d.dy) return;
    for (const c of clients) {
      if (!wantsMotion(c)) continue;
      c.mx += d.dx;
      c.my += d.dy;
      schedule(c, false);
    }
  }

  function schedule(c, allowImmediate) {
    if (c.timer || c.closed) return;
    const wait = c.last + c.interval - now();
    if (wait <= 0 && allowImmediate) {
      flush(c);
    } else {
      c.timer = timers.setTimeout(() => flush(c), Math.max(0, wait));
    }
  }

  function flush(c) {
    if (c.timer) timers.clearTimeout(c.timer);
    c.timer = null;
    if (c.closed) return;
    if (c.wantMotion) {
      c.wantMotion = false;
      pullMotion();
    }
    if (c.ev.length === 0 && c.mx === 0 && c.my === 0) return;
    const msg = { t: 'in' };
    if (c.ev.length) msg.e = c.ev;
    if (c.mx || c.my) msg.m = [Math.round(c.mx * 100) / 100, Math.round(c.my * 100) / 100];
    c.ev = [];
    c.mx = 0;
    c.my = 0;
    c.last = now();
    c.send(msg);
  }

  function push(op, name) {
    const ev = op + name;
    for (const c of clients) {
      if (!allowed(c, name)) continue;
      c.ev.push(ev);
      if (c.ev.length >= MAX_BATCH) flush(c); // never drop a click: send early instead
      else schedule(c, true);
    }
  }

  return {
    key(name, isDown) {
      const t = now();
      if (isDown) {
        if (down.has(name)) {
          // Mouse buttons never auto-repeat, and keys repeat well within LOST_RELEASE_MS.
          const lost = MOUSE_BUTTON.test(name) || t - down.get(name) > LOST_RELEASE_MS;
          down.set(name, t);
          if (!lost) return; // OS auto-repeat
          push('-', name); // the release we never saw
        }
        down.set(name, t);
      } else if (!down.delete(name)) {
        return;
      }
      push(isDown ? '+' : '-', name);
    },
    wheel(dir) {
      push('*', 'wheel' + dir);
    },
    motion() {
      unread = true;
      for (const c of clients) {
        if (!wantsMotion(c)) continue;
        unread = false;
        c.wantMotion = true;
        schedule(c, true);
      }
    },
    setFilter(names, motion = true) {
      shared = { names: new Set(names), motion };
      rearm();
    },
    addClient(send, hz = DEFAULT_HZ) {
      // Drop motion nobody read: the raw input module only wakes us again after a read.
      readMotion();
      const c = { send, interval: 1000 / hz, last: -Infinity, ev: [], mx: 0, my: 0, timer: null, wantMotion: false, closed: false, view: null };
      clients.add(c);
      return {
        // null = the shared view
        setView(v) {
          c.view = v && { names: new Set(v.names), motion: v.motion };
          rearm();
        },
        // Keys held right now that this client's layout shows.
        held: () => [...down.keys()].filter((n) => allowed(c, n)),
        setRate(rate) {
          const r = Number(rate);
          if (r >= 20 && r <= 1000) c.interval = 1000 / r;
        },
        close() {
          c.closed = true;
          if (c.timer) timers.clearTimeout(c.timer);
          c.timer = null;
          c.ev = [];
          clients.delete(c);
        }
      };
    }
  };
}

module.exports = { createHub };
