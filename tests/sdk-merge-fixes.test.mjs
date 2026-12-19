import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { ControllerHost } from "../adapters/node-host.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { PeerLink } from "../src/peer.mjs";
import { ConnectionUpdates } from "../src/player-connection.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { FEATURES } from "../src/protocol.mjs";
import { decodeInput } from "../src/wire.mjs";
import { FakeRTC, session, readyProbe, tick } from "./network-transport-fixture.mjs";

function clock(pacer) {
  pacer.stop();
  let at = 0, id = 0;
  const timers = new Map();
  const c = {
    now: () => at,
    setTimer(fn, ms) { const key = ++id; timers.set(key, { fn, at: at + ms }); return key; },
    clearTimer(key) { timers.delete(key); },
    advance(time) {
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > time) break;
        timers.delete(next[0]); at = next[1].at; next[1].fn();
      }
      at = time;
    },
  };
  Object.assign(pacer, { now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  return c;
}

const edges = values => values.filter((v, i) => i === 0 || values[i - 1] !== v);
const inputs = socket => socket.sent.filter(f => f instanceof Uint8Array || f.type === "input")
  .map(f => f instanceof Uint8Array ? decodeInput(f, { timing: true }).input : f);
const bytes = frame => Buffer.byteLength(JSON.stringify(frame));
function countWrites(socket) {
  const send = socket.send.bind(socket);
  socket.send = raw => { send(raw); socket.bufferedAmount += typeof raw === "string" ? Buffer.byteLength(raw) : raw.byteLength; };
}

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent = [];
  send(raw) { this.sent.push(JSON.parse(raw)); }
  receive(frame) { this.emit("message", Buffer.from(JSON.stringify({ v: 1, ...frame })), false); }
  close() { if (this.readyState === 3) return; this.readyState = 3; this.emit("close"); }
  terminate() { this.close(); }
  ping() {}
}

// Exercise the public input parser and game endpoint without a hosted/private relay.
// RTC delivery is independent: closing the phone's fake RTC never closes the game's peer.
async function endpoints(t, linkId, features = []) {
  const host = new ControllerHost({ server: http.createServer(), origin: "http://127.0.0.1:49590", features });
  const phone = new Socket(); host.accept(phone);
  phone.receive({ type: "hello", role: "player", room: host.room, token: host.joinToken, features });
  const room = new RelayRoom(host.credentials(), class {}, { RTCPeerConnectionImpl: FakeRTC, localControllers: false, features });
  room.session.features = new Set(features);
  room.session.emit("state", host.state());
  const gameSocket = new Socket(); gameSocket.features = new Set(features); host.hosts.add(gameSocket);
  if (linkId) {
    room.session.emit("signal", { playerId: phone.playerId, link: linkId, data: {
      description: { type: "offer", sdp: "example-offer" }, extensions: ["path-handoff"],
    } });
    await tick();
    const link = room.pendingLinks.get(phone.playerId).link;
    link.pc.open(); await tick();
    link.control.receive({ type: "path-probe" });
    room.session.emit("player-event", { playerId: phone.playerId, event: "sdk-path-drain", payload: { link: linkId } });
    link.control.receive({ type: "path-active" });
    assert.equal(room.links.get(phone.playerId)?.link, link);
  }
  const link = room.links.get(phone.playerId)?.link;
  t.after(async () => { room.close(); await host.close(); });
  return {
    host, room, link, phone, playerId: phone.playerId,
    saved: () => host.players.get(phone.playerId),
    forward(frames) {
      for (const frame of frames) {
        if (frame.type === "signal") room.session.emit("signal", { ...frame, playerId: phone.playerId });
        else phone.receive(frame);
        for (const out of gameSocket.sent.splice(0)) room.session.emit(out.type, out);
      }
    },
  };
}

