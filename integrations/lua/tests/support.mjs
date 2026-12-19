import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { Session } from '../../../src/client.mjs';
import { parseJoinURL } from '../../../src/protocol.mjs';
import { WebSocket } from 'ws';
import { startHost } from '../../../examples/love-dots/launch.mjs';

export const here = fileURLToPath(new URL('./', import.meta.url));
export { startHost };

export function library() {
  const file = process.env.CONTROLLER_PLUS_LIBRARY;
  if (!file) throw Error('Set CONTROLLER_PLUS_LIBRARY to the built native session library (see integrations/lua/README.md).');
  return file;
}

export async function scratch() {
  const root = process.env.CONTROLLER_PLUS_LUA_TMP || os.tmpdir();
  return mkdtemp(path.join(root, 'lua-test-'));
}

export async function until(check, message, timeoutMs = 10000) {
  const end = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > end) throw Error(`Timed out: ${message}`);
    await delay(25);
  }
}

/** Runs a Lua program with credentials on stdin and collects its JSON lines. */
export function runLua(args, credentialsLine, env = {}) {
  const child = spawn(process.env.LUA_BIN || process.env.LUAJIT || 'luajit', args, {
    env: { ...process.env, CONTROLLER_PLUS_LIBRARY: library(), ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const lines = [];
  let errors = '', exited = false, result;
  const done = new Promise(resolve => {
    child.once('error', error => { exited = true; result = { error }; resolve(result); });
    child.once('close', (code, signal) => { exited = true; result = { code, signal }; resolve(result); });
  });
  createInterface({ input: child.stdout }).on('line', text => {
    try { lines.push(JSON.parse(text)); } catch { lines.push({ raw: text }); }
  });
  child.stderr.on('data', chunk => { errors = (errors + chunk).slice(-8000); });
  child.stdin.on('error', () => {});
  child.stdin.end(credentialsLine + '\n');
  return { child, lines, done, get errors() { return errors; }, get exited() { return exited; },
    find: (predicate, from = 0) => lines.findIndex((x, i) => i >= from && predicate(x)),
    async stop() {
      if (!exited) {
        child.kill('SIGTERM');
        await Promise.race([done, delay(3000)]);
        if (!exited) { child.kill('SIGKILL'); await done; }
      }
      return done;
    } };
}

/** A real SDK Session standing in for a phone. It acknowledges feedback as "unavailable". */
export async function phone(joinURL, name, resume) {
  const session = new Session({ ...parseJoinURL(joinURL), name, resume, peer: false, reconnect: false, WebSocketImpl: WebSocket });
  session.feedbackFrames = [];
  session.on('feedback', frame => {
    session.feedbackFrames.push(frame);
    if (frame.id) session.event('feedback-result', { id: frame.id, status: 'unavailable' });
  });
  await session.connect();
  return session;
}

export const pad = (south = 0, axes = [0, 0, 0, 0]) => ({ axes, buttons: [south, ...Array(15).fill(0)] });

export async function portClosed(port) {
  return new Promise(resolve => {
    const socket = net.connect({ host: '127.0.0.1', port });
    socket.once('connect', () => { socket.destroy(); resolve(false); });
    socket.once('error', error => { socket.destroy(); resolve(error.code === 'ECONNREFUSED'); });
  });
}

export async function stopFile(dir) { const file = path.join(dir, 'stop'); return { file, write: () => writeFile(file, '1') }; }
export { rm };
