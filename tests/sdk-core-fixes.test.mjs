import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { ControllerHost } from "../adapters/node-host.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { InputTrack, encodeInput, decodeInput, WireError } from "../src/wire.mjs";
import { ControllerManager } from "../src/actions.mjs";
import { Session } from "../src/client.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { privateView } from "../src/instruments.mjs";
import { validateCatalog } from "../src/feedback.mjs";
import { surface, column, lcd } from "../src/surface.mjs";

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent = [];
  send(data) { this.sent.push(typeof data === "string" ? JSON.parse(data) : data); }
  close(code) { if (this.readyState !== 1) return; this.readyState = 3; this.code = code; this.emit("close"); }
  terminate() { this.close(1006); }
  ping() {}
  receive(frame) { this.emit("message", Buffer.from(JSON.stringify({ v: 1, ...frame })), false); }
}
function fixture(t, options = {}) {
  let now = 100;
  const host = new ControllerHost({ server: http.createServer(), origin: "http://127.0.0.1:49200", now: () => now, ...options });
  t.after(() => host.close());
  function connect(role, extra = {}) {
    const ws = new Socket(), c = host.credentials();
    host.accept(ws);
    ws.receive({ type: "hello", role, room: c.room, token: role === "host" ? c.hostToken : host.joinToken, wire: 1, features: ["input-time", "view-result"], ...extra });
    return ws;
  }
  return { host, connect, advance(ms) { now += ms; } };
}
const held = () => ({ axes: [.8, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] });
const card = (text = "Navigator") => surface({ id: "role", root: column([lcd({ id: "secret", secret: true, text })]) });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

test("InputTrack restores accepted held input after a stale release, ignoring older and altered duplicates", () => {
  let now = 0;
  const track = new InputTrack({ now: () => now });
  track.apply(65535, held());
  now = 1300;
  assert.equal(track.stale(), true);
  track.set(NEUTRAL());
  const releasedAt = track.at;
  assert.equal(track.apply(65534, held()), false);
  assert.equal(track.at, releasedAt, "old input does not refresh liveness");
  assert.equal(track.apply(65535, NEUTRAL()), true, "matching sequence restores the accepted state");
  assert.deepEqual(track.input, held());
  assert.equal(track.recovered, true);
  assert.equal(track.apply(65535, held()), false);
  assert.equal(track.recovered, false);
  assert.equal(track.apply(0, NEUTRAL()), true, "a newer release wins across wrap");
  assert.equal(track.apply(65535, held()), false);
  track.restart();
  assert.equal(track.apply(1, NEUTRAL()), true);
});

test("binary host recovery reaches local and engine listeners without resampling the old touch", t => {
  const f = fixture(t), engine = f.connect("host"), phone = f.connect("player");
  const frames = [];
  f.host.on("input", frame => frames.push(frame));
  const bytes = encodeInput(held(), 7, { at: 10 });
  phone.emit("message", bytes, true);
  const samples = f.host.clock(phone.playerId).samples;
  f.advance(1100); f.host.sweep();
  assert.equal(frames.at(-1).input.buttons[0], 0);
  phone.emit("message", encodeInput(NEUTRAL(), 6, { at: 9 }), true);
  assert.equal(frames.at(-1).input.buttons[0], 0);
  phone.emit("message", bytes, true);
  assert.equal(frames.at(-1).input.buttons[0], 1);
  assert.equal(frames.at(-1).recovered, true);
  assert.equal(engine.sent.at(-1).input.buttons[0], 1);
  assert.equal(engine.sent.at(-1).recovered, true);
  assert.equal(f.host.clock(phone.playerId).samples, samples);
});

test("a stick release after a safety neutral does not press the held button twice", () => {
  const track = new InputTrack();
  const centered = held();
  centered.axes[0] = 0;
  track.apply(65535, held());
  track.set(NEUTRAL());
  assert.equal(track.apply(0, centered), true);
  assert.equal(track.recovered, true, "the next stick sample continues the same button across wrap");
  assert.deepEqual(track.input, centered);
  assert.equal(track.apply(1, NEUTRAL()), true);
  assert.equal(track.recovered, false);
  assert.equal(track.apply(2, centered), true);
  assert.equal(track.recovered, false, "the release made this a fresh tap");

  // A gap may contain a release and a second press. Never guess that this is a hold.
  track.set(NEUTRAL());
  assert.equal(track.apply(4, centered), true);
  assert.equal(track.recovered, false);
  const mixed = held();
  mixed.buttons[1] = 1;
  track.set(NEUTRAL());
  track.apply(5, mixed);
  assert.equal(track.recovered, false, "a new button still fires");
  track.set(NEUTRAL());
  track.apply(6, centered);
  assert.equal(track.recovered, true, "lifting one of two buttons keeps the other held");
  track.set(NEUTRAL());
  track.restart();
  track.apply(7, held());
  assert.equal(track.recovered, false, "a new player starts clean");
});

