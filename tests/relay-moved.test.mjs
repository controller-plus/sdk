// A relay can send a joiner to another relay (contract rule 4), and game hosts open their rooms
// on the nearest listed relay (rule 3). Sockets are in-memory stand-ins keyed by host name; the
// list and health checks answer through a fetch stand-in with set delays.
import test from "node:test";
import { getEventListeners } from "node:events";
import assert from "node:assert/strict";
import { Session } from "../src/client.mjs";
import { createRoom } from "../src/relay-host.mjs";
import { RELAY_DIRECTORY_URL, RelayDirectory, RelayChooser, memoryRelayStorage } from "../src/relays.mjs";

const EU = { id: "eu-fsn", region: "eu", name: "Europe", origin: "https://controller.plus" };
const NA = { id: "na-bhs", region: "na", name: "North America", origin: "https://na1.controller.plus" };
const AS = { id: "ap-sg", region: "asia", name: "Asia", origin: "https://sg1.controller.plus" };
const listing = (relays = [EU, NA]) => ({ v: 1, relays, default: "eu-fsn", maxAgeSeconds: 21600 });
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const TOKEN = "t".repeat(32);

/** Relays by host name: each answers a hello with a function of (socket, hello, visit). */
function network(relays) {
  const opened = [], visits = new Map();
  class RelaySocket {
    readyState = 0;
    listeners = new Map();
    constructor(url) {
      this.url = url;
      this.host = new URL(url).host;
      opened.push(url);
      queueMicrotask(() => {
        if (!relays[this.host]) { this.readyState = 3; this.emit("error", {}); this.emit("close", { code: 1006, reason: "" }); return; }
        this.readyState = 1;
        this.emit("open", {});
      });
    }
    addEventListener(type, fn) { this.listeners.set(type, [...(this.listeners.get(type) || []), fn]); }
    emit(type, value) { for (const fn of this.listeners.get(type) || []) fn(value); }
    send(raw) {
      if (typeof raw !== "string") return;
      const f = JSON.parse(raw);
      if (f.type !== "hello") return;
      const visit = (visits.get(this.host) || 0) + 1;
      visits.set(this.host, visit);
      queueMicrotask(() => relays[this.host](this, f, visit));
    }
    frame(f) { if (this.readyState === 1) this.emit("message", { data: JSON.stringify(f) }); }
    // The relay ends the socket.
    drop(code = 1006, reason = "") { if (this.readyState === 3) return; this.readyState = 3; this.emit("close", { code, reason }); }
    close(code = 1000, reason = "") { if (this.readyState >= 2) return; this.readyState = 2; queueMicrotask(() => { this.readyState = 3; this.emit("close", { code, reason }); }); }
  }
  return { RelaySocket, opened };
}
const welcome = (ws, hello) => ws.frame({ v: 1, type: "welcome", role: hello.role, room: hello.room, playerId: "p1", resume: "r".repeat(32), connection: { route: "relay" } });
// The room lives elsewhere: say so, then end the socket as a relay that does not hold it does.
const movedTo = origin => ws => { ws.frame({ v: 1, type: "relay-moved", origin }); setTimeout(() => ws.drop(4003, "Unknown session"), 30); };

function listed(relays = [EU, NA]) {
  const calls = [];
  const fetchImpl = async url => {
    calls.push(String(url));
    if (String(url) !== RELAY_DIRECTORY_URL) throw new TypeError("fetch failed");
    return new Response(JSON.stringify(listing(relays)), { status: 200 });
  };
  return { directory: new RelayDirectory({ fetchImpl, storage: memoryRelayStorage() }), calls };
}
function phone(net, directory, endpoint = "wss://controller.plus/relay/ws", options = {}) {
  const session = new Session({ endpoint, room: "ABCD", token: TOKEN, WebSocketImpl: net.RelaySocket, peer: false,
    relayMove: origin => directory.trust(origin), ...options });
  const events = [];
  for (const type of ["relay-moved", "disconnected", "welcome"]) session.on(type, value => events.push({ type, ...value }));
  return { session, events };
}

