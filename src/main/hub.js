// hub.js - coalesces input into at most one message per client frame.
//
// Each connected overlay reports its display refresh rate; its batch is sent
// at most once per frame of that rate. The first event after a quiet period is
// sent immediately (no added latency). Mouse motion is read from input.js only
// when a client is about to send, so a 1000 Hz mouse costs one read per frame.
//
// PRIVACY: a batch lives for at most one frame and is cleared when sent. Only
// keys listed in the active layout are forwarded (setFilter), so typing that
// the overlay does not display never leaves the main process. `down` holds the
// keys currently held (current state, needed to drop OS auto-repeat), never a
// history.

const MAX_BATCH = 256;
const DEFAULT_HZ = 60;
// A key "pressed" again after this long without OS auto-repeat means its
// release was lost (e.g. released inside an admin window); treat it as a new press.
const LOST_RELEASE_MS = 1500;
const MOUSE_BUTTON = /^m[1-5]$/;

function createHub({ readMotion, now = () => performance.now(), timers = { setTimeout, clearTimeout } }) {
  const clients = new Set();
  const down = new Map(); // name -> last time seen down (current state, not history)
  let filter = null; // Set of physical names, or null = forward nothing until set

  const allowed = (name) => filter !== null && filter.has(name);

  function pullMotion() {
    const d = readMotion();
    if (!d.dx && !d.dy) return;
    for (const c of clients) {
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

  function push(ev) {
    for (const c of clients) {
      if (c.ev.length < MAX_BATCH) c.ev.push(ev);
      schedule(c, true);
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
          if (allowed(name)) push('-' + name); // the release we never saw
        }
        down.set(name, t);
      } else if (!down.delete(name)) {
        return;
      }
      if (allowed(name)) push((isDown ? '+' : '-') + name);
    },
    wheel(dir) {
      const name = 'wheel' + dir;
      if (allowed(name)) push('*' + name);
    },
    motion() {
      for (const c of clients) {
        c.wantMotion = true;
        schedule(c, true);
      }
    },
    setFilter(names) {
      filter = new Set(names);
    },
    // Keys held right now that the layout shows (sent to a client on connect).
    heldKeys() {
      return [...down.keys()].filter(allowed);
    },
    addClient(send, hz = DEFAULT_HZ) {
      // Drop motion nobody read: the raw input module only wakes us again after a read.
      readMotion();
      const c = { send, interval: 1000 / hz, last: -Infinity, ev: [], mx: 0, my: 0, timer: null, wantMotion: false, closed: false };
      clients.add(c);
      return {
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
    },
    clientCount: () => clients.size
  };
}

module.exports = { createHub };