for (const wire of [false, true]) for (const timed of [false, true]) {
  test(`M1: cancelled handoff retains a queued tap under pressure (wire=${wire}, timed=${timed})`, async t => {
    const s = await session({ wire, features: timed ? FEATURES : [], endpoint: "ws://127.0.0.1:49590/ws" });
    t.after(() => s.close());
    const c = clock(s.pacer), candidate = await readyProbe(s);
    s.socket.sent.length = 0;
    const state = NEUTRAL();
    state.buttons[0] = 1; s.input(state);
    state.buttons[0] = 0; s.input(state);
    assert.equal(s.handoff.queue.length, 2);
    assert.equal(s.pacer.retry, null, "the handoff owns both accepted frames");
    s.socket.bufferedAmount = 262144;
    candidate.pc.fail();
    assert.equal(s.handoff, null);
    c.advance(300); s.socket.bufferedAmount = 0; c.advance(1000);
    assert.deepEqual(edges(inputs(s.socket).map(f => f.buttons[0])), [1, 0]);
  });
}

for (const wire of [false, true]) {
  test(`M1: failed promotion retains its queued tap under socket pressure (wire=${wire})`, async t => {
    const s = await session({ wire, endpoint: "ws://127.0.0.1:49590/ws" });
    t.after(() => s.close());
    const c = clock(s.pacer), candidate = await readyProbe(s);
    s.socket.sent.length = 0;
    const state = NEUTRAL();
    state.buttons[0] = 1; s.input(state);
    state.buttons[0] = 0; s.input(state);
    s.socket.bufferedAmount = 262144;
    const send = candidate.control.send.bind(candidate.control);
    candidate.control.send = data => { if (typeof data !== "string") throw Error("RTC replay failed"); return send(data); };
    candidate.control.receive({ type: "path-drained" });
    assert.equal(s.inputPath, "socket");
    c.advance(300); s.socket.bufferedAmount = 0; c.advance(1000);
    assert.deepEqual(edges(inputs(s.socket).map(f => f.buttons[0])), [1, 0]);
  });
}

test("M2: refused retirement notices stay ahead of fallback input", async t => {
  const s = await session({ wire: false, features: [], endpoint: "ws://127.0.0.1:49590/ws" });
  t.after(() => s.close());
  const c = clock(s.pacer), peer = await readyProbe(s);
  peer.control.receive({ type: "path-drained" });
  const g = await endpoints(t, peer.id), buttons = [];
  g.room.on("input", f => buttons.push(f.input.buttons[0]));
  const prime = { v: 1, type: "input", seq: s.jsonSeq, axes: s.lastState.axes, buttons: s.lastState.buttons };
  s.socket.bufferedAmount = 262144 - bytes(prime); countWrites(s.socket);
  s.socket.sent.length = 0; peer.pc.fail();
  assert.equal(s.socket.sent.filter(f => f.type === "input").length, 1);
  assert.equal(s.socket.sent.filter(f => f.event === "sdk-path-return" || f.data?.bye).length, 0);
  g.forward(s.socket.sent.splice(0)); assert.equal(g.link.open, true);
  s.socket.bufferedAmount = 0; c.advance(300);
  const state = NEUTRAL();
  state.buttons[0] = 1; s.input(state);
  state.buttons[0] = 0; s.input(state);
  g.forward(s.socket.sent);
  assert.deepEqual(edges(buttons).filter((v, i) => i !== 0 || v !== 0), [1, 0]);
  assert.equal(g.link.closed, true);
});

