import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle } from './review-hooks-fixture.mjs';
import { encodeInput, encodeRelayed } from '../src/wire.mjs';

const input = { axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] };
const packet = (c, binary) => binary
  ? c.room.session.emit('binary', { path: 'socket', bytes: encodeRelayed('p1', encodeInput(input, 1)) })
  : c.room.session.emit('device-input', { playerId: 'p1', input, seq: 1 });

for (const binary of [false, true]) for (const hook of ['inputFilter', 'relay-input']) {
  test(`${hook} may remove the seat during ${binary ? 'binary' : 'JSON'} input`, t => {
    const c = fixture(t, undefined, hook === 'inputFilter' ? () => { c.room.remove('p1'); return true; } : undefined);
    const seen = [];
    if (hook === 'relay-input') c.room.on(hook, () => c.room.remove('p1'));
    c.room.on('input', value => seen.push(value));
    packet(c, binary);
    assert.deepEqual(seen, []);
  });
}

for (const binary of [false, true]) test(`inputFilter may close the room during ${binary ? 'binary' : 'JSON'} input`, t => {
  const c = fixture(t, undefined, () => { c.room.close(); return true; }), seen = [];
  c.room.on('relay-input', value => seen.push(value));
  c.room.on('input', value => seen.push(value));
  packet(c, binary);
  assert.deepEqual(seen, []);
});

test('signalFilter may close the room before allocating a candidate', async t => {
  const c = fixture(t, () => { c.room.close(); return true; });
  await c.offer('first001');
  assert.equal(c.pcs.length, 0);
  assert.equal(c.contexts.length, 0);
});

test('signalFilter may close its existing peer before delivering a reoffer', async t => {
  const c = fixture(t, (_frame, existing) => { existing?.link.close(false); return true; });
  const peer = await c.offer('first001'), pc = c.pcs[0];
  c.room.session.emit('signal', { playerId: 'p1', link: 'first001', data: {
    description: { type: 'offer', sdp: 'retired-reoffer' }, extensions: ['path-handoff'],
  } });
  await settle();
  assert.equal(peer.link.closed, true);
  assert.equal(pc.remoteDescription.sdp, 'fixture-offer');
  assert.equal(c.contexts.length, 1);
});

for (const closeRoom of [false, true]) test(`peer hook may close ${closeRoom ? 'the room' : 'its candidate'} before negotiation`, async t => {
  const c = fixture(t);
  c.room.on('peer', context => closeRoom ? c.room.close() : context.link.close(false));
  const peer = await c.offer('first001');
  assert.equal(peer.link.closed, true);
  assert.equal(c.pcs[0].remoteDescription, undefined);
});

test('reconnect hook may close the room before a new incarnation is installed', async t => {
  const c = fixture(t), seen = [], first = await c.offer('first001');
  first.activateLegacy();
  c.room.on('reconnect', () => c.room.close());
  c.room.on('input', value => seen.push(value));
  c.roster(2);
  assert.equal(c.room.players.get('p1').link, 1);
  assert.equal(first.link.closed, true);
  assert.deepEqual(seen, []);
});

test('reconnect hook may close the old peer while the roster retires its candidate', async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  const pending = await c.offer('second01', ['path-handoff']);
  c.room.on('reconnect', () => first.link.close(false));
  c.roster(2);
  assert.equal(c.room.players.get('p1').link, 2);
  assert.equal(first.link.closed, true);
  assert.equal(pending.link.closed, true);
});

test('relay fallback may close a peer before accepting the socket snapshot', async t => {
  const c = fixture(t), first = await c.offer('first001'), seen = [];
  first.activateLegacy();
  c.room.on('relay-input', () => first.link.close(false));
  c.room.on('input', value => seen.push(value.input));
  packet(c, false);
  assert.equal(first.isActive(), false);
  assert.deepEqual(seen, [input]);
});

test('peer setup may retire a previous owner without invalidating the new candidate', async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  c.room.on('peer', () => first.link.close(false));
  const second = await c.offer('second01');
  assert.equal(c.pcs[1].localDescription.type, 'answer');
  assert.equal(second.activateLegacy(), true);
});

