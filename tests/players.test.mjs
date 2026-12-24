// trackPlayers keeps one record per seat through joins, returns, removals and a room's own
// reconnects, on a relay room and on a ControllerHost alike.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { trackPlayers, NEUTRAL, RelayRoom } from "../src/relay-host.mjs";
import { trackPlayers as fromRoot } from "../src/index.mjs";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";

const pushed = (x) => { const input = NEUTRAL(); input.axes[0] = x; return input; };
const tick = (ms = 30) => new Promise((resolve) => setTimeout(resolve, ms));

test("the helper is the same from relay-host and the package root", () => {
  assert.equal(fromRoot, trackPlayers);
});

test("a relay room: new seats, input, a phone away and back with its game state, removal, the page's own reconnect", () => {
  const room = new RelayRoom({ room: "ROOM01", joinURL: "https://example.test/join", hostToken: "t".repeat(32), endpoint: "wss://example.test/ws" }, class {}, { peer: false, localControllers: false });
  clearInterval(room.sweep);
  room.session.command = () => {};
  const roster = (players) => room.session.emit("state", { room: { players } });
  const joins = [], rosters = [], onlines = [];
  let made = 0;
  const players = trackPlayers(room, {
    create: () => ({ x: 80 + 70 * made++, score: 0 }),
    joined: (p, { resumed }) => joins.push([p.id, resumed]),
    changed: (all) => { rosters.push([...all.values()].map((p) => p.id + (p.connected ? "" : " (away)")).join(", ")); onlines.push(all.online); },
  });
  assert.deepEqual(rosters, [""], "an empty roster to start");
  assert.deepEqual(onlines, [true], "online is known from the first call, before trackPlayers returns");

  roster([{ id: "p1", name: "Ann", connected: true }, { id: "p2", name: "Bo", connected: true }]);
  assert.deepEqual(joins, [["p1", false], ["p2", false]]);
  assert.deepEqual([...players.values()].map((p) => [p.id, p.name, p.x, p.connected]), [["p1", "Ann", 80, true], ["p2", "Bo", 150, true]]);
  // The same roster again (a room's state arrives many times a second) changes nothing.
  const shown = rosters.length;
  roster([{ id: "p1", name: "Ann", connected: true }, { id: "p2", name: "Bo", connected: true }]);
  assert.equal(rosters.length, shown);

  room.session.emit("device-input", { playerId: "p1", input: pushed(1) });
  assert.equal(players.get("p1").input.axes[0], 1);
  players.get("p1").score = 30;

  // Ann's phone drops out: her input goes neutral and her seat (and score) stay.
  roster([{ id: "p1", name: "Ann", connected: false }, { id: "p2", name: "Bo", connected: true }]);
  assert.equal(players.get("p1").connected, false);
  assert.deepEqual(players.get("p1").input, NEUTRAL());
  assert.equal(rosters.at(-1), "p1 (away), p2");
  // Input from a seat that is away is not taken.
  room.session.emit("device-input", { playerId: "p1", input: pushed(1) });
  assert.equal(players.get("p1").input.axes[0], 0);

  // She comes back: the same record, her score kept, joined with resumed.
  roster([{ id: "p1", name: "Ann", connected: true }, { id: "p2", name: "Bo", connected: true }]);
  assert.deepEqual(joins.at(-1), ["p1", true]);
  assert.equal(players.get("p1").score, 30);
  assert.equal(players.get("p1").x, 80);

  // The page's own connection to the relay drops: nobody's input counts until it returns.
  room.session.emit("device-input", { playerId: "p2", input: pushed(-1) });
  room.session.emit("disconnected", {});
  assert.ok([...players.values()].every((p) => !p.connected && p.input.axes[0] === 0));
  assert.equal(players.online, false);
  // It returns to a roster where Bo's seat expired meanwhile.
  roster([{ id: "p1", name: "Ann", connected: true }]);
  assert.deepEqual([...players.keys()], ["p1"]);
  assert.equal(players.get("p1").connected, true);
  assert.equal(players.online, true);

  // The game removes Ann.
  room.remove("p1");
  roster([]);
  assert.equal(players.size, 0);
  assert.equal(rosters.at(-1), "");

  // Closed: nothing more is tracked.
  players.close();
  roster([{ id: "p3", name: "Cy", connected: true }]);
  assert.equal(players.size, 0);
  room.close();
});

async function setup(t) {
  const server = http.createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); await new Promise((resolve) => server.close(resolve)); });
  return host;
}
async function phone(t, url, options = {}) {
  const session = Session.fromQR(url, { WebSocketImpl: WebSocket, reconnect: false, ...options });
  t.after(() => session.close());
  await session.connect();
  return session;
}

