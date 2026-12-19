import assert from 'node:assert/strict';
import { Bridge, waitFor, sleep } from './harness.mjs';

// The phone quantizes sticks to 1/127, so compare within one step.
const near = (value, expected) => Math.abs(value - expected) <= 0.01;
const NEUTRAL = () => ({ axes: [0, 0, 0, 0], buttons: Array(16).fill(0) });
const pad = (axes, ...down) => ({ axes, buttons: Array.from({ length: 16 }, (_, i) => (down.includes(i) ? 1 : 0)) });

/** The whole player flow, against a real ControllerHost with real Session phones. */
export async function scenario(route, app, log = () => {}) {
  const gm = new Bridge(route), credentials = app.credentials();
  assert.equal(await route.call('cpgm_create', '', 'room', 'token'), 0, 'empty endpoint is refused');
  assert.equal(await route.call('cpgm_create', 'http://127.0.0.1:1/ws', 'room', 'token'), 0, 'only ws or wss endpoints');
  assert.equal(await route.call('cpgm_create', 'ws://user:pass@127.0.0.1:1/ws', 'room', 'token'), 0, 'credentials in the endpoint are refused');
  assert.equal(await route.call('cpgm_create', 'ws://127.0.0.1:1/ws', 'room', 'x'.repeat(600)), 0, 'oversize token is refused');
  assert.match(await route.call('cpgm_last_error', 0), /./);

  const handle = await gm.create(credentials);
  assert.ok(handle >= 1, 'handle');
  assert.equal(await gm.call('cpgm_status'), 1, 'connecting before the first update completes');
  await gm.until(async () => await gm.call('cpgm_status') === 3, 'Host welcome and first roster');
  assert.ok(gm.seen('welcome').length === 1 && gm.seen('ready').length === 1);
  assert.equal(await gm.call('cpgm_player_count'), 0);
  log('ready');

  // Two phones join: stable ID, distinct slots, names.
  const ada = await app.phone('Ada'), bo = await app.phone('Bo');
  await gm.until(() => gm.seen('join').length === 2, 'Both players join');
  const [a, b] = [ada.playerId, bo.playerId];
  assert.equal(gm.seen('join', { id: a })[0].name, 'Ada');
  assert.notEqual(await gm.call('cpgm_player_slot', a), await gm.call('cpgm_player_slot', b));
  assert.equal(await gm.call('cpgm_player_at_slot', await gm.call('cpgm_player_slot', a)), a);
  assert.equal(await gm.call('cpgm_player_name', b), 'Bo');
  assert.equal(await gm.call('cpgm_player_connected', a), 1);
  const slotA = await gm.call('cpgm_player_slot', a), slotB = await gm.call('cpgm_player_slot', b);

  // Sticks and buttons belong to the right player only.
  ada.input(pad([.8, -.6, -.7, .5], 0), true);
  await gm.until(async () => near(await gm.call('cpgm_axis', a, 0), .8), 'Ada left stick');
  assert.ok(near(await gm.call('cpgm_axis', a, 1), -.6) && near(await gm.call('cpgm_axis', a, 2), -.7) && near(await gm.call('cpgm_axis', a, 3), .5));
  assert.equal(await gm.call('cpgm_axis', b, 0), 0, 'Bo is unaffected');
  assert.equal(await gm.call('cpgm_button_held', a, 0), 1);
  assert.equal(await gm.call('cpgm_pressed', a, 0), 1, 'one press');
  assert.equal(await gm.call('cpgm_pressed', a, 0), 0, 'a count is taken once');
  assert.equal(await gm.call('cpgm_pressed', b, 0), 0);
  ada.input(NEUTRAL(), true);
  await gm.until(async () => await gm.call('cpgm_button_held', a, 0) === 0, 'Ada release');
  assert.equal(await gm.call('cpgm_released', a, 0), 1);

  // A tap that begins and ends between two Steps is not lost.
    ada.input(pad([0, 0, 0, 0], 2), true); ada.input(NEUTRAL(), true); ada.input(pad([0, 0, 0, 0], 2), true); ada.input(NEUTRAL(), true);
  await sleep(250);
  await gm.pump();
  assert.equal(await gm.call('cpgm_pressed', a, 2), 2, 'two quick taps, both counted');
  assert.equal(await gm.call('cpgm_button_held', a, 2), 0);

  // Feedback goes to the one phone, with a request number matched by the receipt.
  const cueNumber = await gm.call('cpgm_cue', a, 'game.hit', .7);
  assert.ok(cueNumber > 0);
  const rumbleNumber = await gm.call('cpgm_rumble', a, '450,200,100');
  assert.equal(rumbleNumber, cueNumber + 1);
  assert.equal(await gm.call('cpgm_rumble', a, '1200,0,0'), 0, 'out of range rumble is refused');
  assert.equal(await gm.call('cpgm_rumble', a, 'strong'), 0);
  assert.equal(await gm.call('cpgm_cue', a, 'bad cue name', 1), 0);
  assert.equal(await gm.call('cpgm_cue', 'nobody', 'game.hit', 1), 0, 'unknown player');
  await gm.until(() => gm.seen('event', { id: a, name: 'feedback-result' }).length >= 2, 'Feedback receipts');
  const receipts = gm.seen('event', { id: a, name: 'feedback-result' });
  assert.deepEqual(receipts.map(r => r.receipt).sort(), [`gm-${cueNumber}`, `gm-${rumbleNumber}`].sort());
  assert.ok(receipts.every(r => r.status === 'unavailable'), 'protocol phones have no hardware');
  assert.ok(ada.received.some(f => f.mode === 'cue') && ada.received.some(f => f.mode === 'rumble'));
  assert.equal(bo.received.filter(f => f.mode).length, 0, 'Bo receives no feedback');

  // Views, state, game events, display patch and instruments.
  assert.equal(await gm.call('cpgm_set_view', a, '{"kind":"gamepad","title":"Dots"}'), 1);
  assert.equal(await gm.call('cpgm_set_view', a, '{"title":"no kind"}'), 0, 'a view needs a kind');
  assert.equal(await gm.call('cpgm_set_view', a, 'not json'), 0);
  assert.equal(await gm.call('cpgm_publish', '{"phase":"play"}'), 1);
  assert.equal(await gm.call('cpgm_publish', '[1]'), 0, 'public state is an object');
  ada.event('guess', { n: 3 });
  await gm.until(() => gm.seen('event', { id: a, name: 'guess' }).length === 1, 'Game event');
  assert.deepEqual(gm.seen('event', { id: a, name: 'guess' })[0].payload, { n: 3 });
  assert.equal(await gm.call('cpgm_supports', 'surface-patch'), 1, 'the Node host accepts surface-patch');
  assert.equal(await gm.call('cpgm_patch_surface', a, '{"surface":"round-1","parts":{"score":{"text":"Perfect"}}}'), 1);
  assert.equal(await gm.call('cpgm_patch_surface', a, '{"parts":{}}'), 0, 'a surface patch names its surface');
  log('input and output');

  // A phone leaves while holding a button: input is neutral, the seat stays, releases are counted.
  ada.input(pad([1, 1, 0, 0], 4), true);
  await gm.until(async () => await gm.call('cpgm_button_held', a, 4) === 1, 'Ada holds L1');
  assert.equal(await gm.call('cpgm_pressed', a, 4), 1);
  const resume = ada.resume;
  ada.close();
  await gm.until(() => gm.seen('leave', { id: a }).length === 1, 'Ada leave');
  assert.equal(await gm.call('cpgm_button_held', a, 4), 0, 'released on loss');
  assert.equal(await gm.call('cpgm_axis', a, 0), 0, 'neutral on loss');
  assert.equal(await gm.call('cpgm_released', a, 4), 1, 'the loss is a release');
  assert.equal(await gm.call('cpgm_player_connected', a), 0);
  assert.equal(await gm.call('cpgm_player_count'), 2, 'the seat is reserved');
  assert.equal(await gm.call('cpgm_player_slot', a), slotA, 'slot is kept');

  // Same player returns holding the button: no phantom press.
  const back = await app.phone('Ada', resume);
  assert.equal(back.playerId, a, 'same stable ID');
  await gm.until(() => gm.seen('resumed', { id: a }).length === 1, 'Ada resumed');
  assert.equal(await gm.call('cpgm_player_slot', a), slotA);
  back.input(pad([0, 0, 0, 0], 4), true);
  await gm.until(async () => await gm.call('cpgm_button_held', a, 4) === 1, 'Ada still holds L1');
  assert.equal(await gm.call('cpgm_pressed', a, 4), 0, 'a recovered held button is not a new press');
  back.input(NEUTRAL(), true);
  await gm.until(async () => await gm.call('cpgm_button_held', a, 4) === 0, 'Ada lets go');
  assert.equal(await gm.call('cpgm_released', a, 4), 1);
  back.input(pad([0, 0, 0, 0], 4), true);
  await gm.until(async () => await gm.call('cpgm_button_held', a, 4) === 1, 'Ada presses again');
  assert.equal(await gm.call('cpgm_pressed', a, 4), 1, 'a real press after recovery counts');
  log('resume');

  // The host connection drops while Ada holds a button and Bo is connected.
  const before = gm.seen('ready').length;
  for (const socket of app.host.hosts) socket.terminate();
  await gm.until(() => gm.seen('disconnected').length === 1, 'Disconnected event');
  assert.equal(await gm.call('cpgm_button_held', a, 4), 0, 'host loss releases held controls');
  assert.equal(await gm.call('cpgm_player_connected', a), 0);
  assert.equal(await gm.call('cpgm_status') < 3, true);
  assert.equal(await gm.call('cpgm_cue', a, 'game.hit', 1), 0, 'nothing is sent while offline');
  await gm.until(async () => await gm.call('cpgm_status') === 3 && gm.seen('ready').length === before + 1, 'Reconnect and a fresh roster');
  assert.ok(gm.seen('resumed', { id: a }).length >= 2 && gm.seen('resumed', { id: b }).length >= 1, 'both players are resumed on the same seats');
  assert.equal(await gm.call('cpgm_player_slot', a), slotA); assert.equal(await gm.call('cpgm_player_slot', b), slotB);
  await gm.pump(); await sleep(150); await gm.pump();
  assert.equal(await gm.call('cpgm_pressed', a, 4), 0, 'no phantom press after the host reconnects');
  back.input(NEUTRAL(), true);
  await gm.until(async () => await gm.call('cpgm_button_held', a, 4) === 0, 'Ada lets go after reconnect');
  log('host reconnect');

  // Removal frees the seat and the slot is reused by a new player.
  bo.close();
  await gm.until(() => gm.seen('leave', { id: b }).length >= 1, 'Bo leaves');
  assert.equal(await gm.call('cpgm_remove', 'nobody'), 0);
  assert.equal(await gm.call('cpgm_remove', b), 1);
  await gm.until(() => gm.seen('removed', { id: b }).length === 1, 'Bo removed');
  assert.equal(await gm.call('cpgm_player_slot', b), -1);
  assert.equal(await gm.call('cpgm_player_count'), 1);
  const cy = await app.phone('Cy');
  await gm.until(() => gm.seen('join', { id: cy.playerId }).length === 1, 'Cy joins');
  assert.equal(await gm.call('cpgm_player_slot', cy.playerId), slotB, 'the freed slot is reused');
  await gm.until(() => gm.seen('invitation').length >= 1, 'A refreshed invitation after removal');
  assert.equal(await gm.call('cpgm_join_url'), app.credentials().joinURL, 'the bridge holds the host\'s current invitation');

  // The token never leaves the library.
  assert.ok(!JSON.stringify(gm.events).includes(credentials.hostToken), 'host token is not in any event');
  assert.ok(!(await gm.call('cpgm_last_error')).includes(credentials.hostToken));

  // Close releases everything and the handle is gone.
  assert.equal(await gm.call('cpgm_close'), 1);
  assert.equal(await gm.call('cpgm_update'), -1);
  assert.equal(await gm.call('cpgm_status'), 0);
  await waitFor(() => !app.host.hosts.size, { message: 'Host sees the connection close' });
  log('closed');
}

/** A wrong token ends the connection for good and says so. */
export async function badToken(route, app) {
  const gm = new Bridge(route), credentials = app.credentials();
  await gm.create({ ...credentials, hostToken: 'wrong-' + credentials.hostToken });
  await gm.until(async () => await gm.call('cpgm_status') === -1, 'Fatal status for a wrong token');
  const error = gm.seen('error')[0];
  assert.equal(error.fatal, true);
  assert.equal(error.code, 'unauthorized');
  assert.ok(!JSON.stringify(gm.events).includes(credentials.hostToken));
  const count = gm.events.length; await sleep(900); await gm.pump();
  assert.equal(gm.events.length, count, 'no retry storm after a fatal error');
  await gm.call('cpgm_close');
}
