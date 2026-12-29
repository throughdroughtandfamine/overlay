const test = require('node:test');
const assert = require('node:assert');
const { createHub } = require('../src/main/hub');

function fakeClock() {
  let t = 0;
  let queue = [];
  let id = 0;
  return {
    now: () => t,
    timers: {
      setTimeout(fn, ms) {
        const h = { id: ++id, at: t + ms, fn };
        queue.push(h);
        return h;
      },
      clearTimeout(h) {
        queue = queue.filter((q) => q !== h);
      }
    },
    advance(ms) {
      const end = t + ms;
      for (;;) {
        queue.sort((a, b) => a.at - b.at || a.id - b.id);
        const next = queue[0];
        if (!next || next.at > end) break;
        queue.shift();
        t = next.at;
        next.fn();
      }
      t = end;
    }
  };
}

function setup(motionSource = () => ({ dx: 0, dy: 0 })) {
  const clock = fakeClock();
  const hub = createHub({ readMotion: motionSource, now: clock.now, timers: clock.timers });
  hub.setFilter(['w', 'a', 'lctrl', 'm1', 'wheelup']);
  return { clock, hub };
}

test('first event after quiet period is sent immediately', () => {
  const { hub } = setup();
  const out = [];
  hub.addClient((m) => out.push(m), 144);
  hub.key('w', true);
  assert.deepStrictEqual(out, [{ t: 'in', e: ['+w'] }]);
});

test('events inside one frame coalesce into one message, taps preserved in order', () => {
  const { hub, clock } = setup();
  const out = [];
  hub.addClient((m) => out.push(m), 60);
  hub.key('w', true); // sent now
  hub.key('a', true);
  hub.key('a', false);
  hub.key('w', false);
  assert.strictEqual(out.length, 1);
  clock.advance(17);
  assert.deepStrictEqual(out[1], { t: 'in', e: ['+a', '-a', '-w'] });
  clock.advance(100);
  assert.strictEqual(out.length, 2, 'nothing sent while idle');
});

test('OS auto-repeat is dropped', () => {
  const { hub, clock } = setup();
  const out = [];
  hub.addClient((m) => out.push(m), 60);
  hub.key('w', true);
  for (let i = 0; i < 20; i++) hub.key('w', true);
  clock.advance(50);
  assert.strictEqual(out.length, 1);
});

test('keys the layout does not show are never forwarded', () => {
  const { hub, clock } = setup();
  const out = [];
  const c = hub.addClient((m) => out.push(m), 60);
  for (const k of ['p', 'a', 's', 's', 'enter']) {
    hub.key(k, true);
    hub.key(k, false);
  }
  clock.advance(50);
  const sent = out.flatMap((m) => m.e || []);
  assert.deepStrictEqual(sent, ['+a', '-a']);
  assert.deepStrictEqual(c.held(), []);
});

test('1000 Hz mouse is read once per frame and total motion is preserved', () => {
  let ax = 0;
  let reads = 0;
  const { hub, clock } = setup(() => {
    reads++;
    const d = { dx: ax, dy: 0 };
    ax = 0;
    return d;
  });
  const out = [];
  hub.addClient((m) => out.push(m), 60);
  for (let ms = 0; ms < 1000; ms++) {
    ax += 2;
    hub.motion();
    clock.advance(1);
  }
  clock.advance(50);
  const total = out.reduce((s, m) => s + (m.m ? m.m[0] : 0), 0);
  assert.strictEqual(total, 2000);
  assert.ok(out.length <= 62, `messages: ${out.length}`);
  assert.ok(reads <= 62, `reads: ${reads}`);
});