for (const binary of [true, false]) {
  const format = binary ? "binary" : "JSON";
  test(format + " direct host restores held state on the next analog sample without losing a fresh tap", t => {
    const f = fixture(t), engine = f.connect("host"), phone = f.connect("player");
    const frames = [];
    f.host.on("input", frame => frames.push(frame));
    const send = (seq, state) => {
      const at = 10 + seq;
      if (binary) phone.emit("message", encodeInput(state, seq, { at }), true);
      else phone.receive({ type: "input", seq, at, ...state });
    };
    send(7, held());
    const samples = f.host.clock(phone.playerId).samples;
    f.advance(1100);
    f.host.sweep();
    assert.deepEqual(frames.at(-1).input, NEUTRAL());
    send(8, { ...held(), axes: [0, 0, 0, 0] });
    assert.equal(frames.at(-1).recovered, true);
    assert.equal(engine.sent.at(-1).recovered, true);
    assert.equal(frames.at(-1).input.axes[0], 0);
    assert.equal(frames.at(-1).input.buttons[0], 1);
    assert.equal(f.host.clock(phone.playerId).samples, samples + 1, "the new sample still updates timing");
    send(9, NEUTRAL());
    send(10, held());
    assert.equal(frames.at(-1).recovered, undefined);
    assert.equal(engine.sent.at(-1).recovered, undefined);
    f.advance(1100);
    f.host.sweep();
    send(12, held());
    assert.equal(frames.at(-1).recovered, undefined, "missing sequence could include a release");
  });

  test(format + " RelayRoom separates a continuous hold from release and re-press", t => {
    const room = new RelayRoom({ room: "ROOM01", endpoint: "ws://127.0.0.1:49200/ws", hostToken: "t".repeat(32) }, class {}, { peer: false, localControllers: false });
    t.after(() => room.close());
    room.session.features.add("input-time");
    room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true }] } });
    const frames = [];
    room.on("input", frame => frames.push(frame));
    const send = (seq, input) => room.session.emit("device-input", { playerId: "p1", input, seq, at: seq + 10, ...(binary ? { wire: 1 } : {}) });
    send(7, held());
    const samples = room.clock("p1").samples;
    room.session.emit("device-input", { playerId: "p1", input: NEUTRAL() });
    assert.deepEqual(frames.at(-1).input, NEUTRAL());
    send(8, { ...held(), axes: [0, 0, 0, 0] });
    assert.equal(frames.at(-1).recovered, true);
    assert.equal(frames.at(-1).input.buttons[0], 1);
    assert.equal(room.clock("p1").samples, samples + 1);
    send(9, NEUTRAL());
    send(10, held());
    assert.equal(frames.at(-1).recovered, undefined);
    room.session.emit("device-input", { playerId: "p1", input: NEUTRAL() });
    const another = held();
    another.buttons[1] = 1;
    send(11, another);
    assert.equal(frames.at(-1).recovered, undefined, "a newly pressed button is actionable");
    room.session.emit("device-input", { playerId: "p1", input: NEUTRAL() });
    send(13, held());
    assert.equal(frames.at(-1).recovered, undefined, "do not infer a hold through a gap");
  });
}

test("a recovered stick release preserves trigger pressure and leaves the next press actionable", () => {
  const track = new InputTrack();
  const driving = NEUTRAL();
  driving.axes[0] = -1;
  driving.buttons[7] = 0.8;
  track.apply(1, driving);
  track.set(NEUTRAL());
  const straight = NEUTRAL();
  straight.buttons[7] = 0.6;
  track.apply(2, straight);
  assert.equal(track.recovered, true);
  assert.equal(track.input.buttons[7], 0.6);
  track.set(NEUTRAL());
  const coasting = NEUTRAL();
  coasting.buttons[7] = 0.25;
  track.apply(3, coasting);
  assert.equal(track.recovered, false);
  track.set(NEUTRAL());
  track.apply(4, driving);
  assert.equal(track.recovered, false, "crossing the trigger threshold is a new press");
});