test("M3: a partly accepted socket return remembers motion for the next clear", async t => {
  const s = await session({ wire: false, features: [], endpoint: "ws://127.0.0.1:49590/ws" });
  t.after(() => s.close());
  const c = clock(s.pacer), peer = await readyProbe(s);
  peer.control.receive({ type: "path-drained" });
  const g = await endpoints(t, peer.id);
  s.input({ ...NEUTRAL(), motion: { accel: [7, 0, 0], gyro: [0, 2, 0] } }, true);
  assert.equal(s.sentJSONMotion, false);
  const motion = decodeInput(s.pacer.sent).input.motion;
  const prime = { v: 1, type: "input", seq: s.jsonSeq, axes: s.lastState.axes, buttons: s.lastState.buttons, motion };
  const bye = { v: 1, type: "signal", link: peer.id, data: { bye: true } };
  const returned = { v: 1, type: "event", event: "sdk-path-return", payload: { link: peer.id } };
  s.socket.bufferedAmount = 262144 - [prime, bye, returned].reduce((sum, f) => sum + bytes(f), 0); countWrites(s.socket);
  s.socket.sent.length = 0; peer.pc.fail();
  assert.equal(s.socket.sent.filter(f => f.type === "input").length, 1);
  assert.equal(s.socket.sent.filter(f => f.event === "sdk-path-return" || f.data?.bye).length, 2);
  g.forward(s.socket.sent.splice(0)); assert.equal(g.link.closed, true);
  assert.deepEqual(g.saved().input.motion, motion);
  s.input(NEUTRAL(), true); s.socket.bufferedAmount = 0; c.advance(1000);
  g.forward(s.socket.sent);
  assert.deepEqual(g.room.tracks.get(g.playerId).input.motion?.accel, [0, 0, 0]);
  assert.deepEqual(g.saved().input.motion?.accel, [0, 0, 0]);
});

test("M4: a refused final connection report retries when the next ping is unchanged", async t => {
  const s = await session({ peer: false, endpoint: "ws://127.0.0.1:49590/ws" });
  t.after(() => s.close());
  const c = clock(s.pacer), g = await endpoints(t, null, FEATURES);
  s.connectionReports.close();
  Object.assign(s.connectionReports, { now: c.now, later: c.setTimer, cancel: c.clearTimer });
  s.updateConnection({ state: "connected", roundTripMs: 20 });
  g.forward(s.socket.sent.splice(0)); assert.equal(g.saved().connection.pingMs, 20);
  s.socket.bufferedAmount = 250000;
  s.updateConnection({ state: "connected", roundTripMs: 42 }); c.advance(2000);
  assert.equal(s.socket.sent.length, 0);
  s.socket.bufferedAmount = 0;
  s.updateConnection({ state: "connected", roundTripMs: 42 }); c.advance(6000);
  g.forward(s.socket.sent);
  assert.equal(g.saved().connection.pingMs, 42);
});

for (const wire of [false, true]) for (const timed of [false, true]) {
  test(`new taps wait behind a refused replay (wire=${wire}, timed=${timed})`, async t => {
    const s = await session({ wire, features: timed ? FEATURES : [], endpoint: "ws://127.0.0.1:49590/ws" });
    t.after(() => s.close());
    const c = clock(s.pacer), candidate = await readyProbe(s);
    s.socket.sent.length = 0;
    const state = NEUTRAL();
    state.buttons[0] = 1; s.input(state, false, { at: 10 });
    state.buttons[0] = 0; s.input(state, false, { at: 20 });
    s.socket.bufferedAmount = 262144; candidate.pc.fail();
    state.buttons[1] = 1; s.input(state, false, { at: 30 });
    state.buttons[1] = 0; s.input(state, false, { at: 40 });
    c.advance(200); assert.equal(inputs(s.socket).length, 0);
    s.socket.bufferedAmount = 0; c.advance(300);
    const sent = s.socket.sent.filter(f => f instanceof Uint8Array || f.type === "input").map(f =>
      f instanceof Uint8Array ? decodeInput(f, { timing: timed }) : { input: f, at: f.at });
    assert.deepEqual(edges(sent.map(f => f.input.buttons.slice(0, 2).join(""))), ["10", "00", "01", "00"]);
    if (timed) assert.deepEqual(sent.slice(0, 4).map(f => f.at), [10, 20, 30, 40]);
  });
}

