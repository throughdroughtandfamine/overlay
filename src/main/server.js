// Overlay page (HTTP) and input/config (WebSocket) on one port. Adapted from
// KeyCast src/server.js (GPL-3.0-or-later, https://github.com/yzRobo/KeyCast), changed for GlassKeys in
// 2026-11: loopback unless LAN is on, origin/host checks, per-frame pacing.

const http = require('http');
const fs = require('fs');
const path = require('path');
const net = require('net');
const { WebSocketServer } = require('ws');
const { NAME: IMAGE_NAME } = require('./images');

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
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

// getConfigMessage(profile) and getView(profile): for a source opened with ?profile=<name>, else undefined.
// onSources: a source came or went.
function createServer({ srcDir, imagesDir, hub, getConfigMessage, getView = () => null, onSources = () => {} }) {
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
    if (urlPath.includes('\0')) { // fs would throw
      res.writeHead(400, NO_STORE);
      return res.end();
    }
    if (urlPath === '/' || urlPath === '/index.html') urlPath = '/overlay/index.html';
    const img = urlPath.match(/^\/img\/([^/]+)$/); // the user's background images, by exact name only
    const resolved = img ? (imagesDir && IMAGE_NAME.test(img[1]) ? path.join(imagesDir, img[1]) : null) : path.normalize(path.join(srcDir, urlPath));
    const inside = img ? Boolean(resolved) : SERVED_DIRS.some((d) => resolved.startsWith(path.join(srcDir, d) + path.sep));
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

  // The state snapshot after a rebuild releases keys let go while hidden or filtered.
  function sendConfig(socket) {
    socket.client.setView(getView(socket.profile));
    sendJSON(socket, getConfigMessage(socket.profile));
    sendJSON(socket, { t: 'state', down: socket.client.held() });
  }

  function onConnection(socket, req) {
    let role = 'overlay';
    try {
      const q = new URL(req.url, 'http://x').searchParams;
      role = q.get('role') || 'overlay';
      socket.profile = q.get('profile') || undefined;
    } catch (err) { /* default */ }
    socket.role = role;
    socket.client = hub.addClient((msg) => sendJSON(socket, msg));
    sendConfig(socket);
    onSources();

    socket.on('message', (data) => {
      let msg;
      try {
        msg = JSON.parse(data);
      } catch (err) {
        return;
      }
      if (msg && (msg.t === 'hello' || msg.t === 'hz')) socket.client.setRate(msg.hz);
    });
    socket.on('close', () => {
      socket.client.close();
      onSources();
    });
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
      s.closeAllConnections(); // browsers keep idle ones open, which would hold up the close
    });
  }

  function broadcastConfig() {
    if (!wss) return;
    for (const c of wss.clients) if (c.client) sendConfig(c);
  }

  // Profiles shown by sources pinned to one.
  function pinned() {
    return wss ? [...wss.clients].filter((c) => c.readyState === c.OPEN && c.profile).map((c) => c.profile) : [];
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
    pinned,
    status: () => ({ listening: current !== null, port: current && current.port, lan: current && current.lan, error: lastError })
  };
}

module.exports = { createServer, hostAllowed, originAllowed };