test("binary decoding rejects reserved sticks and out-of-range motion at every component", () => {
  const input = held(); input.motion = { gyro: [100, -100, 0], accel: [-100, 0, 100], orientation: [-1, 0, 0, 1] };
  const valid = encodeInput(input, 1);
  assert.deepEqual(decodeInput(valid).input.motion, input.motion);
  for (let index = 6; index < 10; index++) {
    const bad = valid.slice(); bad[index] = 128;
    assert.throws(() => decodeInput(bad), WireError);
  }
  for (let index = 10; index < valid.length; index += 2) {
    for (const value of index < 22 ? [-32768, -32701, 32701, 32767] : [-32768]) {
      const bad = valid.slice(); new DataView(bad.buffer).setInt16(index, value, true);
      assert.throws(() => decodeInput(bad), WireError);
    }
  }
});

test("invalid binary input is rejected before it reaches ControllerManager", t => {
  const { host, connect } = fixture(t), phone = connect("player"), errors = [];
  const manager = new ControllerManager();
  host.on("error", error => errors.push(error));
  host.on("input", frame => manager.update(frame.playerId, frame.input));
  const bad = encodeInput(held(), 1); bad[6] = 128;
  phone.emit("message", bad, true);
  const error = phone.sent.find(frame => frame.type === "error");
  assert.equal(error?.code, "invalid_binary");
  assert.equal(phone.readyState, 3);
  assert.deepEqual(errors, []);
});

test("four and sixteen phone readout bursts do not consume the engine's control budget", async t => {
  const { host, connect, advance } = fixture(t), engine = connect("host");
  const phones = Array.from({ length: 16 }, () => connect("player"));
  for (let tick = 0; tick < 60; tick++) {
    advance(1000 / 60);
    for (const phone of phones) engine.receive({ type: "command", command: "instruments", payload: { playerId: phone.playerId, patch: { rpm: tick / 60, shift: tick === 59 } } });
  }
  await sleep(70);
  assert.equal(engine.readyState, 1);
  for (const phone of phones) {
    assert.equal(host.players.get(phone.playerId).view.instruments.rpm, 59 / 60);
    assert.equal(phone.sent.filter(frame => frame.type === "view").at(-1).view.instruments.shift, true);
    assert.ok(phone.sent.filter(frame => frame.type === "view").length <= 4, "burst is coalesced before phone output");
  }
  engine.receive({ type: "command", command: "feedback", payload: { playerId: phones[0].playerId, mode: "stop" } });
  assert.equal(phones[0].sent.at(-1).mode, "stop", "control traffic retains capacity");
});

test("configured path is advertised in credentials and both welcome manifests", t => {
  const { host, connect } = fixture(t, { path: "/game-input" });
  const c = host.credentials();
  assert.equal(c.manifest.routes[0].endpoint, c.endpoint);
  for (const role of ["host", "player"]) assert.equal(connect(role).sent.find(f => f.type === "welcome").manifest.routes[0].endpoint, c.endpoint);
});

test("invalid surface views fail with a field path before storage or transmission", t => {
  const { host, connect } = fixture(t), phone = connect("player");
  const before = structuredClone(host.players.get(phone.playerId).view), count = phone.sent.length;
  for (const view of [{ kind: "surface" }, { kind: "surface", surface: { v: 2, root: lcd() } }, { kind: "surface", surface: { v: 1, root: { type: "unknown" } } }]) {
    assert.throws(() => privateView(view), error => error.code === "invalid_view" && error.path.startsWith("surface"));
    assert.throws(() => host.setView(phone.playerId, view), { code: "invalid_view" });
  }
  assert.deepEqual(host.players.get(phone.playerId).view, before);
  assert.equal(phone.sent.length, count);
  const engine = connect("host");
  engine.receive({ type: "command", command: "view", payload: { playerId: phone.playerId, view: { kind: "surface", surface: { v: 1, root: { type: "unknown" } } } } });
  assert.equal(engine.sent.at(-1).code, "invalid_view");
  assert.match(engine.sent.at(-1).message, /surface\.root/);
  assert.equal(engine.readyState, 1);
});