test("a phone follows a move once to a relay controller.plus lists", async t => {
  const net = network({ "controller.plus": movedTo(NA.origin), "na1.controller.plus": welcome });
  const { directory, calls } = listed();
  const { session, events } = phone(net, directory);
  t.after(() => session.close());
  const frame = await session.connect();
  assert.equal(frame.type, "welcome");
  assert.equal(session.endpoint, "wss://na1.controller.plus/relay/ws");
  assert.deepEqual(net.opened, ["wss://controller.plus/relay/ws", "wss://na1.controller.plus/relay/ws"]);
  assert.deepEqual(events.find(e => e.type === "relay-moved"), { type: "relay-moved", origin: NA.origin, endpoint: "wss://na1.controller.plus/relay/ws", previous: "wss://controller.plus/relay/ws" });
  assert.equal(calls.length, 1, "the list was fetched at once for the unknown relay");
  assert.equal(session.metrics.peer, "na1.controller.plus");
  assert.ok(!events.some(e => e.type === "disconnected"), "a followed move is not a disconnection");
});

test("a move to a relay controller.plus does not list fails as a relay without the room does", async t => {
  const net = network({ "controller.plus": movedTo("https://evil.example"), "evil.example": welcome });
  const { directory, calls } = listed();
  const { session, events } = phone(net, directory);
  t.after(() => session.close());
  await assert.rejects(session.connect(), /Connection closed before joining/);
  assert.deepEqual(net.opened, ["wss://controller.plus/relay/ws"], "never connected to it");
  assert.equal(calls.length, 1, "checked against a fresh list first");
  assert.deepEqual(events.filter(e => e.type === "disconnected").map(e => [e.code, e.reason]), [[4003, "Unknown session"]]);
  assert.equal(session.endpoint, "wss://controller.plus/relay/ws");
  assert.equal(session.reconnect, false);
  // An http relay, or one with a path, is refused without a fetch.
  for (const origin of ["http://na1.controller.plus", "https://na1.controller.plus/relay"]) {
    const other = network({ "controller.plus": movedTo(origin), "na1.controller.plus": welcome });
    const list = listed();
    const p = phone(other, list.directory);
    await assert.rejects(p.session.connect());
    p.session.close();
    assert.deepEqual(other.opened, ["wss://controller.plus/relay/ws"], origin);
    assert.equal(list.calls.length, 0, origin);
  }
});

test("at most one move per connection attempt: no loops", async t => {
  const net = network({ "controller.plus": movedTo(NA.origin), "na1.controller.plus": movedTo(AS.origin), "sg1.controller.plus": welcome });
  const { directory } = listed([EU, NA, AS]);
  const { session, events } = phone(net, directory);
  t.after(() => session.close());
  await assert.rejects(session.connect(), /Connection closed before joining/);
  assert.deepEqual(net.opened, ["wss://controller.plus/relay/ws", "wss://na1.controller.plus/relay/ws"]);
  assert.equal(events.filter(e => e.type === "relay-moved").length, 1);
  assert.deepEqual(events.filter(e => e.type === "disconnected").map(e => e.code), [4003]);
});

test("an established phone that reconnects follows a move and keeps the new relay", async t => {
  let first;
  const net = network({
    "controller.plus": (ws, hello, visit) => { if (visit === 1) { first = ws; welcome(ws, hello); } else movedTo(NA.origin)(ws); },
    "na1.controller.plus": welcome,
  });
  const { directory } = listed();
  const { session, events } = phone(net, directory);
  t.after(() => session.close());
  await session.connect();
  first.drop(1006);
  const deadline = Date.now() + 5000;
  while (!events.some(e => e.type === "welcome" && session.endpoint.includes("na1")) && Date.now() < deadline) await pause(20);
  assert.equal(session.endpoint, "wss://na1.controller.plus/relay/ws");
  assert.equal(session.ready, true);
  // The next drop goes straight back to the relay that holds the room.
  const opened = net.opened.length;
  session.socket.drop(1006);
  while (net.opened.length === opened && Date.now() < deadline + 5000) await pause(20);
  assert.equal(net.opened.at(-1), "wss://na1.controller.plus/relay/ws");
});