test("a ControllerHost: a phone joins, plays, leaves and returns to the same record; removal ends it", async (t) => {
  const host = await setup(t);
  const joins = [];
  const players = trackPlayers(host, { create: () => ({ laps: 0 }), joined: (_, { resumed }) => joins.push(resumed) });
  t.after(() => players.close());
  const first = await phone(t, host.credentials().joinURL, { name: "Dee" });
  await tick();
  const id = first.playerId;
  assert.deepEqual(joins, [false]);
  assert.equal(players.get(id).name, "Dee");
  assert.equal(players.online, true);
  assert.equal(players.get(id).connected, true);

  first.input(pushed(.5), true);
  await tick(60);
  assert.ok(Math.abs(players.get(id).input.axes[0] - .5) < .01, "the wire's 8-bit stick value");
  players.get(id).laps = 2;

  const ticket = first.resume;
  first.close();
  await tick(80);
  assert.equal(players.get(id).connected, false);
  assert.deepEqual(players.get(id).input, NEUTRAL());

  const second = await phone(t, host.credentials().joinURL, { name: "Dee", resume: ticket });
  await tick(80);
  assert.equal(second.playerId, id);
  assert.deepEqual(joins, [false, true]);
  assert.equal(players.get(id).laps, 2, "the game's fields stay through a return");
  assert.equal(players.get(id).connected, true);

  host.remove(id);
  await tick(80);
  assert.equal(players.has(id), false);
});

test("remove releases a held phone immediately and keeps its record until the relay confirms", t => {
  const room = new RelayRoom({ room: "DEMO", endpoint: "wss://example.test/ws" }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  const requests = [], events = [], changes = [];
  room.session.command = (type, data) => { if (type === "remove") requests.push(data.playerId); return false; };
  const players = trackPlayers(room, { changed: all => changes.push([...all.values()].filter(p => p.connected).map(p => p.id)) });
  t.after(() => players.close());
  const roster = (...ids) => room.session.emit("state", { room: { players: ids.map(id => ({ id, name: id, connected: true })) } });
  const press = id => room.session.emit("device-input", { playerId: id, input: { ...pushed(1), buttons: [1, ...Array(15).fill(0)] } });
  for (const name of ["leave", "disconnect", "removed"]) room.on(name, e => events.push([name, e.playerId, e.reason]));
  roster("p1", "p2");
  press("p1"); press("p2");
  const record = players.get("p1");
  assert.equal(record.input.buttons[0], 1);
  assert.equal(record.input.axes[0], 1);
  room.remove("p1");
  assert.equal(room.players.get("p1").lifecycle, "removal-pending");
  assert.equal(room.players.get("p1").connected, false);
  assert.equal(record.connected, false);
  assert.deepEqual(record.input, NEUTRAL());
  assert.deepEqual(changes.at(-1), ["p2"]);
  assert.equal(players.get("p2").input.buttons[0], 1);
  assert.deepEqual(requests, ["p1"]);
  assert.deepEqual(events, [["leave", "p1", undefined]]);
  const late = trackPlayers(room);
  t.after(() => late.close());
  assert.equal(late.get("p1").connected, false);
  room.remove("p1");
  roster("p1", "p2");
  press("p1");
  assert.equal(players.get("p1"), record);
  assert.equal(record.connected, false);
  assert.deepEqual(record.input, NEUTRAL());
  assert.equal(late.get("p1").connected, false);
  room.session.emit("device-left", { playerId: "p1", reason: "removed" });
  roster("p2");
  assert.equal(players.has("p1"), false);
  assert.deepEqual(events, [["leave", "p1", undefined], ["removed", "p1", "removed"]]);
});

test("a leave listener cannot prevent the removal request or re-seat its own player", t => {
  const room = new RelayRoom({ room: "DEMO", endpoint: "wss://example.test/ws" }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  let requested = 0;
  room.session.command = type => { if (type === "remove") requested++; return true; };
  const player = { id: "p1", name: "Jo", connected: true };
  const roster = () => room.session.emit("state", { room: { players: [player] } });
  roster();
  room.on("leave", ({ playerId }) => {
    roster();
    room.remove(playerId);
    throw Error("listener failure");
  });
  const players = trackPlayers(room);
  t.after(() => players.close());
  assert.throws(() => room.remove("p1"), AggregateError);
  assert.equal(requested, 1);
  assert.equal(players.get("p1").connected, false);
  assert.deepEqual(players.get("p1").input, NEUTRAL());
});
