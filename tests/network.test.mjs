import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { Session } from "../src/client.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { ControllerHost } from "../adapters/node-host.mjs";
import { validateConnectionReport } from "../src/protocol.mjs";
import { ConnectionUpdates } from "../src/player-connection.mjs";
import { waitFor } from "../testing/index.mjs";

test("connection reports bound diagnostics and discard extra phone fields", () => {
  const report = { route: "peer", network: "wifi", pingMs: 14 };
  assert.deepEqual(validateConnectionReport({ ...report, state: "admin", address: "private" }), report);
  assert.deepEqual(validateConnectionReport({}), { route: "unknown", network: "unknown", pingMs: null });
  for (const bad of [null, [], { ...report, route: "fast" }, { ...report, network: "5g" },
    { ...report, pingMs: -1 }, { ...report, pingMs: 1.5 }, { ...report, pingMs: 65535 }, { ...report, pingMs: NaN }])
    assert.throws(() => validateConnectionReport(bad), { code: "invalid_connection_info" });
});

test("connection bursts coalesce, deliver their last value, and cancel on a seat change", () => {
  let now = 0, pending;
  const events = [];
  const q = new ConnectionUpdates((id, value) => events.push([id, value.pingMs]), {
    now: () => now, later: fn => (pending = fn), cancel: () => { pending = null; },
  });
  q.update("p1", { pingMs: 30 });
  for (let i = 1; i < 100; i++) { now = i; q.update("p1", { pingMs: i }); }
  assert.deepEqual(events, [["p1", 30]]);
  now = 2000; pending();
  assert.deepEqual(events, [["p1", 30], ["p1", 99]]);
  q.update("p1", { pingMs: 50 });
  q.update("p1", { pingMs: null }, true);
  assert.equal(pending, null);
  assert.deepEqual(events.at(-1), ["p1", null]);
  q.close();
});

async function fixture(t, options = {}) {
  const server = http.createServer();
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, ...options });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  return host;
}
async function phone(t, host, options = {}) {
  const p = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false, ...options });
  t.after(() => p.close()); await p.connect(); return p;
}

test("both game APIs see rounded ping and the latest network with bounded events", async t => {
  const host = await fixture(t), c = host.credentials();
  const room = new RelayRoom(c, WebSocket, { peer: false, localControllers: false });
  t.after(() => room.close()); await room.session.connect();
  const events = [], roomEvents = [];
  host.on("player-connection", e => events.push(e)); room.on("player-connection", e => roomEvents.push(e));
  const p = await phone(t, host);
  await waitFor(() => p.metrics.roundTripMs !== null);
  clearInterval(p.pingTimer);
  p.setNetwork("cellular");
  p.updateConnection({ state: "connected", roundTripMs: 87.6 });
  p.setNetwork("wifi"); p.updateConnection({ state: "connected", roundTripMs: 12.2 });
  await waitFor(() => host.players.get(p.playerId).connection.pingMs === 12 && room.players.get(p.playerId)?.connection.pingMs === 12);
  assert.equal(host.players.get(p.playerId).connection.network, "wifi");
  await waitFor(() => roomEvents.some(e => e.connection.pingMs === 12));
  assert.ok(events.length <= 3); assert.ok(roomEvents.length <= 3);
  assert.deepEqual(room.players.get(p.playerId).connection, host.players.get(p.playerId).connection);
  // Report-only clients need not send a second, legacy status.network field to clear a warning.
  for (const network of ["cellular", "unknown"]) {
    p.send({ type: "status", connection: { route: "relay", network, pingMs: 12 } });
    await waitFor(() => host.players.get(p.playerId).connection.network === network &&
      room.players.get(p.playerId)?.connection.network === network);
  }
});

test("reserved disconnect has the host deadline; resume and expiry preserve legacy events", async t => {
  let now = Date.now();
  const host = await fixture(t, { now: () => now }), c = host.credentials();
  const room = new RelayRoom(c, WebSocket, { peer: false, localControllers: false });
  t.after(() => room.close()); await room.session.connect();
  const events = [], remote = [];
  for (const type of ["join", "leave", "disconnect", "removed"]) {
    host.on(type, value => events.push({ type, ...value }));
    room.on(type, value => remote.push({ type, ...value }));
  }
  const p = await phone(t, host), id = p.playerId;
  await waitFor(() => room.players.has(id));
  p.socket.close();
  await waitFor(() => remote.some(e => e.type === "disconnect"));
  assert.equal(events.find(e => e.type === "disconnect").reservedUntil, now + 300000);
  assert.equal(room.players.get(id).reservedUntil, now + 300000);
  assert.equal(host.players.get(id).connection.state, "reconnecting");
  assert.equal(events.filter(e => e.type === "removed").length, 0);
  await p.connect(); await waitFor(() => remote.filter(e => e.type === "join").length === 2);
  assert.equal(p.playerId, id);
  assert.equal(remote.filter(e => e.type === "join").at(-1).resumed, true);
  assert.equal(room.players.get(id).reservedUntil, null);
  assert.equal(host.players.get(id).reservedUntil, null);
  p.socket.close(); await waitFor(() => events.filter(e => e.type === "disconnect").length === 2);
  now += 300001; host.sweep();
  await waitFor(() => remote.some(e => e.type === "removed"));
  assert.equal(events.at(-1).reason, "expired"); assert.equal(room.players.has(id), false);
});