test("what is not a move stays as before", async t => {
  const { directory, calls } = listed();
  // Without relayMove the frame is not followed: the relay's own close decides.
  const off = network({ "controller.plus": movedTo(NA.origin), "na1.controller.plus": welcome });
  const a = phone(off, directory, undefined, { relayMove: false });
  t.after(() => a.session.close());
  await assert.rejects(a.session.connect(), /Connection closed before joining/);
  assert.deepEqual(off.opened, ["wss://controller.plus/relay/ws"]);
  // A move after the welcome is ignored.
  let socket;
  const late = network({ "controller.plus": (ws, hello) => { socket = ws; welcome(ws, hello); ws.frame({ v: 1, type: "relay-moved", origin: NA.origin }); }, "na1.controller.plus": welcome });
  const b = phone(late, directory);
  t.after(() => b.session.close());
  await b.session.connect();
  await pause(50);
  assert.deepEqual(late.opened, ["wss://controller.plus/relay/ws"]);
  assert.equal(b.session.ready, true);
  assert.equal(socket.readyState, 1);
  // A game's own server (not a relay socket) and a game host never move.
  const own = network({ "game.example": ws => { ws.frame({ v: 1, type: "relay-moved", origin: NA.origin }); setTimeout(() => ws.drop(4003, "Unknown session"), 30); } });
  const c = phone(own, directory, "wss://game.example/ws");
  t.after(() => c.session.close());
  await assert.rejects(c.session.connect());
  assert.deepEqual(own.opened, ["wss://game.example/ws"]);
  const hostNet = network({ "controller.plus": movedTo(NA.origin), "na1.controller.plus": welcome });
  const host = new Session({ endpoint: "wss://controller.plus/relay/ws", room: "ABCD", token: TOKEN, role: "host", WebSocketImpl: hostNet.RelaySocket, peer: false, relayMove: () => true });
  t.after(() => host.close());
  await assert.rejects(host.connect());
  assert.deepEqual(hostNet.opened, ["wss://controller.plus/relay/ws"]);
  assert.equal(calls.length, 0, "none of these needed the list");
});

test("a phone closed while a move is checked goes nowhere and ends as any closed phone", async t => {
  const net = network({ "controller.plus": movedTo(NA.origin), "na1.controller.plus": welcome });
  let answer;
  const checking = new Promise(resolve => { answer = resolve; });
  const { session, events } = phone(net, null, undefined, { relayMove: () => checking });
  const connecting = session.connect();
  await pause(60); // the relay has also ended its socket meanwhile
  session.close();
  answer(true);
  await assert.rejects(connecting, /Connection closed before joining/);
  assert.deepEqual(net.opened, ["wss://controller.plus/relay/ws"]);
  assert.deepEqual(events.filter(e => e.type === "disconnected").map(e => e.code), [4003], "the relay's own close is reported");
  assert.ok(!events.some(e => e.type === "relay-moved"));
  t.after(() => session.close());
});

test("by default a phone checks a move against the shared list from controller.plus", async t => {
  const original = globalThis.fetch, calls = [];
  globalThis.fetch = async url => {
    calls.push(String(url));
    if (String(url) === RELAY_DIRECTORY_URL) return new Response(JSON.stringify(listing([EU, AS])), { status: 200 });
    throw new TypeError("fetch failed");
  };
  t.after(() => { globalThis.fetch = original; });
  const net = network({ "controller.plus": movedTo(AS.origin), "sg1.controller.plus": welcome });
  const session = new Session({ endpoint: "wss://controller.plus/relay/ws", room: "ABCD", token: TOKEN, WebSocketImpl: net.RelaySocket, peer: false });
  t.after(() => session.close());
  await session.connect();
  assert.equal(session.endpoint, "wss://sg1.controller.plus/relay/ws");
  assert.deepEqual(calls, [RELAY_DIRECTORY_URL]);
});

// Game hosts: createRoom without a relay opens the room on the nearest listed relay.
function relayService({ health, refuse = {} }) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    calls.push(init.method === "POST" ? "POST " + u.origin : String(url) === RELAY_DIRECTORY_URL ? "LIST" : "HEALTH " + u.origin);
    if (String(url) === RELAY_DIRECTORY_URL) return new Response(JSON.stringify(listing([EU, NA, AS])), { status: 200 });
    if (u.pathname === "/relay/health") {
      const delay = health[u.origin];
      if (delay == null) throw new TypeError("fetch failed");
      await pause(delay);
      return new Response('{"ok":true}', { status: 200 });
    }
    if (u.pathname === "/relay/api/rooms" && init.method === "POST") {
      const refusal = refuse[u.origin];
      if (refusal === "down") throw new TypeError("fetch failed");
      if (refusal) return new Response(JSON.stringify({ error: "invalid_game", message: "No." }), { status: refusal });
      return new Response(JSON.stringify({ room: "ROOM1", hostToken: TOKEN, endpoint: "wss://" + u.host + "/relay/ws",
        joinURL: u.origin + "/join#v=1&room=ROOM1&token=" + TOKEN + "&path=%2Frelay%2Fws", qrSVG: "<svg/>", expires: new Date(Date.now() + 3600000).toISOString() }), { status: 200 });
    }
    throw new TypeError("fetch failed");
  };
  const net = network({ "controller.plus": welcome, "na1.controller.plus": welcome, "sg1.controller.plus": welcome, "custom.example": welcome });
  return { fetchImpl, calls, net };
}
const game = { id: "relay-test", name: "Relay test" };
const posts = calls => calls.filter(c => c.startsWith("POST"));