test('each client is paced at its own refresh rate', () => {
  let pending = 0;
  const { hub, clock } = setup(() => {
    const d = { dx: pending, dy: 0 };
    pending = 0;
    return d;
  });
  const slow = [];
  const fast = [];
  hub.addClient((m) => slow.push(m), 60);
  hub.addClient((m) => fast.push(m), 240);
  for (let ms = 0; ms < 1000; ms++) {
    pending += 1;
    hub.motion();
    clock.advance(1);
  }
  clock.advance(50);
  assert.ok(slow.length >= 55 && slow.length <= 62, `slow ${slow.length}`);
  assert.ok(fast.length >= 200 && fast.length <= 250, `fast ${fast.length}`);
  const sum = (a) => a.reduce((s, m) => s + (m.m ? m.m[0] : 0), 0);
  assert.strictEqual(sum(slow), 1000);
  assert.strictEqual(sum(fast), 1000);
});

test('closing a client stops its timer and drops its batch', () => {
  const { hub, clock } = setup();
  const out = [];
  const c = hub.addClient((m) => out.push(m), 60);
  hub.key('w', true);
  hub.key('w', false);
  c.close();
  clock.advance(100);
  assert.strictEqual(out.length, 1);
});

test('a lost mouse-button release never swallows the next click', () => {
  const { hub, clock } = setup();
  const out = [];
  hub.addClient((m) => out.push(m), 1000);
  hub.key('m1', true); // its release is lost (e.g. released over an admin window)
  hub.key('m1', true);
  hub.key('m1', false);
  clock.advance(10);
  assert.deepStrictEqual(out.flatMap((m) => m.e), ['+m1', '-m1', '+m1', '-m1']);
});

test('a key whose release was lost is pressed again after the repeat window; auto-repeat stays dropped', () => {
  const { hub, clock } = setup();
  const out = [];
  hub.addClient((m) => out.push(m), 1000);
  hub.key('w', true);
  clock.advance(500);
  hub.key('w', true); // OS auto-repeat
  clock.advance(5000);
  hub.key('w', true); // release was lost long ago: a new press
  clock.advance(10);
  assert.deepStrictEqual(out.flatMap((m) => m.e), ['+w', '-w', '+w']);
});

test('connecting a client re-reads motion so the raw input module wakes us again', () => {
  let reads = 0;
  const { hub } = setup(() => {
    reads++;
    return { dx: 0, dy: 0 };
  });
  hub.motion(); // motion with nobody connected: nothing reads it
  assert.strictEqual(reads, 0);
  hub.addClient(() => {});
  assert.strictEqual(reads, 1);
});

test('each client gets only the keys and movement of its own view', () => {
  let reads = 0;
  const { hub, clock } = setup(() => (reads++, { dx: 1, dy: 0 }));
  const main = [];
  const pinned = [];
  hub.addClient((m) => main.push(m), 60);
  const p = hub.addClient((m) => pinned.push(m), 60);
  p.setView({ names: ['p'], motion: false });
  for (const k of ['w', 'p', 'z']) hub.key(k, true);
  hub.motion();
  clock.advance(50);
  assert.deepStrictEqual(main.flatMap((m) => m.e || []), ['+w']);
  assert.ok(main.some((m) => m.m));
  assert.deepStrictEqual(pinned, [{ t: 'in', e: ['+p'] }]);
  assert.deepStrictEqual(p.held(), ['p']);
  // movement nobody wants is read once somebody does, or the raw input module never wakes us again
  hub.setFilter(['w'], false);
  hub.motion();
  const before = reads;
  p.setView(null);
  hub.setFilter(['w'], true);
  assert.ok(reads > before);
});

test('an auto clicker loses nothing, even when nothing is sent for a while', () => {
  const { clock, hub } = setup();
  const got = [];
  hub.addClient((m) => got.push(...(m.e || [])), 60);
  for (let i = 0; i < 5000; i++) {
    hub.key('m1', true);
    hub.key('m1', false);
  }
  clock.advance(100);
  assert.strictEqual(got.length, 10000);
  assert.ok(got.every((e, i) => e === (i % 2 ? '-m1' : '+m1')), 'in order');
});
