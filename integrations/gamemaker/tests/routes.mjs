// The two ways the tests reach the extension: the native library through a separate
// driver process (what a Desktop GameMaker runner does), and the HTML5 JavaScript file
// loaded the way the HTML5 runner loads it (a classic script in one global scope).
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WebSocket as NodeWebSocket } from 'ws';

const here = path.dirname(fileURLToPath(import.meta.url));
export const functionsPath = path.join(here, '../extension/functions.json');
export const jsPath = path.join(here, '../PhoneDots/extensions/ControllerPlus/controller_plus_gm.js');
export const functions = JSON.parse(await readFile(functionsPath, 'utf8')).functions;

export async function nativeRoute(library, env = {}) {
  const child = spawn('python3', ['-I', path.join(here, 'driver.py'), library, functionsPath], { stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } });
  let errors = '', counter = 0, closed = false;
  const waiting = new Map();
  child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-4000); });
  const lines = createInterface({ input: child.stdout });
  lines.on('line', line => { const message = JSON.parse(line); waiting.get(message.id)?.(message.result); waiting.delete(message.id); });
  child.once('exit', () => { closed = true; for (const resolve of waiting.values()) resolve(undefined); waiting.clear(); });
  return {
    name: 'native',
    call(fn, ...args) {
      if (closed) throw new Error('driver exited: ' + errors);
      const id = ++counter;
      return new Promise(resolve => { waiting.set(id, resolve); child.stdin.write(JSON.stringify({ id, fn, args }) + '\n'); });
    },
    async stop() { lines.close(); child.stdin.end(); child.kill('SIGTERM'); await new Promise(resolve => closed ? resolve() : child.once('exit', resolve)); },
    get errors() { return errors; },
  };
}

export async function jsRoute({ hash = '', launch = null, WebSocketImpl = globalThis.WebSocket || NodeWebSocket } = {}) {
  const source = await readFile(jsPath, 'utf8');
  const sockets = new Set();
  // Track sockets so a test can prove they are all closed.
  const Tracked = class extends WebSocketImpl { constructor(...a) { super(...a); sockets.add(this); this.addEventListener('close', () => sockets.delete(this)); } };
  const history = { replaced: 0, replaceState() { this.replaced++; location.hash = ''; } };
  const location = { hash, pathname: '/index.html', search: '' };
  const window = { cpgm_launch: launch || undefined };
  const context = vm.createContext({ window, WebSocket: Tracked, performance, URL, URLSearchParams, location, history, console, JSON, Math, Date, Map, Set, Array, Object, Number, String });
  vm.runInContext(source, context, { filename: 'controller_plus_gm.js' });
  return {
    name: 'html5', history, sockets,
    async call(fn, ...args) {
      if (typeof context[fn] !== 'function') throw new Error('Missing HTML5 function ' + fn);
      return context[fn](...args);
    },
    async stop() { for (const socket of sockets) socket.close(); },
    context,
  };
}
