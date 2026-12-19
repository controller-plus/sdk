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