test("each refused retirement step resumes once, before any newer input", async t => {
  const s = await session({ wire: false, features: [], endpoint: "ws://127.0.0.1:49590/ws" });
  t.after(() => s.close());
  const c = clock(s.pacer), peer = await readyProbe(s);
  peer.control.receive({ type: "path-drained" });
  const prime = { v: 1, type: "input", seq: s.jsonSeq, axes: s.lastState.axes, buttons: s.lastState.buttons };
  const bye = { v: 1, type: "signal", link: peer.id, data: { bye: true } };
  const returned = { v: 1, type: "event", event: "sdk-path-return", payload: { link: peer.id } };
  s.socket.bufferedAmount = 262144 - bytes(prime); countWrites(s.socket);
  s.socket.sent.length = 0; peer.pc.fail();
  const acceptedPrime = inputs(s.socket)[0];
  const press = NEUTRAL(); press.buttons[0] = 1; s.input(press);
  s.socket.bufferedAmount = 262144 - bytes(bye); c.advance(50);
  assert.deepEqual(s.socket.sent.map(f => f.type), ["input", "signal"]);
  s.socket.bufferedAmount = 262144 - bytes(returned); c.advance(100);
  assert.deepEqual(s.socket.sent.map(f => f.type), ["input", "signal", "event"]);
  assert.ok(s.socketReturn, "the final input copy is still owned");
  s.socket.bufferedAmount = 0; c.advance(150);
  assert.deepEqual(inputs(s.socket)[1], acceptedPrime);
  assert.equal(inputs(s.socket).at(-1).buttons[0], 1);
  assert.equal(s.socket.sent.filter(f => f.data?.bye).length, 1);
  assert.equal(s.socket.sent.filter(f => f.event === "sdk-path-return").length, 1);
  assert.equal(s.socketReturn, null);
});

