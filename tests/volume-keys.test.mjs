// A game may give an Android phone's volume buttons to two buttons of its view. The field reaches every phone,
// a wrong name never breaks a view, and a game can ask whether a phone has them.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { Session } from '../src/client.mjs';
import { RelayRoom } from '../src/relay-host.mjs';
import { privateView } from '../src/instruments.mjs';
import { hasVolumeKeys, trackPlayers } from '../src/players.mjs';
import { surface, column, row, lcd, keys, mergeSurfacePatch, normalizeSurface, viewFor } from '../src/surface.mjs';
import { findChrome, waitFor, withControllerTest } from '../testing/index.mjs';

const BUTTONS = ['face.south', 'face.east', 'face.west', 'face.north', 'shoulder.left', 'shoulder.right', 'trigger.left', 'trigger.right', 'menu.select', 'menu.start'];
const gamepad = extra => ({ kind: 'gamepad', id: 'run', title: 'Rooftop', completeControls: true, ...extra });
const remote = extra => ({ kind: 'remote', buttons: [{ id: 'face.south', label: 'Fire' }, { id: 'face.east', label: 'Duck' }], stick: false, ...extra });
const duel = volumeKeys => surface({ id: 'duel', volumeKeys, root: column([lcd({ id: 'screen', title: 'Duel', text: 'DRAW' }),
  row([keys([{ id: 'jump', label: 'JUMP', event: 'jump' }, { id: 'dash', label: 'DASH', event: 'dash' }], { id: 'moves' }), keys([{ label: 'No id', event: 'other' }])])]) });

async function direct(t) {
  const server = http.createServer(async (req, res) => { if (req.url === '/api/events') return res.writeHead(204).end(); if (!(await serveControllerAssets(req, res))) res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, game: { id: 'duel', name: 'Duel', controls: {} } });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return host;
}
const phoneOf = (t, host, options) => { const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, peer: false, reconnect: false, ...options }); t.after(() => phone.close()); return phone; };

test('volumeKeys reach the phone as the game wrote them, in every kind of view', () => {
  for (const name of BUTTONS) for (const volumeKeys of [{ up: name, down: 'face.south' }, { up: name }, { down: name }]) {
    for (const modes of [undefined, ['wheel', 'gamepad'], ['flight']]) assert.deepEqual(privateView(gamepad({ modes, volumeKeys })).volumeKeys, volumeKeys);
    assert.deepEqual(privateView(remote({ volumeKeys })).volumeKeys, volumeKeys);
  }
  for (const volumeKeys of [{ up: 'jump', down: 'dash' }, { up: 'dash' }, { down: 'jump' }, { up: 'jump', down: 'jump' }]) {
    const view = duel(volumeKeys);
    assert.deepEqual(view.volumeKeys, volumeKeys, 'the builder passes them on');
    assert.deepEqual(privateView(view), JSON.parse(JSON.stringify(view)), 'nothing else of the view changes');
  }
  assert.ok(!('volumeKeys' in duel(null)) && !('volumeKeys' in duel(undefined)));
  // A key without an id has the one every phone gives it.
  assert.equal(normalizeSurface(duel().surface).root.children[1].children[1].keys[0].id, 'key-0');
  assert.deepEqual(privateView(duel({ up: 'key-0' })).volumeKeys, { up: 'key-0' });
});

test('a wrong name is left out and never breaks the view', () => {
  const wrong = [null, false, 7, 'up', '', [], ['face.south'], {}, { up: null }, { up: 1, down: {} }, { up: 'dpad.up' }, { up: 'stick.left.press' }, { up: 'jump' }, { up: '__proto__', down: 'constructor' }, { left: 'face.south' }, { up: ['face.south'] }];
  for (const volumeKeys of wrong) for (const view of [gamepad(), remote()]) {
    const { volumeKeys: kept, ...rest } = privateView({ ...view, volumeKeys });
    assert.equal(kept, undefined, JSON.stringify(volumeKeys)); assert.deepEqual(rest, view);
  }
  assert.deepEqual(privateView(gamepad({ volumeKeys: { up: 'jump', down: 'menu.start', middle: 'face.east' } })).volumeKeys, { down: 'menu.start' });
  // On a surface only its own keys count: no gamepad buttons, no other parts, no keys of another screen.
  for (const volumeKeys of [null, 5, [], {}, { up: 'face.south' }, { up: 'screen' }, { down: 'moves' }, { up: 'swing' }, { up: 0 }])
    assert.ok(!('volumeKeys' in privateView({ ...duel(), volumeKeys })), JSON.stringify(volumeKeys));
  assert.deepEqual(privateView({ ...duel(), volumeKeys: { up: 'swing', down: 'dash' } }).volumeKeys, { down: 'dash' });
  // The view the game holds keeps what the game wrote, and views of other kinds pass as they are.
  const own = gamepad({ volumeKeys: { up: 'nope' } }); privateView(own); assert.deepEqual(own.volumeKeys, { up: 'nope' });
  assert.equal(privateView({ kind: 'our-own', volumeKeys: 'loud' }).volumeKeys, 'loud');
});

