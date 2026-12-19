import test from 'node:test';
import assert from 'node:assert/strict';
import { encodeInput } from '../src/wire.mjs';

import { fixture, settle } from './review-hooks-fixture.mjs';
import { OUTPUT_BUFFER_BYTES, OUTPUT_RESERVE_BYTES } from '../src/output.mjs';

test('signal filter runs before allocation or replacement and exceptions fail closed', async t => {
  const c = fixture(t, frame => { if (frame.data.reject === 'throw') throw Error('extension rejection'); return !frame.data.reject; });
  const original = await c.offer('first001');
  assert.equal(original.activateLegacy(), true);
  for (const reject of [true, 'throw']) c.room.session.emit('signal', { playerId: 'p1', link: 'second01',
    data: { description: { type: 'offer', sdp: 'valid-base-signal' }, reject } });
  assert.equal(c.contexts.length, 1); assert.equal(c.pcs.length, 1);
  assert.equal(original.isActive(), true); assert.equal(c.pcs[0].closed, false);
});

test('public peer hook distinguishes reliable native records from unordered input', async t => {
  const c = fixture(t), sources = [];
  c.room.on('peer', ({ link }) => {
    const input = link.onInput;
    link.onInput = (bytes, source) => { sources.push(source.reliable); input(bytes, source); };
  });
  const peer = await c.offer('first001');
  assert.equal(peer.isActive(), false); assert.equal(peer.activateLegacy(), true);
  const bytes = encodeInput({ axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }, 1);
  c.pcs[0].channels.input.onmessage({ data: bytes });
  c.pcs[0].channels.control.onmessage({ data: bytes });
  assert.deepEqual(sources, [false, true]);
  assert.equal(peer.activateLegacy(), false, 'a consumed activation cannot be replayed');
});

test('input filter rejects extension metadata before SDK history changes', t => {
  const c = fixture(t, undefined, frame => frame.inputEpoch === 'current');
  const inputs = [];
  c.room.on('input', frame => inputs.push(frame));
  const input = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
  c.room.session.emit('device-input', { playerId: 'p1', seq: 900, input, inputEpoch: 'old' });
  c.room.session.emit('device-input', { playerId: 'p1', seq: 1, input, inputEpoch: 'current' });
  assert.equal(inputs.length, 1, 'rejected high sequence must not make the valid packet look older');
  assert.deepEqual(inputs[0].input, input);
});

test('legacy compatibility hook cannot bypass a seamless drain or close its working peer', async t => {
  const c = fixture(t);
  const active = await c.offer('first001'); active.activateLegacy();
  const next = await c.offer('second01', ['path-handoff']);
  assert.equal(next.activateLegacy(), false); assert.equal(active.isActive(), true);
  c.control(c.pcs[1], { type: 'path-active' });
  assert.equal(next.isActive(), false);
  c.control(c.pcs[1], { type: 'path-probe' });
  c.room.session.emit('player-event', { playerId: 'p1', event: 'sdk-path-drain', payload: { link: 'second01' } });
  c.control(c.pcs[1], { type: 'path-active' });
  assert.equal(next.isActive(), true); assert.equal(active.isActive(), false);
  assert.equal(c.pcs[0].closed, true);
});

test('reconnect hook precedes old peer retirement and cannot resurrect an old context', async t => {
  const c = fixture(t), seen = [];
  const peer = await c.offer('first001'); peer.activateLegacy();
  c.room.on('reconnect', value => { seen.push(value); assert.equal(peer.isActive(), true); });
  c.roster(2);
  assert.deepEqual(seen, [{ playerId: 'p1', previousLink: 1, link: 2 }]);
  assert.equal(peer.isActive(), false); assert.equal(peer.activateLegacy(), false);
  assert.equal(c.pcs[0].closed, true);
});

test('peer setup runs before the first description and can extend the first answer', async t => {
  const c = fixture(t), answers = [];
  c.room.on('peer', context => {
    assert.equal(c.pcs.at(-1).remoteDescription, undefined);
    assert.equal(context.extensions, null);
    assert.equal(context.activateLegacy(), false, 'no accepted description yet');
    const signal = context.link.signal;
    context.link.signal = data => { answers.push(data); return signal(data); };
  });
  await c.offer('first001');
  assert.equal(answers[0].description.type, 'answer');
});

test('already-open RTC channels publish open after description acceptance without another ICE event', async t => {
  const c = fixture(t);
  c.room.on('peer', context => {
    const state = context.link.onState;
    context.link.onState = (next, ...args) => {
      if (next === 'open') context.activateLegacy();
      state(next, ...args);
    };
  });
  const peer = await c.offer('first001');
  assert.equal(peer.isActive(), true);
  assert.equal(c.pcs[0].localDescription.type, 'answer');
});

test('same-route promotions publish old/new contexts before closing the old peer', async t => {
  const c = fixture(t), changes = [];
  c.room.on('active-link', value => {
    changes.push(value);
    assert.equal(value.previous?.isActive() ?? false, false);
    assert.equal(value.current?.isActive() ?? false, value.current !== null);
    if (value.previous && value.current) assert.equal(value.previous.link.closed, false);
  });
  const first = await c.offer('first001'); first.activateLegacy();
  const second = await c.offer('second01', ['path-handoff']);
  c.control(c.pcs[1], { type: 'path-probe' });
  c.room.session.emit('player-event', { playerId: 'p1', event: 'sdk-path-drain', payload: { link: 'second01' } });
  c.control(c.pcs[1], { type: 'path-active' });
  c.control(c.pcs[1], { type: 'path-active' });
  assert.equal(changes.length, 2, 'each promotion fires once, even on the same route');
  assert.deepEqual(changes[1], { playerId: 'p1', previous: first, current: second });
  assert.equal(first.link.closed, true);
  assert.equal(first.activateLegacy(), false);
  second.link.close(false);
  assert.deepEqual(changes.at(-1), { playerId: 'p1', previous: second, current: null });
});

