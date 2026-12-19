import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle } from './review-hooks-fixture.mjs';
import { encodeInput, encodeRelayed, encodePing } from '../src/wire.mjs';

const held = { axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] };
const roster = (room, players) => room.session.emit('state', { room: { players } });

test('removal stays pending through retries and reconnect, and fences every seat admission', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  const pending = await c.offer('second01'), player = c.room.players.get('p1');
  const commands = [], events = [];
  c.room.session.command = (command, payload) => { commands.push([command, payload]); return false; };
  for (const type of ['input', 'relay-input', 'peer', 'event', 'status', 'view-result', 'join', 'reconnect'])
    c.room.on(type, () => events.push(type));
  c.room.remove('p1');
  assert.equal(player.lifecycle, 'removal-pending');
  assert.equal(first.link.closed, true);
  assert.equal(pending.link.closed, true);
  c.roster(2);
  assert.equal(c.room.players.get('p1'), player, 'a roster cannot revive a pending removal');
  c.room.session.emit('device-input', { playerId: 'p1', input: held, seq: 900 });
  c.room.session.emit('binary', { path: 'socket', bytes: encodeRelayed('p1', encodeInput(held, 900)) });
  c.room.session.emit('player-event', { playerId: 'p1', event: 'feedback-result', payload: { id: 'old', status: 'played' } });
  await c.offer('third001');
  c.room.view('p1', { kind: 'gamepad', title: 'No longer seated' });
  assert.equal(c.room.instruments('p1', { rpm: .5 }), false);
  assert.equal(c.room.patchSurface('p1', { surface: 'old', parts: { score: { text: 'Old' } } }), false);
  for (const send of [() => c.room.feedback('p1', 'ui.tap'), () => c.room.rumble('p1'), () => c.room.stopFeedback('p1')]) assert.equal(send(), false);
  assert.equal(first.activateLegacy(), false);
  assert.equal(pending.activateLegacy(), false);
  t.mock.timers.tick(500);
  assert.deepEqual(events, []);
  assert.ok(commands.length > 1, 'the removal is retried');
  assert.ok(commands.every(([command]) => command === 'remove'));
  assert.equal(c.room.tracks.has('p1'), false);
  assert.equal(c.room.views.has('p1'), false);
  let removedState;
  c.room.on('removed', () => { removedState = player.lifecycle; });
  roster(c.room, []);
  assert.equal(removedState, 'removed');
  assert.equal(player.lifecycle, 'retired');
  c.roster(3);
  assert.notEqual(c.room.players.get('p1'), player);
  assert.equal(c.room.players.get('p1').lifecycle, 'present');
});

test('a reconnect during a packet retires its lifetime before history or later listeners run', t => {
  const c = fixture(t), old = c.room.players.get('p1'), seen = [];
  const off = c.room.on('relay-input', () => { off(); c.roster(2); });
  c.room.on('relay-input', () => seen.push('later'));
  c.room.on('input', frame => { if (frame.input.buttons[0]) seen.push('held'); });
  c.room.session.emit('device-input', { playerId: 'p1', seq: 900, input: held });
  assert.equal(old.lifecycle, 'retired');
  assert.deepEqual(seen, []);
  c.room.session.emit('device-input', { playerId: 'p1', seq: 1, input: held });
  assert.deepEqual(seen, ['later', 'held'], 'the retired packet did not advance the new history');
});

test('throwing roster listeners do not discard other listeners or later players', t => {
  const c = fixture(t), seen = [];
  c.room.on('join', ({ playerId }) => { throw Error('join ' + playerId); });
  c.room.on('join', ({ playerId }) => seen.push(playerId));
  assert.throws(() => roster(c.room, [
    { id: 'p1', name: 'First', connected: true, link: 1 },
    { id: 'p2', name: 'Second', connected: true, link: 1 },
    { id: 'p3', name: 'Third', connected: true, link: 1 },
  ]), error => error instanceof AggregateError && error.errors.length === 2);
  assert.deepEqual(seen, ['p2', 'p3']);
  assert.equal(c.room.players.get('p3').lifecycle, 'present');
});

