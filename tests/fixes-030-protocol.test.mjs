import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { Session } from '../src/client.mjs';
import { RelayRoom } from '../src/relay-host.mjs';
import { NEUTRAL } from '../src/controls.mjs';
import { FEATURES } from '../src/protocol.mjs';
import { decodeInput } from '../src/wire.mjs';
import { surface, lcd } from '../src/surface.mjs';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const next = (target, type, accept = () => true) => new Promise((resolve, reject) => {
  let off;
  const remove = () => typeof off === 'function' ? off() : target.off(type, callback);
  const timer = setTimeout(() => { remove(); reject(Error('Missing ' + type)); }, 2000);
  const callback = value => { if (accept(value)) { clearTimeout(timer); remove(); resolve(value); } };
  off = target.on(type, callback);
});

for (const extended of [false, true]) test(`patches (including LCD sub, meter and flash) use a full view unless negotiated: direct phone accepts patches=${extended}`, async t => {
  const server = http.createServer(); await new Promise(r => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false, features: extended ? FEATURES : FEATURES.filter(f => f !== 'surface-patch') });
  t.after(async () => { phone.close(); await host.close(); await new Promise(r => server.close(r)); });
  await phone.connect();
  host.setView(phone.playerId, surface({ id: 'hud', root: lcd({ id: 'score', text: 'Ready' }) }));
  const received = next(phone, extended ? 'surface-patch' : 'view', f => extended || f.view.surface?.root.sub === 'Perfect');
  host.patchSurface(phone.playerId, { surface: 'hud', parts: { score: { sub: 'Perfect', meter: { value: 7, max: 8 } } } });
  const frame = await received; assert.equal(extended ? frame.parts.score.sub : frame.view.surface.root.sub, 'Perfect');
});

for (const [label, Phone, features] of [
  ['0.3.0 JSON phone without features', Session, []],
  ['0.3.0 timed JSON phone', Session, FEATURES],
]) test(`a held control recovers after a stale release: ${label}`, async t => {
  let now = 10000;
  const server = http.createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, now: () => now });
  const phone = Phone.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false, wire: false, ...(features ? { features } : {}) });
  t.after(async () => { phone.close(); await host.close(); await new Promise(r => server.close(r)); });
  await phone.connect();
  const held = NEUTRAL(); held.buttons[0] = 1;
  const pressed = next(host, 'input', f => f.input.buttons[0] === 1);
  // A button edge sends immediately. One initial packet keeps a forced second packet from
  // racing the synthetic release; only the automatic refresh may restore the control.
  phone.input(held); await pressed;
  const samples = host.clock(phone.playerId)?.samples;
  now += 1500;
  host.sweep();
  assert.equal(host.players.get(phone.playerId).input.buttons[0], 0, 'stale release happened');
  // The next automatic full-state refresh arrives. The player still holds the same key.
  await sleep(450);
  const actual = host.players.get(phone.playerId).input.buttons[0];
  console.log(JSON.stringify({ scenario: label, expectedHeldAfterRefresh: 1, actualHeldAfterRefresh: actual }));
  assert.equal(actual, 1, 'a complete held-state refresh must restore the control after the connection recovers');
  assert.equal(host.clock(phone.playerId)?.samples, samples, 'recovery never samples the old touch again');
});

