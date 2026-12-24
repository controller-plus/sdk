// SYNTHETIC host frames: bounds, validation and recovery that a real host will not produce on demand.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Bridge, sleep, waitFor } from './harness.mjs';
import { nativeRoute, jsRoute } from './routes.mjs';
import { fakeHost } from './fake-host.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const scratch = process.env.GAMEMAKER_TEST_TMP || path.join(process.env.TMPDIR || '/tmp', 'controller-plus-gamemaker');
mkdirSync(scratch, { recursive: true });
const library = existsSync(process.env.GAMEMAKER_LIBRARY || '') ? process.env.GAMEMAKER_LIBRARY
  : execFileSync(path.join(here, '../tools/build.sh'), [scratch], { encoding: 'utf8' }).trim();
const PORT = 49086;
const creds = { endpoint: `ws://127.0.0.1:${PORT}/ws`, room: 'R', hostToken: 'synthetic-token' };

for (const kind of ['native', 'html5']) {
  async function withFake(run, to = creds) {
    const fake = await fakeHost(PORT), route = kind === 'native' ? await nativeRoute(library) : await jsRoute(), gm = new Bridge(route);
    try { await gm.create(to); await run(fake, gm); } finally { await gm.call('cpgm_close'); await route.stop(); await fake.close(); }
  }
  const ada = (connected = true) => ({ id: 'p1', name: 'Ada', connected });
  const accept = (fake, onReady) => { fake.onHello = (socket, hello) => { assert.equal(hello.role, 'host'); assert.equal(hello.token, 'synthetic-token'); fake.welcome(socket); fake.send(socket, fake.roster(ada())); onReady?.(socket); }; };

  test(`${kind}: the hello is a host hello with the room, token and only known features`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    accept(fake);
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    const hello = fake.hellos[0];
    assert.deepEqual(Object.keys(hello).sort(), ['features', 'role', 'room', 'token', 'type', 'v']);
    assert.ok(hello.features.every(f => ['input-time', 'motion-state', 'surface-patch', 'view-result'].includes(f)));
  }));

  test(`${kind}: a host refresh marked recovered restores a hold without a new press`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    let live; accept(fake, socket => { live = socket; });
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    fake.send(live, fake.input('p1', [0]));
    await gm.until(async () => await gm.call('cpgm_button_held', 'p1', 0) === 1, 'held');
    assert.equal(await gm.call('cpgm_pressed', 'p1', 0), 1);
    fake.send(live, fake.input('p1', []));   // the host's synthetic release
    await gm.until(async () => await gm.call('cpgm_button_held', 'p1', 0) === 0, 'released');
    fake.send(live, fake.input('p1', [0], [0, 0, 0, 0], { recovered: true }));   // healed hold
    await gm.until(async () => await gm.call('cpgm_button_held', 'p1', 0) === 1, 'held again');
    assert.equal(await gm.call('cpgm_pressed', 'p1', 0), 0, 'recovered is not a press');
    fake.send(live, fake.input('p1', []));
    fake.send(live, fake.input('p1', [0]));   // a real new press
    await gm.until(async () => await gm.call('cpgm_pressed', 'p1', 0) === 1, 'a real press still counts');
  }));

  test(`${kind}: input that arrives before the first roster is applied after it, and unknown players are ignored`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    fake.onHello = (socket) => {
      fake.welcome(socket);
      fake.send(socket, fake.input('p1', [3], [0.5, 0, 0, 0]));
      fake.send(socket, fake.input('ghost', [3]));
      fake.send(socket, fake.roster(ada()));
    };
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    assert.equal(await gm.call('cpgm_button_held', 'p1', 3), 1);
    assert.ok(Math.abs(await gm.call('cpgm_axis', 'p1', 0) - .5) < 1e-6);
    assert.equal(await gm.call('cpgm_player_slot', 'ghost'), -1);
    assert.equal(await gm.call('cpgm_button_held', 'ghost', 3), 0);
  }));

  for (const [label, send, code] of [
    ['malformed JSON', (f, s) => s.send('{"v":1,'), 'protocol_error'],
    ['a frame over 262,144 bytes', (f, s) => s.send(JSON.stringify({ v: 1, type: 'state', pad: 'x'.repeat(270000) })), 'protocol_error'],
    ['a binary frame', (f, s) => s.send(Buffer.from([1, 2, 3]), { binary: true }), 'protocol_error'],
    ['a room_expired error', (f, s) => f.send(s, { v: 1, type: 'error', code: 'room_expired', message: 'This room ended.' }), 'room_expired'],
    ['an unauthorized error', (f, s) => f.send(s, { v: 1, type: 'error', code: 'unauthorized', message: 'Bad token.' }), 'unauthorized'],
  ]) {
    test(`${kind}: ${label} ends the connection for good`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
      let live; accept(fake, socket => { live = socket; });
      await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
      send(fake, live);
      await gm.until(async () => await gm.call('cpgm_status') === -1, 'fatal status');
      assert.equal(gm.seen('error').at(-1).code, code);
      assert.equal(await gm.call('cpgm_player_connected', 'p1'), 0, 'players are released');
      const connections = fake.connections; await sleep(1000); await gm.pump();
      assert.equal(fake.connections, connections, 'no reconnect after a fatal error');
    }));
  }

  test(`${kind}: invalid input values drop the connection and a fresh one reconnects`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    let live; accept(fake, socket => { live = socket; });
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    fake.send(live, fake.input('p1', [0], [2, 0, 0, 0]));
    await gm.until(() => gm.seen('disconnected').length === 1, 'dropped');
    assert.equal(await gm.call('cpgm_button_held', 'p1', 0), 0);
    await gm.until(async () => fake.connections >= 2 && await gm.call('cpgm_status') === 3, 'reconnected');
  }));

  // The fake host listens on 127.0.0.1 only, and "localhost" is ::1 first on most computers.
  test(`${kind}: localhost finds a host on any of its addresses`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    accept(fake);
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
  }, { ...creds, endpoint: `ws://localhost:${PORT}/ws` }));

  test(`${kind}: every receipt of a sound or vibration names its status`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    let live; accept(fake, socket => { live = socket; });
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    const statuses = ['played', 'fallback', 'unavailable', 'rate_limited'];
    for (const status of statuses) fake.send(live, { v: 1, type: 'player-event', playerId: 'p1', event: 'feedback-result', payload: { id: 'r-' + status, status } });
    await gm.until(() => gm.seen('event').length === 4, 'four receipts');
    assert.deepEqual(gm.seen('event').map(e => [e.receipt, e.status]), statuses.map(s => ['r-' + s, s]));
  }));

  test(`${kind}: a non-fatal host error is reported and the game keeps running`, { timeout: 20000 }, () => withFake(async (fake, gm) => {
    let live; accept(fake, socket => { live = socket; });
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    fake.send(live, { v: 1, type: 'error', code: 'rate_limited', message: 'Slow down.' });
    await gm.until(() => gm.seen('error').length === 1, 'error event');
    assert.equal(gm.seen('error')[0].fatal, false);
    assert.equal(await gm.call('cpgm_status'), 3);
  }));

  test(`${kind}: an event queue the game never reads is bounded, then reconciled`, { timeout: 30000 }, () => withFake(async (fake, gm) => {
    let live; accept(fake, socket => { live = socket; });
    await gm.until(async () => await gm.call('cpgm_status') === 3, 'ready');
    for (let i = 0; i < 400; i++) fake.send(live, { v: 1, type: 'join-token', token: 't' + i, joinURL: 'http://127.0.0.1:1/join#v=1&room=R&token=t' + i });
    await sleep(400);
    await gm.until(() => gm.seen('error', { code: 'queue_overflow' }).length >= 1, 'queue overflow is reported');
    assert.ok(gm.events.length <= 300, 'the queue never held more than its bound');
    await gm.until(async () => fake.connections >= 2 && await gm.call('cpgm_status') === 3, 'reconnect after overflow');
  }));
}
