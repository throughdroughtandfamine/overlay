// A tiny request/response + event channel between the background process (core,
// tray) and the Electron UI process (windows). Carries settings and status only:
// keystrokes never travel here, they go over the overlay WebSocket.
const net = require('net');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// One end of a channel. send(obj) writes to the other end; feed incoming objects to receive().
function createPeer(send) {
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  const missed = new Map(); // last event of each kind sent before anyone listened
  let methods = {};
  let closed = false;
  const peer = {
    request(m, ...a) {
      if (closed) return Promise.reject(new Error('GlassKeys background is not connected'));
      const id = nextId++;
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        send({ id, m, a });
      });
    },
    emit(ev, d) {
      if (!closed) send({ ev, d });
    },
    on(ev, fn) {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
      if (missed.has(ev)) {
        const d = missed.get(ev);
        missed.delete(ev);
        setImmediate(() => fn(d));
      }
      return peer;
    },
    handle(table) {
      methods = table;
      return peer;
    },
    async receive(msg) {
      if (!msg || typeof msg !== 'object') return;
      if (msg.ev) {
        const fns = listeners.get(msg.ev);
        if (!fns || !fns.length) missed.set(msg.ev, msg.d);
        else for (const fn of fns) fn(msg.d);
      } else if (msg.m) {
        const fn = Object.prototype.hasOwnProperty.call(methods, msg.m) ? methods[msg.m] : null;
        try {
          if (!fn) throw new Error('unknown method ' + msg.m);
          const r = await fn(...(Array.isArray(msg.a) ? msg.a : []));
          if (!closed) send({ id: msg.id, r: r === undefined ? null : r });
        } catch (err) {
          if (!closed) send({ id: msg.id, e: String((err && err.message) || err) });
        }
      } else if (msg.id && pending.has(msg.id)) {
        const p = pending.get(msg.id);
        pending.delete(msg.id);
        if (msg.e !== undefined) p.reject(new Error(msg.e));
        else p.resolve(msg.r);
      }
    },
    close() {
      if (closed) return;
      closed = true;
      for (const p of pending.values()) p.reject(new Error('closed'));
      pending.clear();
      for (const fn of listeners.get('close') || []) fn();
    },
    get closed() {
      return closed;
    }
  };
  return peer;
}

// Two connected peers in one process (in-process mode, tests).
function localPair() {
  let a = null;
  let b = null;
  a = createPeer((o) => setImmediate(() => b.receive(JSON.parse(JSON.stringify(o)))));
  b = createPeer((o) => setImmediate(() => a.receive(JSON.parse(JSON.stringify(o)))));
  const closeA = a.close;
  const closeB = b.close;
  a.close = b.close = () => {
    closeA();
    closeB();
  };
  return [a, b];
}

// A peer over a socket: one JSON object per line.
function socketPeer(socket) {
  const peer = createPeer((o) => {
    if (!socket.destroyed) socket.write(JSON.stringify(o) + '\n');
  });
  let buf = '';
  socket.setEncoding('utf8');
  socket.on('data', (chunk) => {
    buf += chunk;
    if (buf.length > 8 * 1024 * 1024) return socket.destroy(); // never grow without bound
    let i;
    while ((i = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, i);
      buf = buf.slice(i + 1);
      let msg;
      try {
        msg = JSON.parse(line);
      } catch (err) {
        continue;
      }
      peer.receive(msg);
    }
  });
  socket.on('close', () => peer.close());
  socket.on('error', () => socket.destroy());
  const close = peer.close;
  peer.close = () => {
    close();
    socket.destroy();
  };
  return peer;
}

// The background process listens on a per-user pipe (Windows) or socket file. A random
// token, written to the user's config folder, keeps other accounts on the PC out.
function pipePath(dir) {
  const h = crypto.createHash('sha1').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 12);
  return process.platform === 'win32' ? `\\\\.\\pipe\\glasskeys-${h}` : path.join(dir, '.glasskeys.sock');
}
const tokenFile = (dir) => path.join(dir, '.glasskeys-token');

function listen(dir, onPeer) {
  const token = crypto.randomBytes(24).toString('hex');
  const where = pipePath(dir);
  return new Promise((resolve, reject) => {
    const server = net.createServer((socket) => {
      const peer = socketPeer(socket);
      let authed = false;
      const timer = setTimeout(() => !authed && peer.close(), 3000);
      peer.handle({
        hello(t, role) {
          if (t !== token) {
            setImmediate(() => peer.close());
            throw new Error('bad token');
          }
          authed = true;
          clearTimeout(timer);
          setImmediate(() => onPeer(peer, role));
          return true;
        }
      });
    });
    server.on('error', reject);
    server.listen(where, () => {
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(tokenFile(dir), token, { mode: 0o600 });
      resolve(server);
    });
  });
}

// Connects to a running background process. Resolves a peer (after the hello) or null.
function connect(dir, role, timeoutMs = 1500) {
  let token;
  try {
    token = fs.readFileSync(tokenFile(dir), 'utf8').trim();
  } catch (err) {
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const socket = net.connect(pipePath(dir));
    const fail = () => {
      socket.destroy();
      resolve(null);
    };
    const timer = setTimeout(fail, timeoutMs);
    socket.once('error', () => {
      clearTimeout(timer);
      resolve(null);
    });
    socket.once('connect', () => {
      const peer = socketPeer(socket);
      // Handlers set by the caller after resolve() still see every later message.
      peer.request('hello', token, role).then(() => {
        clearTimeout(timer);
        resolve(peer);
      }, () => {
        clearTimeout(timer);
        fail();
      });
    });
  });
}

module.exports = { createPeer, localPair, socketPeer, pipePath, listen, connect };
