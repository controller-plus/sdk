// Dot Catch against its own Node host with two SDK Session phones: join, move, grab, feedback, resume, removal, shutdown.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import net from 'node:net';
import { start } from './host.mjs';
import { phone, waitFor, scratch, PORTS, cleanup } from '../../integrations/native-session/tests/harness.mjs';
import { NEUTRAL } from '../../src/controls.mjs';

const executable = process.env.NATIVE_SESSION_EXE || path.join(scratch, 'sample/dot_catch');

test('Dot Catch: two phones, ownership by player id, grab scores once, feedback, resume keeps score, shutdown', { timeout: 60000 }, async t => {
  const app = await start({ port: PORTS.sample, executable, quiet: true });
  t.after(async () => { await app.stop(); await cleanup(); });
  const state = () => app.host.publicState;
  const me = id => state()?.players.find(p => p.id === id);
  const a = await phone(app.host, 'Ada'), b = await phone(app.host, 'Bo');
  await waitFor(() => me(a.playerId)?.online && me(b.playerId)?.online, { message: 'both seats appear in the C game' });
  await waitFor(() => a.views.some(v => v.id === 'dot-catch') && b.views.some(v => v.id === 'dot-catch'), { message: 'each phone gets the game view' });
  // Steer phone a to the dot with the left stick, then grab.
  await waitFor(() => {
    const p = me(a.playerId), d = state().dot, dx = d.x - p.x, dy = (d.y - p.y) * 2, length = Math.hypot(dx, dy);
    if (Math.hypot(d.x - p.x, d.y - p.y) <= 2.5) return true;
    a.input({ axes: [dx / length, dy / length, 0, 0], buttons: Array(16).fill(0) }, true);
  }, { timeoutMs: 15000, intervalMs: 50, message: 'phone a reaches the dot' });
  a.input(NEUTRAL(), true);
  const before = structuredClone(me(b.playerId));
  const south = Array(16).fill(0); south[0] = 1;
  a.input({ axes: [0, 0, 0, 0], buttons: south }, true);
  await waitFor(() => me(a.playerId).score === 1);
  a.input(NEUTRAL(), true);
  await waitFor(() => a.feedbackFrames.some(f => f.mode === 'cue' && f.cue === 'game.pickup'));
  assert.equal(me(b.playerId).score, before.score);
  assert.deepEqual([me(b.playerId).x, me(b.playerId).y], [before.x, before.y], 'phone b never moved');
  assert.equal(b.feedbackFrames.length, 0);
  const resume = a.resume; a.close();
  await waitFor(() => !me(a.playerId).online);
  assert.equal(me(a.playerId).score, 1, 'a dropped phone keeps its score');
  const again = await phone(app.host, 'Ada', resume);
  assert.equal(again.playerId, a.playerId);
  await waitFor(() => me(a.playerId).online && me(a.playerId).score === 1);
  b.close(); await waitFor(() => !me(b.playerId).online);
  app.host.remove(b.playerId);
  await waitFor(() => !me(b.playerId));
  again.close();
  await app.stop();
  assert.equal(app.child.exitCode, 0);
  await new Promise((resolve, reject) => { const s = net.connect(PORTS.sample, '127.0.0.1'); s.once('connect', () => { s.destroy(); reject(new Error('port still open')); }); s.once('error', resolve); });
});
