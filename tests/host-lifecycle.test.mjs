// Player lifecycle on the developer-hosted ControllerHost: join (new or resumed), leave,
// removed (by the game or expired) and invitation, plus what a late game engine is told.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";

async function setup(t, options = {}) {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, ...options });
  t.after(async () => {
    await host.close();
    await new Promise((r) => server.close(r));
  });
  return host;
}
async function phone(t, url, options = {}) {
  const session = Session.fromQR(url, { WebSocketImpl: WebSocket, reconnect: false, ...options });
  t.after(() => session.close());
  await session.connect();
  return session;
}
async function engine(t, host) {
  const c = host.credentials();
  const session = new Session({ endpoint: c.endpoint, room: c.room, token: c.hostToken, role: "host", WebSocketImpl: WebSocket, reconnect: false });
  const inputs = [];
  session.on("device-input", (f) => inputs.push(f.playerId));
  t.after(() => session.close());
  await session.connect();
  return { session, inputs };
}
const next = (emitter, type, filter = () => true) =>
  new Promise((resolve) => {
    const on = (value) => {
      if (!filter(value)) return;
      emitter.off?.(type, on);
      resolve(value);
    };
    emitter.on(type, on);
  });
const tick = (ms = 60) => new Promise((r) => setTimeout(r, ms));

test("join comes once the phone is seated, so a view set in the listener reaches it", async (t) => {
  const host = await setup(t);
  const joins = [], connected = [];
  host.on("join", (f) => {
    joins.push(f);
    host.setView(f.playerId, { kind: "secret-role", role: "pilot" });
    host.rumble(f.playerId, { low: 0.4, high: 0.2, durationMs: 80 });
  });
  host.on("connected", (f) => connected.push(f));
  const url = host.credentials().joinURL;
  const session = Session.fromQR(url, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => session.close());
  const view = next(session, "view", (f) => f.view?.role === "pilot");
  const feedback = next(session, "feedback");
  await session.connect();
  assert.equal((await view).view.role, "pilot");
  assert.equal((await feedback).mode, "rumble");
  assert.equal(joins.length, 1);
  assert.deepEqual({ ...joins[0], app: undefined }, { playerId: session.playerId, name: joins[0].name, capabilities: joins[0].capabilities, app: undefined, motionRevision: 1, resumed: false });
  assert.equal(connected.length, 1, "the older connected event still fires for a new seat");
});

test("a phone that drops keeps its seat: leave, then join with resumed on its return", async (t) => {
  const host = await setup(t);
  const events = [];
  for (const type of ["join", "leave", "removed", "connected", "disconnected"]) host.on(type, (f) => events.push([type, f.playerId, f.resumed ?? f.reason ?? null]));
  const url = host.credentials().joinURL;
  const session = await phone(t, url, { reconnect: true });
  const id = session.playerId;
  await tick();
  const back = next(host, "join", (f) => f.resumed);
  host.players.get(id).socket.terminate(); // the network drops; the phone reconnects with its ticket
  const resumed = await back;
  assert.equal(resumed.playerId, id);
  assert.equal(host.players.size, 1, "no second seat");
  assert.deepEqual(events.map((e) => e[0]), ["join", "connected", "leave", "disconnected", "join"]);
  assert.equal(events.at(-1)[2], true);
});

test("a game engine that connects late is told only about phones connected now", async (t) => {
  const host = await setup(t);
  const url = host.credentials().joinURL;
  const here = await phone(t, url, { name: "Here" });
  const away = await phone(t, url, { name: "Away" });
  const left = next(host, "leave");
  away.close();
  assert.equal((await left).playerId, away.playerId);
  assert.equal(host.players.size, 2, "the offline phone's seat is kept for its return");
  const { inputs } = await engine(t, host);
  await tick(120);
  assert.deepEqual([...new Set(inputs)], [here.playerId], "no phantom player for the offline seat");
});