test('shutdown runs every retirement listener and cleanup before aggregating errors', async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  roster(c.room, [{ id: 'p1', name: 'First', connected: true, link: 1 }, { id: 'p2', name: 'Second', connected: true, link: 1 }]);
  c.room.session.emit('signal', { playerId: 'p2', link: 'second01', data: { description: { type: 'offer', sdp: 'second' }, extensions: [] } });
  await settle();
  c.contexts.at(-1).activateLegacy();
  await c.offer('third001');
  const snapshots = [...c.room.players.values()], errors = [], retired = [];
  let sessionCloses = 0;
  const close = c.room.session.close.bind(c.room.session);
  c.room.session.close = () => { sessionCloses++; close(); };
  for (let listener = 0; listener < 2; listener++) c.room.on('active-link', ({ playerId, current }) => {
    assert.equal(current, null);
    assert.equal(c.room.lifecycle, 'closing');
    assert.equal(c.room.closed, true);
    c.room.remove(playerId);
    c.room.close();
    assert.equal(c.room.stopFeedback(playerId), false);
    retired.push(playerId);
    const error = Error(`listener ${listener} for ${playerId}`);
    errors.push(error);
    throw error;
  });
  assert.throws(() => c.room.close(), error => error instanceof AggregateError &&
    error.errors.length === 4 && error.errors.every((value, i) => value === errors[i]));
  assert.deepEqual(retired, ['p1', 'p1', 'p2', 'p2']);
  assert.equal(c.room.lifecycle, 'closed');
  assert.equal(c.room.session.closed, true);
  assert.ok(c.pcs.every(pc => pc.closed));
  assert.ok(snapshots.every(player => player.lifecycle === 'retired'));
  for (const map of [c.room.links, c.room.pendingLinks, c.room.tracks, c.room.clocks, c.room.views, c.room.connectionUpdates.entries]) assert.equal(map.size, 0);
  assert.equal(c.room.state({ afterClose: true }), false);
  c.room.close();
  assert.equal(sessionCloses, 1);
});

test('a refused peer send cannot forward old feedback to a new incarnation', async t => {
  const c = fixture(t), peer = await c.offer('first001');
  peer.activateLegacy();
  const sent = [];
  c.room.session.command = (command, payload) => { sent.push([command, payload]); return true; };
  c.pcs[0].channels.control.send = () => { c.roster(2); throw Error('old transport refused'); };
  assert.equal(c.room.stopFeedback('p1'), false);
  assert.equal(sent.some(([command]) => command === 'feedback'), false);
});

test('a view send that removes its seat cannot restore the retired view cache', t => {
  const c = fixture(t);
  c.room.session.command = command => { if (command === 'view') c.room.remove('p1'); return true; };
  c.room.view('p1', { kind: 'gamepad', title: 'Before removal' });
  assert.equal(c.room.players.get('p1').lifecycle, 'removal-pending');
  assert.equal(c.room.views.size, 0);
  assert.equal(c.room.sentViews.size, 0);
});

test('a pong send cannot write old ping metrics into a new seat lifetime', async t => {
  const c = fixture(t), peer = await c.offer('first001');
  peer.activateLegacy();
  c.pcs[0].channels.input.send = () => c.roster(2);
  c.pcs[0].channels.input.onmessage({ data: encodePing(1, 45) });
  assert.equal(c.room.players.get('p1').link, 2, 'the pong really triggered a reconnect');
  assert.equal(c.room.players.get('p1').roundTripMs, null);
});

for (const phase of ['promotion', 'retirement']) test(`nested shutdown during ${phase} closes the peer awaiting retirement before returning`, async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  const second = await c.offer('second01');
  let stopped;
  c.room.on('active-link', ({ current }) => {
    if (phase === 'promotion' ? current !== second : current !== null) return;
    c.room.close();
    stopped = [first.link.closed, second.link.closed, c.room.session.closed];
  });
  if (phase === 'promotion') second.activateLegacy();
  else c.room.remove('p1');
  assert.deepEqual(stopped, [true, true, true], 'shutdown also owns the peer outside its link maps');
});