test('promotion during retirement cannot be overwritten by the retired route update', async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  const second = await c.offer('second01');
  c.room.on('active-link', ({ previous, current }) => {
    if (previous === first && current === null) second.activateLegacy();
  });
  first.link.close(false);
  assert.equal(second.isActive(), true);
  assert.equal(c.room.players.get('p1').route, 'p2p');
});

for (const closeRoom of [false, true]) test(`aborted explicit promotion retires the old peer when the callback closes ${closeRoom ? 'the room' : 'the new peer'}`, async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  const second = await c.offer('second01');
  c.room.on('active-link', ({ current }) => {
    if (current === second) closeRoom ? c.room.close() : current.link.close(false);
  });
  assert.equal(second.activateLegacy(), false);
  assert.equal(first.link.closed, true, 'retiring the old peer survives callback cancellation');
  assert.equal(second.link.closed, true);
});

test('promotion replaced inside its callback cannot deliver the original activating packet', async t => {
  const c = fixture(t), seen = [], first = await c.offer('first001');
  let replacement;
  c.room.on('input', value => seen.push(value));
  c.room.on('active-link', ({ current }) => {
    if (current !== first) return;
    c.room.session.emit('signal', { playerId: 'p1', link: 'second01', data: {
      description: { type: 'offer', sdp: 'replacement' }, extensions: [],
    } });
    replacement = c.contexts.at(-1);
    current.link.close(false);
  });
  c.pcs[0].channels.input.onmessage({ data: encodeInput(input, 900) });
  await settle();
  assert.deepEqual(seen, []);
  assert.equal(replacement.activateLegacy(), true);
  c.pcs[1].channels.input.onmessage({ data: encodeInput(input, 1) });
  assert.equal(seen.length, 1, 'the retired packet did not poison the next owner sequence');
});

test('closing during immediate player-connection delivery stops the enclosing roster', t => {
  const c = fixture(t), joins = [];
  c.room.on('player-connection', () => c.room.close());
  c.room.on('join', value => joins.push(value));
  c.room.session.emit('state', { room: { players: [
    { id: 'p2', name: 'Second', connected: true, link: 1 },
    { id: 'p3', name: 'Third', connected: true, link: 1 },
  ] } });
  assert.deepEqual(joins, []);
  assert.equal(c.room.players.has('p3'), false);
});

test('closing during roster motion status stops further roster updates', t => {
  const c = fixture(t), joins = [];
  c.room.session.features = new Set(['motion-state']);
  c.room.on('status', () => c.room.close());
  c.room.on('join', value => joins.push(value));
  c.room.session.emit('state', { room: { players: [
    { id: 'p2', name: 'Second', connected: true, link: 1, motion: { tilt: 'on', receiving: true } },
    { id: 'p3', name: 'Third', connected: true, link: 1 },
  ] } });
  assert.deepEqual(joins, []);
  assert.equal(c.room.players.has('p3'), false);
});

test('a closing packet listener stops later listeners and input history', t => {
  const c = fixture(t), seen = [];
  c.room.on('relay-input', () => c.room.close());
  c.room.on('relay-input', () => seen.push('later listener'));
  c.room.on('input', () => seen.push('input'));
  packet(c, false);
  assert.deepEqual(seen, []);
});

test('nonretiring callbacks preserve listener order and input delivery', t => {
  const c = fixture(t), seen = [];
  c.room.on('relay-input', () => seen.push('first'));
  c.room.on('relay-input', () => seen.push('second'));
  c.room.on('input', () => seen.push('input'));
  packet(c, false);
  assert.deepEqual(seen, ['first', 'second', 'input']);
});

for (const closes of [false, true]) test(`roster status exceptions ${closes ? 'still stop work after closing' : 'keep their existing handling'}`, t => {
  const c = fixture(t), joins = [];
  c.room.session.features = new Set(['motion-state']);
  c.room.on('status', () => {
    if (closes) c.room.close();
    throw Error('fixture callback error');
  });
  c.room.on('join', value => joins.push(value.playerId));
  assert.doesNotThrow(() => c.room.session.emit('state', { room: { players: [
    { id: 'p2', name: 'Second', connected: true, link: 1, motion: { tilt: 'on', receiving: true } },
    { id: 'p3', name: 'Third', connected: true, link: 1 },
  ] } }));
  assert.deepEqual(joins, closes ? [] : ['p2', 'p3']);
  assert.equal(c.room.players.has('p3'), !closes);
});