test("identical same-ID surfaces are not resent; changed content and new receipts still are", t => {
  const { host, connect } = fixture(t), phone = connect("player");
  const view = card();
  host.setView(phone.playerId, view);
  const count = phone.sent.length;
  host.setView(phone.playerId, structuredClone(view));
  assert.equal(phone.sent.length, count);
  host.setView(phone.playerId, card("Captain"));
  assert.equal(phone.sent.length, count + 1);
  host.setView(phone.playerId, { ...card("Captain"), id: "receipt-2" });
  assert.equal(phone.sent.length, count + 2);
});

test("RelayRoom skips identical surface resends and restores binary refreshes at receipt time", t => {
  const room = new RelayRoom({ room: "ROOM01", endpoint: "ws://127.0.0.1:49200/ws", hostToken: "t".repeat(32) }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  const commands = [], inputs = [];
  room.session.command = (...args) => commands.push(args);
  room.session.features.add("input-time");
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true, features: ["input-time"] }] } });
  room.on("input", frame => inputs.push(frame));
  room.view("p1", card()); room.view("p1", card());
  assert.equal(commands.filter(([command]) => command === "view").length, 1);
  const frame = { playerId: "p1", seq: 8, wire: 1, input: held(), at: 10 };
  room.session.emit("device-input", frame);
  room.tracks.get("p1").set(NEUTRAL());
  const samples = room.clock("p1").samples;
  room.session.emit("device-input", frame);
  assert.equal(inputs.at(-1).input.buttons[0], 1);
  assert.equal(inputs.at(-1).recovered, true);
  assert.equal(room.clock("p1").samples, samples);
});

test("RelayRoom discovers already-connected gamepads on the first animation frame", t => {
  const originals = new Map(["navigator", "addEventListener", "removeEventListener", "requestAnimationFrame"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const frames = [], pads = [{ id: "Existing pad", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => ({ value: i === 0 ? 1 : 0 })) }];
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { getGamepads: () => pads } });
  globalThis.addEventListener = () => {};
  globalThis.removeEventListener = () => {};
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { for (const [key, value] of originals) { if (value) Object.defineProperty(globalThis, key, value); else delete globalThis[key]; } });
  const room = new RelayRoom({ room: "ROOM01", endpoint: "ws://127.0.0.1:49200/ws", hostToken: "t".repeat(32) }, class {}, { peer: false });
  t.after(() => room.close());
  const joins = [], inputs = [];
  room.on("join", frame => joins.push(frame)); room.on("input", frame => inputs.push(frame));
  assert.equal(frames.length, 1);
  frames.shift()();
  assert.equal(joins[0].playerId, "pad1");
  assert.equal(inputs[0].input.buttons[0], 1);
  pads.length = 0; frames.shift()();
  // Unplugged: the seat is kept (like a dropped phone) and its input released.
  assert.equal(room.players.get("pad1").connected, false);
  assert.deepEqual(inputs.at(-1).input, NEUTRAL());
});