test("createRoom opens on the nearest listed relay and the next room stays there", async t => {
  const service = relayService({ health: { [EU.origin]: 90, [NA.origin]: 10, [AS.origin]: 50 } });
  const room = await createRoom({ game, fetchImpl: service.fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => room.close());
  assert.equal(room.relay, NA.origin);
  assert.deepEqual(posts(service.calls), ["POST " + NA.origin]);
  for (const origin of [EU.origin, NA.origin, AS.origin]) assert.equal(service.calls.filter(c => c === "HEALTH " + origin).length, 3, origin);
  const before = service.calls.length;
  const next = await createRoom({ game, fetchImpl: service.fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => next.close());
  assert.equal(next.relay, NA.origin);
  assert.deepEqual(service.calls.slice(before), ["POST " + NA.origin], "sticky: no list fetch, no health checks");
});

test("a relay that does not answer gives the room to the best of the others; a refusal is final", async t => {
  const service = relayService({ health: { [EU.origin]: 60, [NA.origin]: 5, [AS.origin]: 30 }, refuse: { [NA.origin]: "down" } });
  const room = await createRoom({ game, fetchImpl: service.fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => room.close());
  assert.deepEqual(posts(service.calls), ["POST " + NA.origin, "POST " + AS.origin]);
  assert.equal(room.relay, AS.origin);
  // The next room stays on the relay that took this one.
  const next = await createRoom({ game, fetchImpl: service.fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => next.close());
  assert.equal(next.relay, AS.origin);
  // A relay that refuses the room (a 4xx answer) is not a failure of the relay.
  const strict = relayService({ health: { [EU.origin]: 60, [NA.origin]: 5, [AS.origin]: 30 }, refuse: { [NA.origin]: 400 } });
  await assert.rejects(createRoom({ game, fetchImpl: strict.fetchImpl, WebSocketImpl: strict.net.RelaySocket, peer: false, localControllers: false }), e => e.code === "invalid_game");
  assert.deepEqual(posts(strict.calls), ["POST " + NA.origin]);
  // With every relay failing its health check, the default takes the room.
  const dark = relayService({ health: {} });
  const fallback = await createRoom({ game, fetchImpl: dark.fetchImpl, WebSocketImpl: dark.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => fallback.close());
  assert.equal(fallback.relay, EU.origin);
});

test("a named relay is used as it is: no list, no health checks", async t => {
  const service = relayService({ health: { [EU.origin]: 5, [NA.origin]: 5, [AS.origin]: 5 } });
  const room = await createRoom({ game, relay: "https://custom.example/anything", fetchImpl: service.fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => room.close());
  assert.deepEqual(service.calls, ["POST https://custom.example"]);
  assert.equal(room.relay, "https://custom.example");
  // A chooser can be shared between hosts.
  const chooser = new RelayChooser({ directory: new RelayDirectory({ fetchImpl: service.fetchImpl }), fetchImpl: service.fetchImpl });
  const shared = await createRoom({ game, relays: chooser, fetchImpl: service.fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
  t.after(() => shared.close());
  assert.equal(chooser.current, shared.relay);
  assert.equal(shared.relay, EU.origin, "equal times: the default");
});

test("a browser game sends its page without the query and fragment; a local page and a server send none", async t => {
  const service = relayService({ health: {} }), sent = [];
  const fetchImpl = (url, init) => { sent.push(JSON.parse(init.body)); return service.fetchImpl(url, init); };
  t.after(() => { delete globalThis.document; });
  for (const [address, page] of [
    [null, undefined],
    ["https://play.example/cars/index.html?player=7#key=secret", "https://play.example/cars/index.html"],
    ["http://localhost:5173/cars/", undefined],
    ["file:///games/cars/index.html", undefined],
  ]) {
    if (address) globalThis.document = { location: new URL(address) };
    const opening = createRoom({ game, relay: EU.origin, fetchImpl, WebSocketImpl: service.net.RelaySocket, peer: false, localControllers: false });
    delete globalThis.document;
    (await opening).close();
    assert.deepEqual(sent.pop(), { game, ...(page ? { page } : {}) }, String(address));
  }
});

test("a stalled room POST gives the next relay one chance and ignores a late response", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = relayService({ health: {} });
  const failed = [], choices = [], requests = [];
  const relays = {
    choose({ exclude } = {}) { choices.push(exclude); return exclude ? NA.origin : EU.origin; },
    failed: origin => failed.push(origin), answered() {}, async check() {},
  };
  let signal, release;
  const pending = createRoom({ game, relays, peer: false, localControllers: false,
    WebSocketImpl: service.net.RelaySocket,
    fetchImpl(url, init) {
      requests.push(new URL(url).origin);
      if (requests.length > 1) return service.fetchImpl(url, init);
      signal = init.signal;
      return new Promise(resolve => { release = resolve; });
    },
  });
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(7999);
  assert.deepEqual(requests, [EU.origin]);
  t.mock.timers.tick(1);
  await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(requests, [EU.origin, NA.origin]);
  assert.ok(signal.aborted);
  const room = await pending;
  t.after(() => room.close());
  assert.deepEqual(failed, [EU.origin]);
  assert.deepEqual(choices, [undefined, EU.origin]);
  assert.equal(room.relay, NA.origin);
  release(await service.fetchImpl(EU.origin + "/relay/api/rooms", {method: "POST"}));
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(service.net.opened.length, 1);
});

test("a named relay with stalled JSON times out without opening a socket", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let signal;
  const net = network({});
  const pending = createRoom({ game, relay: EU.origin, peer: false, localControllers: false,
    WebSocketImpl: net.RelaySocket, fetchImpl: async (_url, init) => {
      signal = init.signal;
      return { ok: true, status: 201, json: () => new Promise(() => {}) };
    }
  });
  const result = assert.rejects(pending, e => e.code === "room_timeout");
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8000);
  await new Promise(resolve => setImmediate(resolve));
  assert.ok(signal?.aborted);
  await result;
  assert.equal(net.opened.length, 0);
});

test("a refusal with a stalled error body and an explicit cancellation never try a second relay", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let retries = 0;
  const relays = { choose: () => EU.origin, failed() { retries++; }, answered() {} };
  const refusal = createRoom({ game, relays, fetchImpl: async () =>
    ({ ok: false, status: 429, json: () => new Promise(() => {}) }) });
  const result = assert.rejects(refusal, e => e.code === "room_timeout");
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8000);
  await result;
  const canceled = new DOMException("Canceled by the game", "AbortError");
  await assert.rejects(createRoom({ game, relays, fetchImpl: async () => { throw canceled; } }), e => e === canceled);
  assert.equal(retries, 0);
});

test("a successful creation clears the room POST timer once the response has been read", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = relayService({ health: {} });
  let signal;
  const room = await createRoom({ game, relay: EU.origin, peer: false, localControllers: false,
    WebSocketImpl: service.net.RelaySocket, fetchImpl: (url, init) => {
      signal = init.signal;
      return service.fetchImpl(url, init);
    } });
  t.after(() => room.close());
  t.mock.timers.tick(8001);
  assert.equal(signal.aborted, false);
  assert.equal(room.session.ready, true);
});

test("a silent backup ends the attempt, even with a fetch implementation that ignores abort", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const attempts = [];
  const relays = { choose: ({exclude} = {}) => exclude ? NA.origin : EU.origin, failed() {} };
  const pending = createRoom({ game, relays, fetchImpl(url) {
    attempts.push(new URL(url).origin);
    return new Promise(() => {});
  } });
  const result = assert.rejects(pending, e => e.code === "room_timeout");
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8000);
  await new Promise(resolve => setImmediate(resolve));
  t.mock.timers.tick(8000);
  await result;
  assert.deepEqual(attempts, [EU.origin, NA.origin]);
});

