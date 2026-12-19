// Run with LOVE_BIN and CONTROLLER_PLUS_LIBRARY set to installed, trusted local builds.
// This starts the real sample as written, with real LÖVE callbacks and a real SDK host.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { startHost, phone, pad, until, portClosed } from '../../../integrations/lua/tests/support.mjs';

test('two phones join Dot Dash in the installed LÖVE engine and only the dashing phone gets feedback', {
  skip: !process.env.LOVE_BIN || !process.env.CONTROLLER_PLUS_LIBRARY,
  timeout: 65000
}, async () => {
  const port = Number(process.env.LOVE_ENGINE_TEST_PORT || 49048);
  const gameDir = path.resolve(import.meta.dirname, '..');
  const app = await startHost({port});
  const players = [];
  const child = spawn(process.env.LOVE_BIN, [gameDir], {
    cwd:gameDir, env:{...process.env, SDL_AUDIODRIVER:'dummy', ALSOFT_DRIVERS:'null'},
    stdio:['pipe','pipe','pipe']
  });
  let exited = false, diagnostic = '';
  const closed = new Promise(resolve => {
    child.once('close', () => { exited=true; resolve(); });
    child.once('error', e => { exited=true; diagnostic=e.message; resolve(); });
  });
  for (const stream of [child.stdout, child.stderr]) stream.on('data', data => { diagnostic=(diagnostic+data.toString()).slice(-3000); });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(app.credentials())+'\n');
  try {
    await until(()=>exited || app.host.hosts.size>0,'engine handshake',18000);
    assert.equal(exited,false,'LÖVE exited before connecting: '+diagnostic.replace(/(?:token|secret)[^\s]{1,250}/gi,'[redacted]'));
    const first = await phone(app.credentials().joinURL, 'Blue'); players.push(first);
    const second = await phone(app.credentials().joinURL, 'Green'); players.push(second);
    assert.notEqual(first.playerId,second.playerId);
    await until(()=>players.every(p=>app.host.players.get(p.playerId)?.view?.instruments?.lcd?.includes('DOT DASH')),'both private game readouts');
    first.input(pad(1),true); await delay(140); first.input(pad(0),true);
    await until(()=>first.feedbackFrames.some(f=>f.mode==='rumble' && f.id?.startsWith('rumble-dash-')),'dash rumble to the first seat');
    assert.equal(second.feedbackFrames.some(f=>f.id?.includes('dash')),false);
  } finally {
    for (const player of players) player.close();
    if(!exited)child.kill('SIGTERM');
    await Promise.race([closed,delay(2000)]);
    if(!exited){child.kill('SIGKILL');await closed;}
    await app.close();
  }
  assert.equal(await portClosed(port),true);
});