test('RelayRoom emits repeated JSON state after a synthetic release without resampling time', t => {
  const room = new RelayRoom({ room: 'TEST01', joinURL: 'http://127.0.0.1:49800/join', endpoint: 'ws://127.0.0.1:49800/ws', hostToken: 'test-only' }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  room.session.features = new Set(FEATURES);
  room.session.emit('state', { room: { players: [{ id: 'p1', connected: true, features: FEATURES }] } });
  const held = NEUTRAL(); held.buttons[0] = 1;
  const events = []; room.on('input', f => events.push(f));
  room.session.emit('device-input', { playerId: 'p1', seq: 1, at: 100, input: held });
  room.session.emit('device-input', { playerId: 'p1', input: NEUTRAL() });
  room.session.emit('device-input', { playerId: 'p1', seq: 1, at: 100, input: held });
  assert.equal(events.at(-1).input.buttons[0], 1);
  assert.equal(room.clock('p1').samples, 1);
  room.session.emit('device-input', { playerId: 'p1', seq: 1, at: 100, input: held });
  assert.equal(events.length, 3, 'ordinary repeats remain silent');
});


class ScriptedSocket extends EventTarget {
  static sockets = [];
  constructor() {
    super(); this.readyState = 0; this.index = ScriptedSocket.sockets.length;
    ScriptedSocket.sockets.push(this);
    queueMicrotask(() => { this.readyState = 1; this.dispatchEvent(new Event('open')); });
  }
  send(raw) {
    if (typeof raw !== 'string') return;
    const frame = JSON.parse(raw);
    if (frame.type !== 'hello') return;
    queueMicrotask(() => this.dispatchEvent(new MessageEvent('message', { data: JSON.stringify({ v: 1, type: 'welcome', role: 'player', room: 'TEST01', playerId: 'p1', resume: 'rotated-ticket', wire: 1,
      // First seat: an old peer game. Next seat: no compatible peer, timing on the relay.
      ...(this.index === 0 ? { peer: { ice: [] } } : { features: ['input-time'] }) }) })));
  }
  close() {
    this.readyState = 3;
    queueMicrotask(() => this.dispatchEvent(Object.assign(new Event('close'), { code: 1000, reason: 'Reconnecting' })));
  }
}
class PendingOldPeer {
  static all = [];
  constructor() {
    this.connectionState = this.iceConnectionState = 'new';
    this.channels = []; this.frames = []; this.closed = false;
    PendingOldPeer.all.push(this);
  }
  createDataChannel(label) {
    const channel = { label, readyState: 'connecting', close() { this.readyState = 'closed'; }, send: data => this.frames.push(new Uint8Array(data)) };
    this.channels.push(channel); return channel;
  }
  async createOffer() { return { type: 'offer', sdp: 'v=0' }; }
  async setLocalDescription(value) { this.localDescription = value; }
  async getStats() { return new Map(); }
  close() { this.closed = true; }
  openLate() {
    this.connectionState = this.iceConnectionState = 'connected';
    for (const channel of this.channels) channel.readyState = 'open';
    this.channels[0].onopen();
  }
}

test('replacing a live socket closes its old peer before negotiating a new timing feature', async t => {
  const phone = new Session({ endpoint: 'ws://127.0.0.1/ws', room: 'TEST01', token: 'test-only', WebSocketImpl: ScriptedSocket, RTCPeerConnectionImpl: PendingOldPeer, reconnect: false });
  t.after(() => phone.close());
  await phone.connect();
  const old = PendingOldPeer.all[0];
  assert.equal(phone.features.has('input-time'), false);
  await phone.connect();
  assert.equal(phone.features.has('input-time'), true);
  old.openLate();
  const input = NEUTRAL(); input.buttons[0] = 1; phone.input(input, true);
  const inputs = old.frames.filter(bytes => bytes[0] === 1);
  const timed = inputs.filter(bytes => bytes[3] & 32);
  let rejection = null;
  try { if (timed[0]) decodeInput(timed[0]); } catch (e) { rejection = e.message; }
  console.log(JSON.stringify({ oldPeerClosedOnReconnect: old.closed, currentRoute: phone.inputPath, timedFramesSentToOldPeer: timed.length, unnegotiatedDecoderError: rejection }));
  assert.equal(old.closed, true);
  assert.equal(phone.peer, null);
  assert.equal(phone.inputPath, 'socket');
  assert.equal(timed.length, 0, 'the old game never accepted input-time and must never receive flag 32');
});
