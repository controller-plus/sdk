#!/usr/bin/env node
// Starts a Controller+ host for a GameMaker game and gives the game its credentials privately.
//
//   Desktop:  node tools/launch.mjs -- /path/to/PhoneDots.app/Contents/MacOS/PhoneDots
//   HTML5:    node tools/launch.mjs --html5 /path/to/exported/html5/folder
//
// Desktop: the game is a child process that gets CONTROLLER_PLUS_ENDPOINT, _ROOM, _HOST_TOKEN
// and _ORIGIN in its environment. Nothing secret is printed or put on a command line.
// HTML5: open http://127.0.0.1:<port>/play on this computer. It redirects to /game/<one-use code>/index.html.
// The launcher serves that page once, with the credentials written into it as window.cpgm_launch, which the
// extension reads and deletes. No credential is ever in an address, so none can reach browser history, a
// console message that quotes the page address, or a log. /play answers only this computer, at exactly
// the printed address, and refuses other hosts and cross-site requests with no credentials. Reloading the
// game page needs a fresh visit to /play.
//
// Phones join through the printed link or the QR code the game shows (served at /qr.png).
import http from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { ControllerHost, serveControllerAssets } from '../../../adapters/node-host.mjs';

const args = process.argv.slice(2);
const split = args.indexOf('--');
const options = split < 0 ? args : args.slice(0, split);
const command = split < 0 ? [] : args.slice(split + 1);
const htmlIndex = options.indexOf('--html5');
const html5Folder = htmlIndex >= 0 ? options[htmlIndex + 1] : null;
if ((!command.length && !html5Folder) || (command.length && html5Folder)) {
  console.error('Usage:\n  node tools/launch.mjs -- <game executable> [game arguments]\n  node tools/launch.mjs --html5 <exported HTML5 folder>');
  process.exit(2);
}
const port = Number(process.env.PORT || 49085);
if (!Number.isInteger(port) || port < 1024 || port > 65535) { console.error('PORT must be a whole number from 1024 to 65535.'); process.exit(2); }
// Phones on the same network need an address they can reach, for example PUBLIC_ORIGIN=http://192.168.1.20:49085
const origin = process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`;
const local = `http://127.0.0.1:${port}`;
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.mp3': 'audio/mpeg', '.wasm': 'application/wasm', '.ttf': 'font/ttf' };
const root = html5Folder ? await realpath(path.resolve(html5Folder)) : null;
// /play hands out the host credential, so it needs a loopback peer, the exact advertised authority,
// and (when the browser states it) a top-level navigation or this same loopback origin.
const loopback = req => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
const one = value => Array.isArray(value) ? value.join(',') : value;
function playAllowed(req) {
  if (!loopback(req) || req.headers.host !== `127.0.0.1:${port}`) return false;
  const site = one(req.headers['sec-fetch-site']), mode = one(req.headers['sec-fetch-mode']), from = one(req.headers.origin);
  if (site !== undefined && site !== 'none' && site !== 'same-origin') return false;
  if (site === 'none' && mode !== undefined && mode !== 'navigate') return false;
  if (from !== undefined && from !== local) return false;
  return true;
}

let host;
const codes = new Map(), pages = new Set();   // one-use page codes, and codes whose page was served
const server = http.createServer(async (req, res) => {
  try {
    if (await serveControllerAssets(req, res)) return;
    const url = new URL(req.url, local);
    const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer' };
    if (url.pathname === '/qr.png') { res.writeHead(200, { ...headers, 'Content-Type': 'image/png', 'Access-Control-Allow-Origin': '*' }); return res.end(await host.qrPNG()); }
    if (root && url.pathname === '/play') {
      if (req.method !== 'GET' || !playAllowed(req)) { res.writeHead(403, { ...headers, 'Content-Type': 'text/plain; charset=utf-8' }); return res.end('Open this address from a browser on this computer.\n'); }
      const code = randomBytes(16).toString('base64url');
      for (const [old, expires] of codes) if (expires < Date.now() || codes.size >= 8) codes.delete(old);
      codes.set(code, Date.now() + 30000);
      res.writeHead(302, { ...headers, Location: `${local}/game/${code}/index.html` }); return res.end();
    }
    const game = root && url.pathname.match(/^\/game\/([A-Za-z0-9_-]{22})\/(.*)$/);
    if (game) {
      const [, code, rest] = game;
      const name = decodeURIComponent(rest) || 'index.html';
      let injected = false;
      if (name === 'index.html') {
        // The one page that carries credentials: needs the same checks as /play and a fresh, unused code.
        if (req.method !== 'GET' || !playAllowed(req) || !(codes.get(code) > Date.now())) { res.writeHead(404, headers); return res.end(); }
        codes.delete(code); pages.add(code); injected = true;
      } else if (!pages.has(code)) { res.writeHead(404, headers); return res.end(); }
      const real = await realpath(path.join(root, name)).catch(() => null);
      if (!real || !real.startsWith(root + path.sep)) { res.writeHead(404, headers); return res.end(); }
      let body = await readFile(real);
      if (injected) {
        const c = host.credentials();
        const launch = JSON.stringify({ endpoint: `ws://127.0.0.1:${port}${new URL(c.endpoint).pathname}`, room: c.room, token: c.hostToken, origin: local })
          .replace(/</g, '\\u003c').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
        const tag = `<script>window.cpgm_launch=${launch};</script>`;
        const html = body.toString('utf8');
        body = Buffer.from(/<head[^>]*>/i.test(html) ? html.replace(/<head[^>]*>/i, m => m + tag) : tag + html);
      }
      res.writeHead(200, { ...headers, 'Content-Type': types[path.extname(real)] || 'application/octet-stream' });
      return res.end(body);
    }
    res.writeHead(404, headers); res.end();
  } catch { if (!res.headersSent) res.writeHead(500); res.end(); }
});
host = new ControllerHost({ server, origin, maxPlayers: 4, game: { id: 'phone-dots', name: 'Phone Dots', controls: { primary: 'Score' } } });
host.setDefaultView({ kind: 'gamepad', completeControls: true });
host.on('error', error => console.error(error.message));

let child, closing;
function close(code = 0) {
  return closing ||= (async () => {
    if (child && child.exitCode === null) { child.kill('SIGTERM'); await new Promise(resolve => { const t = setTimeout(() => { child.kill('SIGKILL'); resolve(); }, 3000); child.once('exit', () => { clearTimeout(t); resolve(); }); }); }
    await host.close(); server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
    process.exit(code);
  })();
}
process.once('SIGINT', () => close(130));
process.once('SIGTERM', () => close(143));
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, process.env.BIND_ADDRESS || '127.0.0.1', resolve); })
  .catch(error => { console.error(error.message); process.exit(1); });
console.log('Players join with: ' + host.credentials().joinURL);
if (root) console.log(`Open ${local}/play in a browser on this computer.`);
else {
  const c = host.credentials();
  const env = { ...process.env, CONTROLLER_PLUS_ENDPOINT: `ws://127.0.0.1:${port}${new URL(c.endpoint).pathname}`, CONTROLLER_PLUS_ROOM: c.room, CONTROLLER_PLUS_HOST_TOKEN: c.hostToken, CONTROLLER_PLUS_ORIGIN: local };
  child = spawn(command[0], command.slice(1), { stdio: 'inherit', env });
  child.once('error', error => { console.error('Could not start the game: ' + error.code); close(1); });
  child.once('exit', code => close(code ?? 1));
}