test('rejected reoffers cannot alter the active or pending context', async t => {
  const c = fixture(t, (frame, existing) => !existing || frame.data.reject !== true), seen = [];
  const first = await c.offer('first001'); first.activateLegacy();
  const next = await c.offer('second01');
  const receive = next.link.receive.bind(next.link);
  next.link.receive = data => { seen.push(data); return receive(data); };
  c.room.session.emit('signal', { playerId: 'p1', link: 'second01', data: {
    description: { type: 'offer', sdp: 'rejected' }, extensions: ['path-handoff'], reject: true,
  } });
  assert.equal(seen.length, 0);
  assert.equal(first.isActive(), true); assert.equal(next.isActive(), false);
  assert.equal(next.extensions.has('path-handoff'), false);
});

test('legacy activation waits for in-flight descriptions and uses accepted capabilities after rejection', async t => {
  const c = fixture(t), first = await c.offer('first001');
  let release;
  c.pcs[0].setRemoteDescription = () => new Promise(resolve => { release = resolve; });
  c.room.session.emit('signal', { playerId: 'p1', link: 'first001', data: {
    description: { type: 'offer', sdp: 'pending' }, extensions: ['path-handoff'],
  } });
  assert.equal(first.activateLegacy(), false, 'an unaccepted reoffer cannot race activation');
  release(); await settle();
  assert.equal(first.activateLegacy(), false);
  c.pcs[0].setRemoteDescription = async () => { throw Error('rejected description'); };
  c.room.session.emit('signal', { playerId: 'p1', link: 'first001', data: {
    description: { type: 'offer', sdp: 'refused-legacy' }, extensions: [],
  } });
  await settle();
  assert.equal(first.extensions.has('path-handoff'), true);
  assert.equal(first.activateLegacy(), false, 'a rejected downgrade cannot bypass the accepted drain contract');
});

test('validated relay input includes duplicate and binary refreshes before SDK tracking', async t => {
  const c = fixture(t, undefined, frame => frame.seq !== 900), seen = [];
  const { encodeRelayed } = await import('../src/wire.mjs');
  c.room.on('relay-input', frame => seen.push(frame));
  const input = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
  for (const seq of [900, 1, 1]) c.room.session.emit('device-input', { playerId: 'p1', input, wire: 1, seq });
  for (const seq of [900, 2]) c.room.session.emit('binary', { path: 'socket', bytes: encodeRelayed('p1', encodeInput(input, seq)) });
  assert.deepEqual(seen.map(frame => frame.seq), [1, 1, 2]);
  const peer = await c.offer('first001'); peer.activateLegacy();
  c.room.session.emit('device-input', { playerId: 'p1', input, seq: 3 });
  assert.equal(seen.at(-1).seq, 3, 'native extensions can order fallback while the peer remains open');
});

test('input normalization reaches both packet callbacks and SDK history for JSON and binary', async t => {
  const input = { axes: [.75, 0, 0, 0], buttons: Array(16).fill(0) };
  const normalized = { axes: [.25, 0, 0, 0], buttons: Array(16).fill(0) };
  const c = fixture(t, undefined, frame => { frame.input = structuredClone(normalized); return true; });
  const packets = [], inputs = [];
  c.room.on('relay-input', frame => packets.push(frame.input));
  c.room.on('input', frame => inputs.push(frame.input));
  c.room.session.emit('device-input', { playerId: 'p1', input, wire: 1, seq: 1 });
  const { encodeRelayed } = await import('../src/wire.mjs');
  c.room.session.emit('binary', { path: 'socket', bytes: encodeRelayed('p1', encodeInput(input, 2)) });
  assert.deepEqual(packets, [normalized, normalized]);
  assert.deepEqual(inputs, packets, 'SDK history must consume the same normalized snapshots as the packet callback');
});

test('stopFeedback tries the active peer, falls back on refusal, and reports backpressure', async t => {
  const c = fixture(t), relay = [];
  let accepted = true;
  c.room.session.stopFeedback = (id, channel) => { relay.push([id, channel]); return accepted; };
  assert.equal(c.room.stopFeedback('p1'), true);
  const peer = await c.offer('first001'); peer.activateLegacy();
  const sent = []; c.pcs[0].channels.control.send = raw => sent.push(JSON.parse(raw));
  assert.equal(c.room.stopFeedback('p1', 'vibration'), true);
  assert.deepEqual(sent, [{ type: 'feedback', mode: 'stop', channel: 'vibration' }]);
  assert.deepEqual(relay, [['p1', 'all']]);
  c.pcs[0].channels.control.bufferedAmount = OUTPUT_BUFFER_BYTES + OUTPUT_RESERVE_BYTES;
  accepted = false;
  assert.equal(c.room.stopFeedback('p1', 'sound'), false);
  assert.deepEqual(relay.at(-1), ['p1', 'sound']);
  assert.throws(() => c.room.stopFeedback('p1', 'invalid'));
});
