// C++ wrapper, SDL3 gamepad adapter and LuaJIT FFI against the real Node host. Skipped parts are named, never silent.
import test, { afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, execFileSync } from 'node:child_process';
import { existsSync, writeFileSync, rmSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path from 'node:path';
import { NEUTRAL } from '../../../src/controls.mjs';
import { startHost, phone, creds, withButtons, waitFor, scratch, cleanup, here } from './harness.mjs';

afterEach(cleanup);
const luajit = (() => { try { return execFileSync('which', ['luajit']).toString().trim(); } catch { return ''; } })();
const extension = process.platform === 'darwin' ? 'dylib' : 'so';
const build = process.env.SESSION_BUILD || path.join(scratch, 'session');
const run = (file, args = [], env = {}) => {
  const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], env: { PATH: process.env.PATH, ...env } });
  const lines = [], errors = [];
  createInterface({ input: child.stdout }).on('line', l => lines.push(l));
  child.stderr.on('data', c => errors.push(String(c)));
  child.stdin.on('error', () => {});
  const exited = new Promise(resolve => child.once('exit', (code, signal) => resolve({ code, signal })));
  return { child, lines, errors, exited,
    wait: (re, ms = 10000) => waitFor(() => lines.some(l => re.test(l)), { timeoutMs: ms, message: `Waiting for ${re}\n${lines.join('\n')}\n${errors.join('')}` }),
    async stop(text = 'quit\n') { child.stdin.write(text); child.stdin.end(); const r = await Promise.race([exited, new Promise(res => setTimeout(() => res(null), 5000))]); if (!r) { child.kill('SIGTERM'); } return r; } };
};

test('C++ wrapper (controller_plus::Session)', async () => {
  const h = await startHost();
  const p = run(path.join(build, 'session_probe_cpp'));
  p.child.stdin.write(JSON.stringify(creds(h.host)) + '\n');
  await p.wait(/^CPP_READY/);
  const a = await phone(h.host, 'Ada');
  await p.wait(/^CPP_JOIN p1/);
  a.input(withButtons(1, 0, [1, 0, 0, 0]), true);
  await p.wait(/^CPP_PRESS p1 1/); await p.wait(/^CPP_RIGHT/);
  const result = await p.stop('\n');
  await waitFor(() => p.lines.includes('CPP_CLOSED'));
  assert.deepEqual(result, { code: 0, signal: null });
  assert.equal(p.lines.join('\n').includes(h.host.credentials().hostToken), false);
});

test('SDL3: phones are standard SDL gamepads, rumble reaches the phone, leave detaches', { skip: !existsSync(path.join(build, 'session_probe_sdl3')) && 'SDL3 probe not built' }, async () => {
  const h = await startHost();
  const p = run(path.join(build, 'session_probe_sdl3'), [], { SDL_VIDEODRIVER: 'dummy', SDL_AUDIODRIVER: 'dummy', SDL_JOYSTICK_HIDAPI: '0' });
  p.child.stdin.write(JSON.stringify(creds(h.host)) + '\n');
  await p.wait(/^SDL_OPENED 3/);
  const a = await phone(h.host, 'Ada'), b = await phone(h.host, 'Bo');
  await p.wait(/^PADS 2/);
  a.input({ axes: [1, 0, 0, -1], buttons: [1, 0, ...Array(4).fill(0), 0, 1, ...Array(8).fill(0)] }, true);
  await p.wait(/^PAD p1 south=1 east=0 lx=32767 ry=-32768 rt=32767/);
  await p.wait(/^PAD p2 south=0 east=0 lx=0 ry=0 rt=0/);
  p.child.stdin.write('rumble p1\n');
  await p.wait(/^RUMBLE 1/);
  await waitFor(() => a.feedbackFrames.some(f => f.mode === 'rumble'), { message: 'The SDL rumble must arrive at the phone' });
  assert.equal(b.feedbackFrames.length, 0);
  a.input(NEUTRAL(), true);
  await p.wait(/^PAD p1 south=0 east=0 lx=0 ry=0 rt=0/);
  b.close();
  await p.wait(/^PADS 1/);
  const result = await p.stop();
  assert.deepEqual(result, { code: 0, signal: null });
  assert.equal(p.lines.at(-1), 'CLOSED');
});

test('LuaJIT ffi: the C ABI works with no glue code', { skip: !luajit && 'luajit not installed' }, async () => {
  const library = path.join(build, `libcontroller_plus_session.${extension}`);
  assert.ok(existsSync(library), 'shared library built');
  const stop = path.join(scratch, 'lua-stop');
  rmSync(stop, { force: true });
  const h = await startHost();
  const p = run(luajit, [path.join(here, 'lua/probe.lua'), path.join(here, '../../native/include'), path.join(here, '../include'), library, stop]);
  p.child.stdin.write(JSON.stringify(creds(h.host)) + '\n');
  await p.wait(/^LUA_READY/);
  const a = await phone(h.host, 'Ada');
  await p.wait(/^LUA_JOIN p1/);
  await p.wait(/^LUA_CUE_SENT/);
  await waitFor(() => a.feedbackFrames.some(f => f.id === 'lua-1' && f.mode === 'cue'));
  a.input(withButtons(1, 0, [1, 0, 0, 0]), true);
  await p.wait(/^LUA_PRESS p1 1/); await p.wait(/^LUA_RIGHT p1/);
  writeFileSync(stop, 'x');
  await p.wait(/^LUA_CLOSED/);
  rmSync(stop, { force: true });
  assert.deepEqual(await p.exited, { code: 0, signal: null });
  await waitFor(() => h.host.hosts.size === 0);
  assert.deepEqual(h.closes, [1000]);
});