test("cancelling createRoom while the host waits for welcome closes the socket without failing the relay", async t => {
  let socket;
  const net = network({ "controller.plus": ws => { socket = ws; } });
  const service = relayService({ health: {} });
  const controller = new AbortController();
  const failed = [];
  const pending = createRoom({
    game, signal: controller.signal, peer: false, localControllers: false,
    relays: { choose: () => EU.origin, failed: origin => failed.push(origin), answered() {}, async check() {} },
    fetchImpl: service.fetchImpl, WebSocketImpl: net.RelaySocket,
  });
  // Observe the result immediately so an early close cannot cause an unhandled rejection.
  const result = pending.then(room => { room.close(); return "connected"; }, error => error);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(socket.readyState, 1);
  t.after(() => socket.drop());
  controller.abort();
  assert.ok(socket.readyState >= 2, "the host stops listening before a late welcome");
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(socket.readyState, 3);
  assert.equal(await result, controller.signal.reason);
  assert.deepEqual(failed, []);
  assert.equal(net.opened.length, 1);
});

test("an already cancelled room does no work and a stalled relay selection can be abandoned", async () => {
  const controller = new AbortController();
  let choose, calls = 0;
  const relays = { choose() { calls++; return new Promise(resolve => { choose = resolve; }); } };
  const options = { game, signal: controller.signal, relays, fetchImpl() { calls++; throw Error("unexpected POST"); } };
  const pending = createRoom(options);
  const reason = new Error("Closed the pairing panel");
  controller.abort(reason);
  await assert.rejects(pending, error => error === reason);
  choose(EU.origin);
  await assert.rejects(createRoom(options), error => error === reason);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(calls, 1);
});