test('instruments and surface patches keep them, on both hosts', async t => {
  const host = await direct(t), phone = phoneOf(t, host), views = [];
  // A phone merges each patch into the view it has.
  phone.on('view', frame => views.push(frame.view)); phone.on('surface-patch', patch => views.push(mergeSurfacePatch(views.at(-1), patch)));
  await phone.connect(); const id = phone.playerId;
  host.setView(id, gamepad({ volumeKeys: { up: 'face.south', down: 'nope' } })); host.instruments(id, { lcd: ['LAP 2/3'] });
  await waitFor(() => views.at(-1)?.instruments?.lcd);
  assert.deepEqual(views.at(-1).volumeKeys, { up: 'face.south' }); assert.deepEqual(views.at(-1).instruments, { lcd: ['LAP 2/3'] });
  const patch = { surface: 'duel', parts: { screen: { text: 'NOW' } }, keys: { jump: { selected: true } } };
  assert.deepEqual(mergeSurfacePatch(duel({ up: 'jump', down: 'dash' }), patch).volumeKeys, { up: 'jump', down: 'dash' });
  host.setView(id, duel({ up: 'jump', down: 'dash' })); assert.equal(host.patchSurface(id, patch), true);
  await waitFor(() => views.at(-1)?.surface?.root.children[0].text === 'NOW');
  assert.deepEqual(views.at(-1).volumeKeys, { up: 'jump', down: 'dash' });

  const room = new RelayRoom({ room: 'VOL001', joinURL: 'https://example.test/join', hostToken: 't'.repeat(32), endpoint: 'wss://example.test/ws' }, class {}, { peer: false, localControllers: false, game: { name: 'Duel' } }), sent = [];
  t.after(() => room.close());
  room.session.command = (command, payload) => { sent.push(structuredClone(payload.view)); return true; };
  room.session.emit('state', { room: { players: [{ id: 'p1', name: 'Ada', connected: true }] } });
  room.view('p1', gamepad({ volumeKeys: { up: 'shoulder.left', down: 'trigger.left' } })); room.instruments('p1', { rpm: .5 });
  await waitFor(() => sent.at(-1)?.instruments);
  assert.deepEqual(sent.at(-1).volumeKeys, { up: 'shoulder.left', down: 'trigger.left' });
  room.view('p1', duel({ up: 'dash' })); await waitFor(() => sent.at(-1)?.kind === 'surface');
  assert.deepEqual(sent.at(-1).volumeKeys, { up: 'dash' });
  // An app that does not draw surfaces gets its older view, without names that mean nothing there.
  assert.ok(!('volumeKeys' in viewFor({ ...duel({ up: 'jump' }), legacy: { kind: 'gamepad' } }, { platform: 'ios', version: '0.9.0' })));
});

test('a game can ask whether a phone has them, when it joins and at any time after', async t => {
  const host = await direct(t), joins = [], records = [];
  host.on('join', join => joins.push(join));
  const players = trackPlayers(host, { joined: player => records.push(hasVolumeKeys(player)) }); t.after(() => players.close());
  const room = new RelayRoom(host.credentials(), WebSocket, { peer: false, localControllers: false }), roomJoins = [];
  room.on('join', join => roomJoins.push(join)); t.after(() => room.close()); await room.session.connect();
  const android = phoneOf(t, host, { name: 'Ada', app: { platform: 'android', version: '1.30.0' }, capabilities: ['input.touch', 'input.volume-keys'] }); await android.connect();
  const iphone = phoneOf(t, host, { name: 'Bo', app: { platform: 'ios', version: '1.30.0' }, capabilities: ['input.touch'] }); await iphone.connect();
  assert.deepEqual(joins.map(hasVolumeKeys), [true, false]); assert.deepEqual(records, [true, false]);
  await waitFor(() => roomJoins.length === 2);
  assert.deepEqual(roomJoins.map(hasVolumeKeys), [true, false]);
  for (const seats of [host.players, room.players, players]) { assert.equal(hasVolumeKeys(seats.get(android.playerId)), true); assert.equal(hasVolumeKeys(seats.get(iphone.playerId)), false); }
  // Phones do not hear about each other's.
  let state; android.on('state', frame => { state = frame; }); host.broadcast(); await waitFor(() => state);
  assert.ok(state.room.players.every(player => !('capabilities' in player)));
  // A gamepad at the computer, an older relay that does not say, and nobody at all have none.
  for (const player of [undefined, null, {}, { capabilities: null }, { capabilities: 'input.volume-keys' }, { source: 'gamepad' }]) assert.equal(hasVolumeKeys(player), false);
});

const chrome = await findChrome();
test('a browser never says it has them, and draws a view that names them as before', { skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 60000 }, async t => {
  const host = await direct(t), joins = [], inputs = [], events = [];
  host.on('join', join => joins.push(join)); host.on('input', ({ input }) => inputs.push(input)); host.on('event', event => events.push(event.event));
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { width: 844, height: 390, orientation: 'landscape', name: 'Ada' }), { playerId } = await phone.ready();
    assert.ok(joins[0].capabilities.length > 0); assert.equal(hasVolumeKeys(joins[0]), false);
    host.setView(playerId, gamepad({ volumeKeys: { up: 'face.south', down: 'face.east' } })); await phone.viewsSettled();
    await phone.press('face.south'); await waitFor(() => inputs.at(-1)?.buttons[0] === 1); await phone.release(); await waitFor(() => inputs.at(-1)?.buttons[0] === 0);
    host.setView(playerId, duel({ up: 'jump', down: 'dash' })); await phone.viewsSettled();
    await phone.tap('jump'); await waitFor(() => events.includes('jump'));
    // The keys of a keyboard change nothing but the volume here.
    for (const key of ['AudioVolumeUp', 'AudioVolumeDown']) await phone.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code: key });
    assert.deepEqual(events.filter(event => event === 'jump' || event === 'dash'), ['jump']);
    assert.deepEqual(phone.errors(), []);
  });
});
