// server.js - HTTP (overlay page) + WebSocket (input/config) on one port.
//
// Adapted from KeyCast src/server.js (GPL-3.0-or-later,
// https://github.com/yzRobo/KeyCast). Changes for GlassKeys, 2026-11: binds to
// 127.0.0.1 unless LAN access is switched on, rejects WebSocket connections
// from other web pages and DNS-rebinding hosts, and feeds clients through the
// per-frame hub instead of broadcasting each event.
//
// PRIVACY: input messages are serialized and written to open sockets, then
// released. Nothing is buffered for replay or logged.

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { WebSocketServer } = require('ws');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};
// OBS caches aggressively; a local overlay gains nothing from caching.
const NO_STORE = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
const SERVED_DIRS = ['overlay', 'shared'];
const INTERNAL_ROLES = new Set(['preview', 'window']);

// A browser always sends Origin on a WebSocket handshake and cannot fake it,
// and a DNS-rebinding page has a non-IP Host. Accept only same-origin pages on
// loopback (or a LAN IP literal when LAN access is on).
function hostAllowed(hostHeader, lan) {
  if (!hostHeader) return false;
  let hostname;
  try {
    hostname = new URL('http://' + hostHeader).hostname.replace(/^\[|\]$/g, '');
  } catch (err) {
    return false;
  }
  if (hostname === 'localhost' || hostname === '127.0.0.1' || hostname === '::1') return true;
  return lan && net.isIP(hostname) !== 0;
}

function originAllowed(origin, hostHeader) {
  if (!origin) return true; // not a browser page (nothing a web page can do)
  return origin === 'http://' + hostHeader;
}

function createServer({ srcDir, hub, getConfigMessage }) {
  let httpServer = null;
  let wss = null;
  let current = null; // { port, lan }
  let lastError = null;

  function serveStatic(req, res) {
    if (!hostAllowed(req.headers.host, current && current.lan)) {
      res.writeHead(403, NO_STORE);
      return res.end();
    }
    let urlPath;
    try {
      urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch (err) {
      res.writeHead(400, NO_STORE);
      return res.end();
    }
    if (urlPath === '/' || urlPath === '/index.html') urlPath = '/overlay/index.html';
    const resolved = path.normalize(path.join(srcDir, urlPath));
    const inside = SERVED_DIRS.some((d) => resolved.startsWith(path.join(srcDir, d) + path.sep));
    if (!inside) {
      res.writeHead(404, NO_STORE);
      return res.end('Not found');
    }
    fs.readFile(resolved, (err, data) => {
      if (err) {
        res.writeHead(404, NO_STORE);
        return res.end('Not found');
      }
      const type = TYPES[path.extname(resolved).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, Object.assign({ 'Content-Type': type }, NO_STORE));
      res.end(data);
    });
  }

  function sendJSON(socket, obj) {
    if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(obj));
  }

  function onConnection(socket, req) {
    let role = 'overlay';
    try {
      role = new URL(req.url, 'http://x').searchParams.get('role') || 'overlay';
    } catch (err) { /* default */ }
    socket.role = role;
    socket.client = hub.addClient((msg) => sendJSON(socket, msg));
    sendJSON(socket, getConfigMessage());
    sendJSON(socket, { t: 'state', down: hub.heldKeys() });

    socket.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch (err) {
        return;
      }
      if (msg && (msg.t === 'hello' || msg.t === 'hz')) socket.client.setRate(msg.hz);
    });
    socket.on('close', () => socket.client.close());
    socket.on('error', () => socket.client.close());
  }

  function start({ port, lan }) {
    return new Promise((resolve, reject) => {
      const server = http.createServer(serveStatic);
      const ws = new WebSocketServer({
        server,
        maxPayload: 4096,
        verifyClient: ({ origin, req }) =>
          hostAllowed(req.headers.host, lan) && originAllowed(origin, req.headers.host)
      });
      ws.on('error', () => {}); // re-emitted HTTP errors; handled below
      ws.on('connection', onConnection);
      let settled = false;
      server.on('error', (err) => {
        if (settled) return;
        settled = true;
        lastError = err.code === 'EADDRINUSE'
          ? `Port ${port} is already in use. Pick another port in Settings.`
          : `Server could not start on port ${port}: ${err.message}`;
        ws.close();
        reject(err);
      });
      server.listen(port, lan ? '0.0.0.0' : '127.0.0.1', () => {
        settled = true;
        httpServer = server;
        wss = ws;
        current = { port: server.address().port, lan: Boolean(lan) };
        lastError = null;
        resolve();
      });
    });
  }

  function close() {
    return new Promise((resolve) => {
      current = null;
      if (wss) {
        for (const c of wss.clients) c.terminate();
        wss.close();
        wss = null;
      }
      if (!httpServer) return resolve();
      const s = httpServer;
      httpServer = null;
      s.close(() => resolve());
    });
  }

  function broadcastConfig() {
    if (!wss) return;
    const text = JSON.stringify(getConfigMessage());
    for (const c of wss.clients) if (c.readyState === c.OPEN) c.send(text);
  }

  function obsSourceCount() {
    if (!wss) return 0;
    let n = 0;
    for (const c of wss.clients) if (c.readyState === c.OPEN && !INTERNAL_ROLES.has(c.role)) n++;
    return n;
  }

  return {
    start,
    close,
    async restart(opts) {
      await close();
      await start(opts);
    },
    broadcastConfig,
    obsSourceCount,
    status: () => ({ listening: current !== null, port: current && current.port, lan: current && current.lan, error: lastError })
  };
}

module.exports = { createServer, hostAllowed, originAllowed };