test("an external removal of an offline seat is final and keeps its reason", async t => {
  const host = await fixture(t), room = new RelayRoom(host.credentials(), WebSocket, { peer: false, localControllers: false });
  t.after(() => room.close()); await room.session.connect();
  const p = await phone(t, host), removed = [], disconnects = [];
  room.on('removed', f => removed.push(f)); room.on('disconnect', f => disconnects.push(f));
  await waitFor(() => room.players.has(p.playerId));
  p.socket.close(); await waitFor(() => disconnects.length === 1);
  host.remove(p.playerId);
  await waitFor(() => removed.length === 1);
  assert.equal(removed[0].reason, 'removed'); assert.equal(disconnects.length, 1);
});

for (const [hostNew, phoneNew] of [[true, false], [false, true]]) test(`connection reports are negotiated: host=${hostNew}, phone=${phoneNew}`, async t => {
  const host = await fixture(t, { ...(hostNew ? {} : { features: [] }) });
  const p = await phone(t, host, { ...(phoneNew ? {} : { features: [] }) });
  const frames = [], send = p.socket.send.bind(p.socket);
  p.socket.send = raw => { if (typeof raw === "string") frames.push(JSON.parse(raw)); send(raw); };
  p.updateConnection({ state: "connected", roundTripMs: 16 });
  p.setNetwork("cellular");
  await new Promise(resolve => setTimeout(resolve, 2100));
  assert.equal(frames.some(f => f.connection), false);
  assert.equal(p.ready, true);
  assert.equal(host.players.get(p.playerId).connection.pingMs, null);
});

test("an older relay keeps an honest unknown deadline and clears held input on disconnect", t => {
  const room = new RelayRoom({ room: "NET001", endpoint: "ws://localhost/ws", hostToken: "example", joinURL: "http://localhost/join" }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true }] } });
  const disconnects = [], input = [];
  room.on("disconnect", e => disconnects.push(e)); room.on("input", e => input.push(e.input));
  room.session.emit("device-left", { playerId: "p1" });
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: false }] } });
  assert.equal(disconnects.length, 1); assert.equal(disconnects[0].reservedUntil, null);
  assert.ok(input.at(-1).buttons.every(v => v === 0));
  assert.equal(room.players.get("p1").connection.route, "unknown");
});

test("path checks react to online, foreground and periodic fallback without a network API", async t => {
  const saved = new Map(['navigator', 'document', 'addEventListener', 'removeEventListener'].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const windowEvents = new EventTarget(), documentEvents = new EventTarget();
  documentEvents.visibilityState = 'visible'; documentEvents.hidden = false;
  Object.defineProperties(globalThis, {
    navigator: { configurable: true, value: {} }, document: { configurable: true, value: documentEvents },
    addEventListener: { configurable: true, value: windowEvents.addEventListener.bind(windowEvents) },
    removeEventListener: { configurable: true, value: windowEvents.removeEventListener.bind(windowEvents) },
  });
  t.after(() => { for (const [key, descriptor] of saved) { if (descriptor) Object.defineProperty(globalThis, key, descriptor); else delete globalThis[key]; } });
  const host = await fixture(t);
  const p = await phone(t, host, { pathCheckIntervalMs: 20 });
  let checks = 0; p.checkPath = () => { checks++; return false; };
  windowEvents.dispatchEvent(new Event('online'));
  documentEvents.dispatchEvent(new Event('visibilitychange'));
  assert.equal(checks, 2);
  p.route = 'relay'; p.updateConnection({ state: 'connected' });
  await waitFor(() => checks > 2);
  documentEvents.hidden = true; documentEvents.visibilityState = 'hidden';
  const before = checks; await new Promise(resolve => setTimeout(resolve, 50));
  assert.equal(checks, before, 'background pages do not keep probing');
  p.close(); windowEvents.dispatchEvent(new Event('online'));
  assert.equal(checks, before, 'closing removes event listeners and timers');
});

test("a retry is bound to the current relayed phone and a capable host", async t => {
  const host = await fixture(t), room = new RelayRoom(host.credentials(), WebSocket, { peer: false, localControllers: false });
  t.after(() => room.close());
  await room.session.connect();
  const p = await phone(t, host);
  const id = p.playerId;
  await waitFor(() => room.players.has(id));
  const sent = [];
  room.session.command = (command, payload) => { sent.push({command,payload}); return true; };
  assert.equal(room.retryDirect(id), false);
  room.acceptsPeerRetry = true;
  const player = room.players.get(id);
  player.link = 6;
  player.route = "relay";
  assert.equal(room.retryDirect("missing"), false);
  assert.equal(room.retryDirect(id), true);
  for (const route of ["p2p", "lan", "local"]) {
    player.route = route;
    assert.equal(room.retryDirect(id), false);
  }
  player.route = "relay";
  player.connected = false;
  assert.equal(room.retryDirect(id), false);
  assert.deepEqual(sent, [{ command: "retry-peer", payload: { playerId: id, link: 6 }}]);
});
