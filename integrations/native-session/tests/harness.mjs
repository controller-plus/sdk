// Real Node ControllerHost + real SDK Session phones around the compiled C probe.
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { spawn, execFileSync } from 'node:child_process';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createInterface } from 'node:readline';
import { WebSocket } from 'ws';
import { ControllerHost } from '../../../adapters/node-host.mjs';
import { Session } from '../../../src/client.mjs';
import { parseJoinURL } from '../../../src/protocol.mjs';
import { waitFor } from '../../../testing/index.mjs';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const scratch = process.env.SESSION_TEST_TMP || path.resolve(here, '../../../../../tmp/bindings-1210-native');
export const probePath = process.env.SESSION_PROBE || path.join(scratch, 'session/session_probe');
export const PORTS = { host: 49020, proxy: 49021, tls: 49022, badTls: 49023, relay: 49024, sample: 49025 };
export { waitFor };
const live = new Set();
/** Called after every test, pass or fail: nothing of ours may outlive it. */
export async function cleanup() {
  for (const close of [...live].reverse()) { live.delete(close); try { await close(); } catch {} }
}

export async function startHost({ port = PORTS.host, tls, features } = {}) {
  const server = tls ? https.createServer({ cert: readFileSync(tls.cert), key: readFileSync(tls.key) }) : http.createServer();
  const host = new ControllerHost({ server, origin: `${tls ? 'https' : 'http'}://127.0.0.1:${port}`, maxPlayers: 4, ...(features ? { features } : {}) });
  const sockets = new Set();
  server.on('connection', socket => { sockets.add(socket); socket.on('close', () => sockets.delete(socket)); });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const closes = [];
  const seen = new Set();
  const timer = setInterval(() => { for (const ws of host.hosts) if (!seen.has(ws)) { seen.add(ws); ws.on('close', (code) => closes.push(code)); } }, 5);
  const handle = { host, server, closes, async close() {
    clearInterval(timer);
    await host.close();
    for (const socket of sockets) socket.destroy();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  } };
  live.add(() => handle.close());
  return handle;
}

export async function phone(host, name = 'Ada', resume, { ca } = {}) {
  // A test CA is trusted for this phone only (the chain is still verified).
  const WebSocketImpl = ca ? class extends WebSocket { constructor(url, protocols, options) { super(url, protocols, { ...options, ca: readFileSync(ca) }); } } : WebSocket;
  const session = new Session({ ...parseJoinURL(host.credentials().joinURL), name, resume, peer: false, reconnect: false, WebSocketImpl });
  live.add(() => session.close());
  session.feedbackFrames = [];
  session.on('feedback', frame => {
    session.feedbackFrames.push(frame);
    if (frame.id) session.event('feedback-result', { id: frame.id, status: 'unavailable' });
  });
  session.views = [];
  session.on('view', frame => session.views.push(frame.view));
  await session.connect();
  return session;
}

export function startProbe(first, { env = {} } = {}) {
  const child = spawn(probePath, [], { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, ...env } });
  const lines = [], errors = [];
  createInterface({ input: child.stdout }).on('line', line => lines.push(line));
  child.stderr.on('data', chunk => errors.push(String(chunk)));
  child.stdin.on('error', () => {});
  child.stdin.write(JSON.stringify(first) + '\n'); // credentials travel on the anonymous pipe only
  let exited = false;
  const done = new Promise(resolve => child.once('exit', (code, signal) => { exited = true; resolve({ code, signal }); }));
  const probe = {
    child, lines, errors, done,
    count: pattern => lines.filter(l => pattern.test(l)).length,
    find: pattern => lines.find(l => pattern.test(l)),
    send: text => child.stdin.write(text + '\n'),
    wait: (pattern, { count = 1, timeoutMs = 10000 } = {}) => waitFor(() => probe.count(pattern) >= count, { timeoutMs, message: `Probe never printed ${pattern} (x${count}). Output:\n${lines.slice(-25).join('\n')}\nstderr: ${errors.join('')}` }),
    async ask(command, pattern, timeoutMs = 5000) {
      const before = lines.length;
      probe.send(command);
      await waitFor(() => lines.slice(before).some(l => pattern.test(l)), { timeoutMs, message: `No answer to "${command}"\n${lines.slice(before).join('\n')}` });
      return lines.slice(before).find(l => pattern.test(l));
    },
    async stop() {
      if (!exited) { probe.send('quit'); child.stdin.end(); }
      const result = await Promise.race([done, new Promise(resolve => setTimeout(() => resolve(null), 5000))]);
      if (!result) { child.kill('SIGTERM'); await done; }
      return result;
    },
  };
  live.add(() => probe.stop());
  return probe;
}

/** A TCP forwarder so a test can cut and restore the game's host connection. */
export async function startProxy(listenPort, targetPort) {
  const sockets = new Set();
  let open = true;
  const server = net.createServer(client => {
    if (!open) return client.destroy();
    const upstream = net.connect(targetPort, '127.0.0.1');
    sockets.add(client); sockets.add(upstream);
    client.pipe(upstream); upstream.pipe(client);
    const end = () => { client.destroy(); upstream.destroy(); sockets.delete(client); sockets.delete(upstream); };
    client.on('error', end); upstream.on('error', end); client.on('close', end); upstream.on('close', end);
  });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(listenPort, '127.0.0.1', resolve); });
  const handle = {
    sever() { open = false; for (const s of sockets) s.destroy(); },
    restore() { open = true; },
    async close() { open = false; for (const s of sockets) s.destroy(); await new Promise(resolve => server.close(resolve)); },
  };
  live.add(() => handle.close());
  return handle;
}

/** Test CA plus two server certificates: one for 127.0.0.1/localhost, one for another name. */
export function makeCertificates(dir) {
  mkdirSync(dir, { recursive: true });
  const run = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  if (!existsSync(path.join(dir, 'ca.pem'))) {
    run('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'ca.key', '-out', 'ca.pem', '-days', '2', '-subj', '/CN=Controller Plus Test CA');
    for (const [name, san] of [['good', 'DNS:localhost,IP:127.0.0.1'], ['bad', 'DNS:other.invalid']]) {
      run('req', '-newkey', 'rsa:2048', '-nodes', '-keyout', `${name}.key`, '-out', `${name}.csr`, '-subj', `/CN=${name}`);
      require_ext(dir, name, san);
      run('x509', '-req', '-in', `${name}.csr`, '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial', '-out', `${name}.pem`, '-days', '2', '-extfile', `${name}.ext`);
    }
  }
  return { ca: path.join(dir, 'ca.pem'), good: { cert: path.join(dir, 'good.pem'), key: path.join(dir, 'good.key') }, bad: { cert: path.join(dir, 'bad.pem'), key: path.join(dir, 'bad.key') } };
}
import { writeFileSync } from 'node:fs';
function require_ext(dir, name, san) { writeFileSync(path.join(dir, `${name}.ext`), `subjectAltName=${san}\nkeyUsage=digitalSignature,keyEncipherment\nextendedKeyUsage=serverAuth\n`); }

export function creds(host, extra = {}) { return { ...host.credentials(), ...extra }; }
export const BUTTONS = (south = 0, east = 0) => [south, east, ...Array(14).fill(0)];
export const withButtons = (south, east = 0, axes = [0, 0, 0, 0]) => ({ axes, buttons: BUTTONS(south, east) });