test("abort ends a stalled room POST or body read without retrying or accepting late results", async t => {
  for (const phase of ["headers", "body"]) {
    await t.test(phase, async () => {
      const controller = new AbortController();
      const service = relayService({ health: {} });
      const calls = [];
      let release, requestSignal;
      const stalled = new Promise(resolve => { release = resolve; });
      const relays = {
        choose() { calls.push("choose"); return EU.origin; },
        failed() { calls.push("failed"); }, answered() {}, async check() {},
      };
      const pending = createRoom({
        game, signal: controller.signal, relays, peer: false, localControllers: false,
        WebSocketImpl: service.net.RelaySocket,
        fetchImpl(url, init) {
          requestSignal = init.signal;
          calls.push("POST");
          if (phase === "headers") return stalled;
          return { ok: true, json() { calls.push("body"); return stalled; } };
        },
      });
      await new Promise(resolve => setImmediate(resolve));
      controller.abort();
      await assert.rejects(pending, err => err.name === "AbortError");
      assert.ok(requestSignal.aborted);
      const late = await service.fetchImpl(EU.origin + "/relay/api/rooms", { method: "POST" });
      release(phase === "headers" ? late : await late.json());
      await new Promise(resolve => setImmediate(resolve));
      assert.deepEqual(calls, phase === "headers" ? ["choose", "POST"] : ["choose", "POST", "body"]);
      assert.deepEqual(service.net.opened, []);
    });
  }
});

test("a cancelled connection releases its listener, and a retry can use the same relay", async t => {
  const controller = new AbortController();
  const service = relayService({ health: {} });
  let opening;
  class WaitingSocket extends service.net.RelaySocket {
    constructor(url) { super(url); opening = this; }
    emit(type, value) { if (type !== "open") super.emit(type, value); }
  }
  const options = { game, relay: EU.origin, peer: false, localControllers: false, fetchImpl: service.fetchImpl };
  const pending = createRoom({ ...options, signal: controller.signal, WebSocketImpl: WaitingSocket });
  await new Promise(resolve => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, error => error === controller.signal.reason);
  assert.ok(opening.readyState >= 2);
  assert.equal(getEventListeners(controller.signal, "abort").length, 0);
  const retry = new AbortController();
  const room = await createRoom({ ...options, signal: retry.signal, WebSocketImpl: service.net.RelaySocket });
  t.after(() => room.close());
  assert.equal(getEventListeners(retry.signal, "abort").length, 0);
  retry.abort();
  assert.equal(room.closed, false);
  assert.equal(room.session.ready, true);
  assert.equal(service.net.opened.length, 2);
});

test("cancelling a connecting socket does not depend on a close event or an eight-second timer", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const service = relayService({ health: {} });
  const controller = new AbortController();
  let closes = 0, socket;
  class SilentSocket extends EventTarget {
    readyState = 0;
    constructor() { super(); socket = this; }
    close() { ++closes; this.readyState = 2; }
  }
  const pending = createRoom({
    game, relay: EU.origin, signal: controller.signal, peer: false, localControllers: false,
    fetchImpl: service.fetchImpl, WebSocketImpl: SilentSocket,
  });
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(socket.readyState, 0);
  controller.abort();
  await assert.rejects(pending, error => error === controller.signal.reason);
  assert.equal(closes, 1);
  t.mock.timers.tick(8001);
  assert.equal(closes, 1, "the initial handshake timer should have been cleared");
});
