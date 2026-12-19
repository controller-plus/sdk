import http from 'node:http';
import https from 'node:https';
import { readFile, mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline';
import { ControllerHost, serveControllerAssets } from '../../adapters/node-host.mjs';
import { NEUTRAL } from '../../src/controls.mjs';

const here = new URL('./', import.meta.url);
const types = { '.mjs': 'text/javascript', '.js': 'text/javascript', '.html': 'text/html; charset=utf-8',
  '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png' };

export async function scratch(name) {
  const root = process.env.EXAMPLES_TMP || path.join(tmpdir(), 'controller-plus-examples');
  await mkdir(root, { recursive: true });
  return mkdtemp(path.join(root, name + '-'));
}

/** Shared plumbing only. Public routes never contain the host credential. */
export async function createLocal({ id, title, hint, folder, port,
  origin = process.env.PUBLIC_ORIGIN, tlsCert = process.env.TLS_CERT, tlsKey = process.env.TLS_KEY,
  assets = {}, meta = {} } = {}) {
  // Callers pass a fixed default; PORT is useful when copying more than one starter.
  port = Number(process.env.PORT || port);
  if (!Number.isInteger(port) || port < 49700 || port > 49799) throw new Error('Use a port from 49700 to 49799.');
  if (!!tlsCert !== !!tlsKey) throw new Error('Set both TLS_CERT and TLS_KEY.');
  const secure = !!tlsCert;
  const address = new URL(origin || `${secure ? 'https' : 'http'}://127.0.0.1:${port}`);
  if (address.protocol !== (secure ? 'https:' : 'http:') || Number(address.port) !== port ||
      address.pathname !== '/' || address.search || address.hash || address.username || address.password) {
    throw new Error('PUBLIC_ORIGIN must match the server protocol and port, with no path or credentials.');
  }
  const routes = new Map(Object.entries(assets));
  for (const name of ['index.html', 'style.css', 'display.mjs']) routes.set('/' + name, new URL(name, here));
  routes.set('/', new URL('index.html', here));
  routes.set('/game.mjs', new URL('client.mjs', folder));
  const inputs = new Map(), online = new Set(), events = [], receipts = [], cleanup = [];
  let revision = 0, closing, host;
  function record(type, value) {
    events.push({ type, ...value });
    if (events.length > 200) events.shift();
  }
  const handler = async (req, res) => {
    try {
      if (await serveControllerAssets(req, res)) return;
      if (!['GET', 'HEAD'].includes(req.method)) { res.writeHead(405); return res.end(); }
      const url = new URL(req.url, address);
      let data, type;
      if (url.pathname === '/meta.json') {
        data = JSON.stringify({ title, hint, ...meta }); type = 'application/json';
      } else if (url.pathname === '/state.json') {
        data = JSON.stringify({ ...host.state(), joinURL: host.credentials().joinURL, revision }); type = 'application/json';
      } else if (url.pathname === '/qr.svg' || url.pathname === '/qr.png') {
        data = url.pathname.endsWith('.png') ? await host.qrPNG() : await host.qrSVG();
        type = url.pathname.endsWith('.png') ? 'image/png' : 'image/svg+xml';
      } else if (routes.has(url.pathname)) {
        const file = routes.get(url.pathname);
        data = await readFile(file);
        type = types[path.extname(file instanceof URL ? file.pathname : file)] || 'application/octet-stream';
      } else { res.writeHead(404); return res.end('Not found.'); }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' });
      res.end(req.method === 'HEAD' ? undefined : data);
    } catch (error) {
      if (!res.headersSent) res.writeHead(500);
      res.end('Could not load the game. Try again.');
      console.error(error.message);
    }
  };
  const server = secure ? https.createServer({ cert: await readFile(tlsCert), key: await readFile(tlsKey) }, handler)
    : http.createServer(handler);
  host = new ControllerHost({ server, origin: address.origin, game: { id, name: title, controls: {} }, maxPlayers: 2 });
  host.on('join', ({ playerId, resumed, name }) => {
    online.add(playerId); inputs.set(playerId, NEUTRAL()); record('join', { playerId, resumed, name });
  });
  host.on('input', ({ playerId, input }) => inputs.set(playerId, input));
  host.on('leave', ({ playerId }) => {
    online.delete(playerId); inputs.set(playerId, NEUTRAL()); record('leave', { playerId });
  });
  host.on('removed', ({ playerId, reason }) => {
    online.delete(playerId); inputs.delete(playerId); record('removed', { playerId, reason });
  });
  host.on('invitation', () => { revision++; record('invitation', { revision }); });
  host.on('feedback-result', result => {
    receipts.push(result); if (receipts.length > 200) receipts.shift(); record('feedback-result', result);
  });
  const app = { host, server, inputs, online, events, receipts, origin: address.origin,
    get joinURL() { return host.credentials().joinURL; },
    get revision() { return revision; },
    defer(fn) { cleanup.push(fn); },
    close() {
      return closing ||= (async () => {
        try { for (const fn of cleanup.reverse()) await fn(); }
        finally {
          for (const id of online) host.stopFeedback(id);
          await host.close(); server.closeAllConnections();
          if (server.listening) await new Promise(resolve => server.close(resolve));
        }
      })();
    },
  };
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '0.0.0.0', () => { server.off('error', reject); resolve(); });
    });
    return app;
  } catch (error) { await app.close(); throw error; }
}

export function simulation(app, step, publish) {
  let last = performance.now(), frame = 0;
  const timer = setInterval(() => {
    const now = performance.now(), dt = Math.min(.1, (now - last) / 1000); last = now;
    step(dt);
    if (++frame % 2 === 0) publish();
  }, 50);
  app.defer(() => clearInterval(timer));
}

let feedbackSequence = 0;
export function effect(app, playerId, cue = 'game.hit') {
  const id = `effect-${++feedbackSequence}`;
  app.host.playFeedback(playerId, cue, { id: `${id}-cue` });
  app.host.rumble(playerId, { id: `${id}-rumble`, low: .45, high: .2, durationMs: 100 });
  return id;
}

export function isMain(url) {
  return !!process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === url;
}

export async function run(start) {
  const app = await start();
  console.log(`Game and QR: ${app.origin}/`);
  console.log('For real phones, set PUBLIC_ORIGIN to this computer’s reachable Wi-Fi address and port.');
  console.log('Type remove p1 to free a seat. Ctrl+C stops the host and game.');
  const terminal = createInterface({ input: process.stdin });
  terminal.on('line', line => { const match = /^remove (p\d+)$/.exec(line.trim()); if (match) app.host.remove(match[1]); });
  const stop = async () => { terminal.close(); await app.close(); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  app.defer(() => { process.off('SIGINT', stop); process.off('SIGTERM', stop); terminal.close(); });
  app.host.on('join', ({ playerId, resumed }) => console.log(`${playerId} ${resumed ? 'resumed' : 'joined'}`));
  app.host.on('leave', ({ playerId }) => console.log(`${playerId} left; seat kept`));
  app.host.on('removed', ({ playerId, reason }) => console.log(`${playerId} ${reason}`));
  return app;
}
