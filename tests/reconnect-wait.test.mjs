// After a relay update everybody comes back by themselves: quickly at first, slower in a long outage, and not all in the same instant.
import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { once } from 'node:events';
import { WebSocketServer } from 'ws';
import WebSocket from 'ws';
import { Session } from '../src/client.mjs';
import { FEATURES } from '../src/protocol.mjs';
import { RelayRoom } from '../src/relay-host.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

/** A host that says welcome, and afterwards closes every connection as a relay that is being updated does. */
async function host(t) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1' });
  await once(server, 'listening');
  const state = { away: false, tries: [] };
  server.on('connection', socket => {
    if (state.away) { state.tries.push(performance.now()); socket.close(1012, 'Server restarting'); return; }
    socket.on('message', raw => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') socket.send(JSON.stringify({ v: 1, type: 'welcome', role: 'player', room: 'R', playerId: 'p1', name: 'Ada', resume: 'ticket' }));
    });
  });
  t.after(() => { for (const socket of server.clients) socket.terminate(); server.close(); });
  return { state, server, url: `ws://127.0.0.1:${server.address().port}/ws`, close: () => { state.away = true; for (const socket of server.clients) socket.close(1012, 'Server restarting'); } };
}
const join = async (t, url) => {
  const session = new Session({ endpoint: url, room: 'R', token: 't', name: 'Ada', peer: false, WebSocketImpl: WebSocket });
  session.on('error', () => {});
  t.after(() => session.close());
  await session.connect();
  return session;
};

test('the wait before each retry starts short, grows, stays under five seconds and is not the same for everybody', async t => {
  const relay = await host(t), waits = new Map();
  const phones = await Promise.all(Array.from({ length: 12 }, () => join(t, relay.url)));
  for (const phone of phones) { waits.set(phone, []); phone.on('step', step => { if (step.step === 'retry') waits.get(phone).push(step.delayMs); }); }
  relay.close();
  await wait(2600);
  const lists = [...waits.values()], first = lists.map(list => list[0]);
  for (const list of lists) {
    assert.ok(list.length >= 4 && list.length <= 9, `${list.length} tries in 2.6 seconds`);
    list.forEach((ms, i) => { const most = Math.min(5000, 400 * 1.5 ** i); assert.ok(ms >= most / 2 - 0.001 && ms <= most, `try ${i + 1} after ${Math.round(ms)} ms`); });
  }
  assert.ok(Math.max(...first) - Math.min(...first) > 40, 'the first tries are spread out');
  // Back at once when the relay is: nobody waits longer than the next try.
  relay.state.away = false;
  await wait(3200);
  assert.ok(phones.every(phone => phone.ready), 'everybody is back');
});

test('a long outage does not end in a stream of tries', async t => {
  const relay = await host(t), phone = await join(t, relay.url), delays = [];
  phone.on('step', step => { if (step.step === 'retry') delays.push(step.delayMs); });
  // As if it had been trying for a while.
  phone.attempt = 12;
  relay.close();
  await wait(120);
  assert.ok(delays[0] >= 2500 && delays[0] <= 5000, `${delays[0]} ms`);
});

test('a browser game that sends full screens in its loop hears it once in the console; small updates never count', t => {
  const room = new RelayRoom({ room: 'TEST01', joinURL: 'http://127.0.0.1:49800/join', endpoint: 'ws://127.0.0.1:49800/ws', hostToken: 'test-only' }, class {}, { peer: false, localControllers: false });
  const warn = console.warn, hints = []; console.warn = text => hints.push(text);
  t.after(() => { console.warn = warn; room.close(); });
  room.session.features = new Set(FEATURES);
  room.session.command = () => true;
  room.session.emit('state', { room: { players: [{ id: 'p1', name: 'Ada', connected: true, link: 1, features: FEATURES }] } });
  const screen = n => ({ kind: 'gamepad', title: 'Lap ' + n });
  for (let i = 0; i < 30; i++) room.view('p1', screen(i));
  for (let i = 0; i < 200; i++) room.instruments('p1', { rpm: i / 200 });
  assert.deepEqual(hints, [], 'thirty screens in a second are still fine');
  for (let i = 30; i < 200; i++) room.view('p1', screen(i));
  assert.equal(hints.length, 1);
  assert.match(hints[0], /patchSurface.*shipping\.html#send-only-what-changed/);
});