test("remove: engines hear the phone leave, the game gets removed and a new invitation", async (t) => {
  const host = await setup(t);
  const oldURL = host.credentials().joinURL;
  const { session: eng } = await engine(t, host);
  const target = await phone(t, oldURL);
  await tick();
  const left = next(eng, "device-left");
  const token = next(eng, "join-token");
  const removed = next(host, "removed");
  const invitation = next(host, "invitation");
  host.remove(target.playerId);
  assert.equal((await left).playerId, target.playerId);
  assert.deepEqual(await removed, { playerId: target.playerId, name: target.name || (await removed).name, reason: "removed" });
  const { joinURL } = await invitation;
  assert.notEqual(joinURL, oldURL);
  assert.equal(joinURL, host.credentials().joinURL);
  assert.equal((await token).joinURL, joinURL);
  // The old link no longer seats anyone; the new one does.
  const stale = Session.fromQR(oldURL, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => stale.close());
  await assert.rejects(stale.connect());
  const fresh = await phone(t, joinURL);
  assert.ok(fresh.playerId);
});

test("a seat kept for an offline phone expires after five minutes with removed (expired)", async (t) => {
  let clock = Date.now();
  const host = await setup(t, { now: () => clock });
  const away = await phone(t, host.credentials().joinURL);
  const id = away.playerId;
  const left = next(host, "leave");
  away.close();
  await left;
  const removed = [];
  host.on("removed", (f) => removed.push(f));
  clock += 299000;
  host.sweep();
  assert.equal(removed.length, 0, "still within its five minutes");
  clock += 2000;
  host.sweep();
  assert.deepEqual(removed, [{ playerId: id, name: removed[0]?.name, reason: "expired" }]);
  assert.equal(host.players.size, 0);
});

test("relay rooms report the same lifecycle: join (resumed), leave, removed", async () => {
  const { RelayRoom } = await import("../src/relay-host.mjs");
  const room = new RelayRoom({ room: "ROOM01", joinURL: "https://example.test/join", hostToken: "t".repeat(32), endpoint: "wss://example.test/ws" }, class {}, { peer: false, localControllers: false });
  clearInterval(room.sweep);
  const events = [];
  for (const type of ["join", "leave", "removed"]) room.on(type, (f) => events.push([type, f.playerId, f.resumed ?? f.reason ?? null]));
  const roster = (players) => room.session.emit("state", { room: { players } });
  roster([{ id: "p1", name: "Ann", connected: true }, { id: "p2", name: "Bo", connected: true }]);
  roster([{ id: "p1", name: "Ann", connected: false }, { id: "p2", name: "Bo", connected: true }]);
  roster([{ id: "p1", name: "Ann", connected: true }, { id: "p2", name: "Bo", connected: true }]);
  room.session.command = () => {};
  room.remove("p2");
  assert.deepEqual(events.at(-1), ["leave", "p2", null]);
  roster([{ id: "p1", name: "Ann", connected: false }]);
  roster([]);
  assert.deepEqual(events, [
    ["join", "p1", false], ["join", "p2", false],
    ["leave", "p1", null],
    ["join", "p1", true],
    ["leave", "p2", null],
    ["leave", "p1", null], ["removed", "p2", "removed"],
    ["removed", "p1", "expired"],
  ]);
});

test("feedback calls say whether they reached a phone, and results arrive as feedback-result", async (t) => {
  const host = await setup(t);
  const session = await phone(t, host.credentials().joinURL);
  const results = [];
  host.on("feedback-result", (f) => results.push(f));
  const got = next(session, "feedback");
  assert.equal(host.rumble(session.playerId, { low: 0.5, high: 0.2, durationMs: 60, id: "hit-1" }), true);
  assert.equal((await got).id, "hit-1");
  assert.equal(host.playFeedback("p99", "ui.confirm"), false, "unknown seat");
  // The phone's answer (the browser controller sends this after rendering a cue with an id).
  const answered = next(host, "feedback-result");
  session.event("feedback-result", { id: "hit-1", status: "fallback" });
  assert.deepEqual(await answered, { playerId: session.playerId, id: "hit-1", status: "fallback" });
  session.event("feedback-result", { id: "hit-1", status: "exploded" });
  await tick();
  assert.equal(results.length, 1, "unknown statuses are only plain events");
  const left = next(host, "leave");
  session.close();
  await left;
  assert.equal(host.rumble(session.playerId, { low: 0.5, high: 0.2, durationMs: 60 }), false, "offline seat");
});

test("a phone resuming over its own live connection never left: no join, no leave", async (t) => {
  const host = await setup(t);
  const events = [];
  for (const type of ["join", "leave", "removed"]) host.on(type, (f) => events.push(type));
  const first = await phone(t, host.credentials().joinURL);
  await tick();
  const ticket = first.resume;
  // A reload: a second connection with the same ticket while the first is still open.
  const second = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, resume: ticket });
  t.after(() => second.close());
  await second.connect();
  await tick(120);
  assert.equal(second.playerId, first.playerId);
  assert.deepEqual(events, ["join"], "only the first join; the swap is silent");
});