for (const action of ["close", "disconnect", "reconnect"]) {
  test(`${action} cancels accepted input backlog and its retry timer`, async t => {
    const s = await session({ endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
    const c = clock(s.pacer), candidate = await readyProbe(s);
    const press = NEUTRAL(); press.buttons[0] = 1; s.input(press); s.input(NEUTRAL());
    s.socket.bufferedAmount = 262144; candidate.pc.fail();
    assert.ok(s.inputBacklog.pending.length);
    if (action === "close") s.close();
    else if (action === "disconnect") { s.socket.close(); await tick(); }
    else await s.connect();
    assert.equal(s.inputBacklog.pending.length, 0);
    const count = s.socket.sent.length;
    s.socket.bufferedAmount = 0; c.advance(1000);
    assert.equal(s.socket.sent.length, count);
  });
}

test("a final report retries without another update and respects the reporting budget", () => {
  const c = clock({ stop() {} }), attempts = [], delivered = [];
  let blocked = false;
  const q = new ConnectionUpdates((id, value) => {
    attempts.push(c.now());
    if (blocked) return false;
    delivered.push(value.pingMs); return true;
  }, { now: c.now, later: c.setTimer, cancel: c.clearTimer });
  q.update("p1", { pingMs: 20 }); blocked = true;
  q.update("p1", { pingMs: 42 }); c.advance(2000);
  q.update("p1", { pingMs: 43 }); q.update("p1", { pingMs: 44 });
  blocked = false; c.advance(3999);
  assert.deepEqual(delivered, [20]);
  c.advance(4000); assert.deepEqual(delivered, [20, 44]);
  assert.deepEqual(attempts, [0, 2000, 4000]);
  blocked = true; q.update("p1", { pingMs: 50 }); c.advance(6000);
  q.update("p1", { pingMs: null }, true); q.forget("p1");
  blocked = false; c.advance(10000); assert.deepEqual(delivered, [20, 44]);
  q.close();
});

test("a report succeeds when either negotiated transport accepts it", async t => {
  const s = await session({ endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const c = clock(s.pacer), peer = await readyProbe(s); peer.control.receive({ type: "path-drained" });
  s.pacer.stop();
  s.connectionReports.close(); Object.assign(s.connectionReports, { now: c.now, later: c.setTimer, cancel: c.clearTimer });
  s.socket.bufferedAmount = 250000;
  s.updateConnection({ state: "connected", roundTripMs: 42 });
  assert.equal(peer.control.sent.at(-1).connection.pingMs, 42);
  assert.equal(s.connectionReports.entries.get("player").pending, null);
  peer.control.bufferedAmount = 262144;
  s.updateConnection({ state: "connected", roundTripMs: 43 }); c.advance(2000);
  assert.equal(s.connectionReports.entries.get("player").pending.pingMs, 43);
  s.socket.bufferedAmount = 0; c.advance(4000);
  assert.equal(s.socket.sent.at(-1).connection.pingMs, 43);
  assert.equal(s.connectionReports.entries.get("player").pending, null);
});

test("refused signaling stays in order and a closing link retains its bye", async t => {
  const c = clock({ stop() {} }), sent = [];
  let blocked = true;
  const link = new PeerLink({ role: "offer", RTCPeerConnectionImpl: FakeRTC, setTimer: c.setTimer, clearTimer: c.clearTimer,
    signal(data) { if (blocked) return false; sent.push(data); return true; } });
  t.after(() => link.close(false));
  await link.start();
  link.pc.onicecandidate({ candidate: { candidate: "example-candidate" } });
  c.advance(100); assert.deepEqual(sent, []);
  blocked = false; c.advance(150);
  assert.deepEqual(sent.map(f => f.description ? "offer" : "candidate"), ["offer", "candidate"]);
  blocked = true; link.close(); c.advance(200);
  blocked = false; c.advance(250);
  assert.deepEqual(sent.at(-1), { bye: true });
  assert.equal(link.pc.connectionState, "closed");
  c.advance(10000); assert.equal(sent.length, 3);
});

test("the game retries handoff replies and commits drain only after acceptance", async t => {
  const g = await endpoints(t, null), c = clock({ stop() {} });
  g.room.session.emit("signal", { playerId: g.playerId, link: "next123", data: {
    description: { type: "offer", sdp: "example-offer" }, extensions: ["path-handoff"],
  } });
  await tick();
  const entry = g.room.pendingLinks.get(g.playerId), link = entry.link;
  link.pc.open(); await tick();
  Object.assign(link.responses, { later: c.setTimer, cancel: c.clearTimer });
  link.control.bufferedAmount = 262144;
  link.control.receive({ type: "path-probe" });
  g.room.session.emit("player-event", { playerId: g.playerId, event: "sdk-path-drain", payload: { link: "next123" } });
  link.control.receive({ type: "path-active" });
  assert.equal(g.room.links.size, 0); assert.ok(!entry.drained);
  c.advance(100); assert.deepEqual(link.control.sent, []);
  link.control.bufferedAmount = 0; c.advance(150);
  assert.deepEqual(link.control.sent.map(f => f.type), ["path-ready", "path-drained"]);
  assert.equal(entry.drained, true);
  link.control.receive({ type: "path-active" });
  assert.equal(g.room.links.get(g.playerId), entry);
});

test("host forwarding retains refused input edges before a leave", async t => {
  const g = await endpoints(t, null, FEATURES), c = clock({ stop() {} });
  const game = [...g.host.hosts][0];
  g.host.hostFrame({ type: "device-input", playerId: g.playerId, input: NEUTRAL() });
  const queue = g.host.outputs.get(game);
  Object.assign(queue, { later: c.setTimer, cancel: c.clearTimer });
  game.sent.length = 0; game.bufferedAmount = 262144;
  const press = NEUTRAL(); press.buttons[0] = 1;
  g.phone.receive({ type: "input", seq: 1, ...press });
  g.phone.receive({ type: "input", seq: 2, ...NEUTRAL() });
  g.phone.close();
  assert.deepEqual(game.sent, []);
  game.bufferedAmount = 0; c.advance(50);
  const frames = game.sent.filter(f => f.type === "device-input" || f.type === "device-left");
  assert.deepEqual(edges(frames.filter(f => f.type === "device-input").map(f => f.input.buttons[0])), [1, 0]);
  assert.equal(frames.at(-1).type, "device-left");
});

test("one pressured host retains its final report without duplicating another host's reports", async t => {
  const g = await endpoints(t, null, FEATURES), c = clock({ stop() {} });
  const slow = [...g.host.hosts][0], fast = new Socket();
  fast.features = new Set(FEATURES); g.host.hosts.add(fast);
  const sendReport = pingMs => g.host.hostFrame({ type: "status", playerId: g.playerId,
    connection: { state: "connected", route: "developer", network: "wifi", pingMs } });
  sendReport(10);
  for (const reports of g.host.hostReports.values()) {
    reports.close(); Object.assign(reports, { now: c.now, later: c.setTimer, cancel: c.clearTimer });
  }
  slow.sent.length = fast.sent.length = 0;
  slow.bufferedAmount = 250000; sendReport(20);
  c.advance(2000); slow.bufferedAmount = 0; c.advance(4000);
  assert.deepEqual(slow.sent.map(f => f.connection.pingMs), [20]);
  assert.deepEqual(fast.sent.map(f => f.connection.pingMs), [20]);
});

test("a host with an exhausted owned-output budget closes and cancels queued work", async t => {
  const g = await endpoints(t, null), c = clock({ stop() {} }), game = new Socket();
  g.host.accept(game);
  game.receive({ type: "hello", role: "host", room: g.host.room, token: g.host.hostToken });
  const queue = g.host.outputs.get(game);
  Object.assign(queue, { later: c.setTimer, cancel: c.clearTimer });
  game.bufferedAmount = 262144;
  for (let i = 0; i < 4; i++) g.host.publish({ text: "x".repeat(100000), i });
  assert.equal(game.readyState, 3);
  assert.equal(g.host.outputs.has(game), false);
  const count = game.sent.length; c.advance(1000);
  assert.equal(game.sent.length, count);
  assert.equal(g.host.publicState.i, 3);
});

test("refused probes do not become outstanding pings or degrade the connection", async t => {
  const s = await session({ peer: false, endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  s.pendingPings.clear(); s.socket.bufferedAmount = 262144;
  for (let i = 0; i < 5; i++) s.ping();
  assert.equal(s.pendingPings.size, 0); assert.equal(s.metrics.state, "connected");
  s.socket.bufferedAmount = 0; s.ping(); assert.equal(s.pendingPings.size, 1);
});

test("the final settings and every refused pong retry without another caller update", async t => {
  const s = await session({ peer: false, endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const c = clock(s.pacer);
  for (const queue of [s.statusUpdates, s.pongs]) {
    queue.close(); Object.assign(queue, { later: c.setTimer, cancel: c.clearTimer });
  }
  s.settingsFrames = true; s.socket.sent.length = 0; s.socket.bufferedAmount = 262144;
  s.reportSettings([{ id: "mode", value: "first" }]);
  s.reportSettings([{ id: "mode", value: "last" }]);
  s.socket.receive({ type: "ping", at: 1 }); s.socket.receive({ type: "ping", at: 2 });
  c.advance(100); assert.deepEqual(s.socket.sent, []);
  s.socket.bufferedAmount = 0; c.advance(150);
  assert.deepEqual(s.socket.sent.filter(f => f.type === "pong").map(f => f.at), [1, 2]);
  assert.deepEqual(s.socket.sent.filter(f => f.type === "settings").map(f => f.settings[0].value), ["last"]);
  s.socket.bufferedAmount = 262144; s.socket.receive({ type: "ping", at: 3 }); s.close();
  const count = s.socket.sent.length; s.socket.bufferedAmount = 0; c.advance(1000);
  assert.equal(s.socket.sent.length, count);
});

test("a refused ICE request and cancelled-probe bye retain their owners", async t => {
  const s = await session({ endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const c = clock(s.pacer);
  for (const queue of [s.statusUpdates, s.notices]) {
    queue.close(); Object.assign(queue, { later: c.setTimer, cancel: c.clearTimer });
  }
  s.socket.sent.length = 0; s.socket.bufferedAmount = 262144;
  const probe = s.probe; probe.pc.fail();
  assert.equal(s.relayAsked, false);
  s.socket.bufferedAmount = 0; c.advance(50);
  assert.equal(s.relayAsked, true);
  assert.equal(s.socket.sent.filter(f => f.type === "ice").length, 1);
  s.socket.bufferedAmount = 262144; probe.close(false);
  assert.equal(s.probe, null); assert.equal(s.notices.pending.length, 1);
  s.socket.bufferedAmount = 0; c.advance(100);
  assert.equal(s.socket.sent.filter(f => f.link === probe.id && f.data?.bye).length, 1);
});

test("TURN usage is counted as reported only after socket acceptance", async t => {
  const s = await session({ endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const peer = await readyProbe(s, "turn"); peer.control.receive({ type: "path-drained" });
  peer.refreshRoute = async () => ({ route: "turn", bytesSent: 80, bytesReceived: 20 });
  s.socket.sent.length = 0; s.socket.bufferedAmount = 250000;
  s.pingCount = 14; s.ping(); await tick();
  assert.equal(s.turnReported, 0);
  s.socket.bufferedAmount = 0; s.pingCount = 29; s.ping(); await tick();
  assert.equal(s.turnReported, 100);
  assert.deepEqual(s.socket.sent.filter(f => f.type === "usage").map(f => f.turnBytes), [100]);
});

test("public one-shot sends expose refusal so their caller can retain the request", async t => {
  const s = await session({ peer: false, endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const g = await endpoints(t, null);
  g.room.session.ready = true; g.room.session.socket = new Socket();
  s.socket.bufferedAmount = g.phone.bufferedAmount = g.room.session.socket.bufferedAmount = 250000;
  assert.equal(s.event("choice", { value: 1 }), false);
  assert.equal(g.host.output(g.playerId, "capability-request"), false);
  assert.equal(g.room.state({ score: 1 }), false);
  s.socket.bufferedAmount = g.phone.bufferedAmount = g.room.session.socket.bufferedAmount = 0;
  assert.equal(s.event("choice", { value: 1 }), true);
  assert.equal(g.host.output(g.playerId, "capability-request"), true);
  assert.equal(g.room.state({ score: 1 }), true);
});

test("a refused bye cannot leak into a replacement socket", async t => {
  const s = await session({ endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const c = clock(s.pacer), old = s.probe;
  Object.assign(old.signals, { later: c.setTimer, cancel: c.clearTimer });
  s.socket.bufferedAmount = 262144; old.close(true);
  assert.equal(old.signals.pending.length, 1);
  await s.connect(); await tick();
  const replacement = s.socket; c.advance(50);
  assert.equal(replacement.sent.some(f => f.type === "signal" && f.link === old.id), false);
  assert.equal(old.signals.pending.length, 0);
});

test("queued timed JSON repeats retain the accepted sequence and touch time", async t => {
  const s = await session({ wire: false, endpoint: "ws://127.0.0.1:49590/ws" }); t.after(() => s.close());
  const c = clock(s.pacer), peer = await readyProbe(s); peer.control.receive({ type: "path-drained" });
  s.pacer.stop();
  const held = NEUTRAL(); held.buttons[0] = 1; s.input(held, false, { at: 10 });
  s.socket.sent.length = 0; s.socket.bufferedAmount = 262144; peer.pc.fail();
  c.advance(900); s.socket.bufferedAmount = 0; c.advance(1000);
  const sent = inputs(s.socket);
  assert.ok(sent.length >= 4);
  assert.equal(new Set(sent.map(f => f.seq)).size, 1);
  assert.equal(new Set(sent.map(f => f.at)).size, 1);
  assert.ok(sent.every(f => f.buttons[0] === 1));
});