test("an unplugged gamepad keeps its seat: back in the same slot it resumes; it is removed when its time runs out or the game removes it", t => {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const originals = new Map(["navigator", "addEventListener", "removeEventListener", "requestAnimationFrame"].map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  const frames = [], pad = { id: "Travel pad (STANDARD GAMEPAD)", index: 0, connected: true, mapping: "standard", axes: [0, 0, 0, 0], buttons: Array.from({ length: 16 }, () => ({ value: 0 })) };
  let pads = [pad], listener = null;
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: { getGamepads: () => pads } });
  globalThis.addEventListener = (type, fn) => { if (type === "gamepadconnected") listener = fn; };
  globalThis.removeEventListener = () => {};
  globalThis.requestAnimationFrame = fn => frames.push(fn);
  t.after(() => { for (const [key, value] of originals) { if (value) Object.defineProperty(globalThis, key, value); else delete globalThis[key]; } });
  const room = new RelayRoom({ room: "ROOM02", endpoint: "ws://127.0.0.1:49200/ws", hostToken: "t".repeat(32) }, class {}, { peer: false });
  t.after(() => room.close());
  const events = [];
  for (const type of ["join", "leave", "disconnect", "removed"]) room.on(type, frame => events.push([type, frame]));
  // One animation frame at a time: the watcher schedules the next poll while a pad is plugged.
  const step = () => frames.shift()?.();
  const plug = () => { pads = [pad]; listener(); step(); };
  const unplug = () => { pads = []; step(); };
  step();
  assert.deepEqual(events.map(([type]) => type), ["join"]);
  unplug();
  assert.deepEqual(events.slice(1).map(([type]) => type), ["leave", "disconnect"]);
  assert.equal(events[2][1].playerId, "pad1");
  assert.ok(events[2][1].reservedUntil > Date.now());
  plug();
  assert.deepEqual(events.at(-1), ["join", { playerId: "pad1", name: "Travel pad", source: "gamepad", resumed: true }]);
  assert.equal(room.players.get("pad1").connected, true);
  // Losing permission releases the held pad once. A new connection can wake the watcher.
  const inputs = [];
  room.on("input", frame => inputs.push(frame.input));
  pad.buttons[0].value = 1;
  step();
  assert.equal(inputs.at(-1).buttons[0], 1);
  const read = navigator.getGamepads;
  navigator.getGamepads = () => { throw new DOMException("Gamepads blocked", "SecurityError"); };
  step();
  assert.deepEqual(inputs.at(-1), NEUTRAL());
  assert.equal(room.players.get("pad1").connected, false);
  assert.equal(frames.length, 0);
  navigator.getGamepads = read;
  pad.buttons[0].value = 0;
  plug();
  assert.equal(room.players.get("pad1").connected, true);
  // Removed by the game while away.
  unplug(); room.remove("pad1");
  assert.deepEqual(events.at(-1), ["removed", { playerId: "pad1", name: "Travel pad", reason: "removed" }]);
  assert.equal(room.players.has("pad1"), false);
  // A new plug after removal is a new player; away past the kept time, it expires.
  plug();
  assert.deepEqual(events.at(-1), ["join", { playerId: "pad1", name: "Travel pad", source: "gamepad" }]);
  unplug();
  t.mock.timers.tick(300000);
  assert.deepEqual(events.at(-1), ["removed", { playerId: "pad1", name: "Travel pad", reason: "expired" }]);
  assert.equal(room.players.has("pad1"), false);
});

test("catalog fallbacks must name own built-in cues, not Object.prototype keys", () => {
  for (const fallback of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
    assert.throws(() => validateCatalog([{ id: "custom", fallback }], "http://127.0.0.1:49200"), /built-in fallback/);
  }
  assert.equal(validateCatalog([{ id: "custom", fallback: "ui.tap" }], "http://127.0.0.1:49200")[0].fallback, "ui.tap");
});

test("Session buffers stay bounded and leave space for a release", () => {
  const session = new Session({ endpoint: "ws://127.0.0.1:49200/ws", room: "ROOM01", token: "t".repeat(32), peer: false });
  const socket = session.socket = new Socket(); session.ready = true;
  socket.bufferedAmount = 250000;
  assert.equal(session.send({ type: "command", command: "state", payload: { state: {} } }), false);
  assert.equal(socket.sent.length, 0);
  assert.equal(session.send({ type: "input", seq: 1, ...NEUTRAL() }), true);
  socket.bufferedAmount = 262144;
  assert.equal(session.sendBinary(encodeInput(NEUTRAL(), 2)), false);
});

test("a blocked full view can be retried unchanged through RelayRoom", t => {
  const room = new RelayRoom({ room: "ROOM01", endpoint: "ws://127.0.0.1:49200/ws", hostToken: "t".repeat(32) }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  room.session.emit("state", { room: { players: [{ id: "p1", connected: true }] } });
  let calls = 0;
  room.session.command = () => ++calls > 1;
  room.view("p1", card()); room.view("p1", card());
  assert.equal(calls, 2, "a failed send must not count as a delivered surface");
  room.view("p1", card());
  assert.equal(calls, 2, "an accepted identical surface can be kept in place");
});

test("a blocked phone receives the final readout after its buffer drains", async t => {
  const { host, connect } = fixture(t), phone = connect("player");
  const count = phone.sent.length;
  phone.bufferedAmount = 250000;
  host.instruments(phone.playerId, { rpm: .4, shift: true });
  host.instruments(phone.playerId, { rpm: 1, shift: null });
  assert.equal(phone.sent.length, count);
  assert.equal(host.stopFeedback(phone.playerId), true, "stops have reserved buffer capacity");
  phone.bufferedAmount = 0;
  await sleep(70);
  assert.deepEqual(phone.sent.filter(frame => frame.type === "view").at(-1).view.instruments, { rpm: 1 });
});