test("removing a connected phone: leave, then removed, then the new invitation", async (t) => {
  const host = await setup(t);
  const events = [];
  for (const type of ["leave", "disconnected", "removed", "invitation"]) host.on(type, (f) => events.push(type));
  const target = await phone(t, host.credentials().joinURL);
  await tick();
  host.remove(target.playerId);
  assert.deepEqual(events, ["leave", "disconnected", "removed", "invitation"]);
});

test("removing an offline seat sends engines no input; a throwing listener cannot stop the rotation", async (t) => {
  const host = await setup(t);
  const oldURL = host.credentials().joinURL;
  const away = await phone(t, oldURL);
  const left = next(host, "leave");
  away.close();
  await left;
  const { session: eng, inputs } = await engine(t, host);
  await tick();
  inputs.length = 0;
  const states = [];
  eng.on("state", (f) => states.push(f.room.players.length));
  const errors = [];
  host.on("error", (e) => errors.push(e.message));
  host.on("removed", () => { throw Error("removed-listener-bug"); });
  host.remove(away.playerId);
  await tick(120);
  assert.deepEqual(inputs, [], "no device-input for the offline seat");
  assert.notEqual(host.credentials().joinURL, oldURL, "the join link still rotated");
  assert.equal(states.at(-1), 0, "the roster still went out");
  assert.deepEqual(errors, ["removed-listener-bug"]);
});

test("the sweep finishes every expiry and the roster even when a removed listener throws", async (t) => {
  let clock = Date.now();
  const host = await setup(t, { now: () => clock });
  const a = await phone(t, host.credentials().joinURL), b = await phone(t, host.credentials().joinURL);
  const both = Promise.all([next(host, "leave", (f) => f.playerId === a.playerId), next(host, "leave", (f) => f.playerId === b.playerId)]);
  a.close(); b.close();
  await both;
  const removed = [];
  host.on("error", () => {});
  host.on("removed", (f) => { removed.push(f.playerId); throw Error("bug"); });
  clock += 301000;
  host.sweep();
  assert.equal(host.players.size, 0);
  assert.deepEqual(removed.sort(), [a.playerId, b.playerId].sort(), "both seats announced despite the throw");
});

test("a game host's invalid command gets an error but keeps its connection", async (t) => {
  const host = await setup(t);
  const target = await phone(t, host.credentials().joinURL);
  const { session: eng } = await engine(t, host);
  const errors = [];
  eng.on("error", (f) => errors.push(f.code));
  const invalid = { playerId: target.playerId, patch: { rpm: 7 } };
  assert.throws(() => eng.command("instruments", invalid), { code: "invalid_instruments" });
  // A raw engine must receive the same error without being disconnected.
  eng.socket.send(JSON.stringify({ v: 1, type: "command", command: "instruments", payload: invalid }));
  await tick(120);
  assert.deepEqual(errors, ["invalid_instruments"]);
  // Still connected: the next command works.
  const view = next(target, "view", (f) => f.view?.title === "Still here");
  eng.command("view", { playerId: target.playerId, view: { kind: "gamepad", title: "Still here" } });
  assert.equal((await view).view.title, "Still here");
});

test("after the game reconnects to the relay, saved views go only to seats still in the roster", async () => {
  const { RelayRoom } = await import("../src/relay-host.mjs");
  const room = new RelayRoom({ room: "ROOM02", joinURL: "https://example.test/join", hostToken: "t".repeat(32), endpoint: "wss://example.test/ws" }, class {}, { peer: false, localControllers: false });
  clearInterval(room.sweep);
  const sent = [];
  room.session.command = (name, body) => sent.push([name, body.playerId]);
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Ann", connected: true }, { id: "p2", name: "Bo", connected: true }] } });
  room.view("p1", { kind: "waiting", title: "One" });
  room.view("p2", { kind: "waiting", title: "Two" });
  sent.length = 0;
  room.session.emit("welcome", {});
  assert.deepEqual(sent, [], "nothing is replayed before the roster");
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Ann", connected: false }] } });
  assert.deepEqual(sent, [["view", "p1"]], "only the seat that still exists");
  assert.equal(room.views.has("p2"), false);
});
