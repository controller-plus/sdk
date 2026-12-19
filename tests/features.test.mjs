import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import jsQR from "jsqr";
import { FEATURES, negotiateFeatures, validateMotionState, validateViewResult } from "../src/protocol.mjs";
import { encodeInput, decodeInput, InputPacer } from "../src/wire.mjs";
import { InputClock } from "../src/timing.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { Session } from "../src/client.mjs";
import { ControllerHost } from "../adapters/node-host.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { surface, column, lcd, keys, canvas, keyboard, validateSurfacePatch, mergeSurfacePatch } from "../src/surface.mjs";
import { SurfacePatchUpdates } from "../src/surface-patches.mjs";

function next(target, type, predicate = () => true) {
  return new Promise((resolve, reject) => {
    let off;
    const callback = value => { if (predicate(value)) { clearTimeout(timer); remove(); resolve(value); } };
    const remove = () => typeof off === "function" ? off() : target.off(type, callback);
    const timer = setTimeout(() => { remove(); reject(Error("Missing " + type)); }, 2000);
    off = target.on(type, callback);
  });
}
async function fixture(t, options = {}) {
  const server = http.createServer();
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, ...options });
  t.after(async () => { await host.close(); await new Promise(r => server.close(r)); });
  return host;
}
const controller = () => ({ ...surface({ id: "rhythm", root: column([
  lcd({ id: "score", title: "Round", text: "Ready" }),
  keys([{ id: "hit", label: "Hit", button: 0, badge: "1", selected: true }]),
  canvas({ id: "paper" }), keyboard({ id: "entry" }),
]) }), id: "round-1" });
const sleep = ms => new Promise(r => setTimeout(r, ms));

test("feature names and new diagnostics validate without accepting unknown extensions", () => {
  assert.deepEqual(negotiateFeatures(["future", "view-result", "input-time", "view-result"]), ["input-time", "view-result"]);
  assert.deepEqual(negotiateFeatures(["input-time"], []), []);
  assert.deepEqual(negotiateFeatures("input-time"), []);
  for (const tilt of ["on", "off", "needs-permission", "denied", "unavailable"])
    assert.deepEqual(validateMotionState({ tilt, receiving: false }), { tilt, receiving: false });
  for (const bad of [null, [], {}, { tilt: "yes", receiving: true }, { tilt: "on", receiving: 1 }, { tilt: "on", receiving: true, secret: 1 }])
    assert.throws(() => validateMotionState(bad), { code: "invalid_motion_state" });
  for (const status of ["shown", "fallback", "unsupported"]) assert.deepEqual(validateViewResult({ id: "v", status }), { id: "v", status });
  for (const bad of [{ id: "", status: "shown" }, { id: "x".repeat(65), status: "shown" }, { id: "v", status: "played" }])
    assert.throws(() => validateViewResult(bad));
});

test("flag 32 is a negotiated trailing uint32 millisecond stamp, including wrap and full motion", () => {
  const input = NEUTRAL(); input.axes[0] = 1; input.buttons[6] = .5;
  input.motion = { gyro: [1, 2, 3], accel: [4, 5, 6], orientation: [0, 0, 0, 1] };
  const legacy = encodeInput(input, 65535), timed = encodeInput(input, 65535, { at: 0x100000000 + 123.9 });
  assert.equal(timed.length, legacy.length + 4);
  assert.equal(timed[3], legacy[3] | 32);
  assert.deepEqual(timed.subarray(0, 3), legacy.subarray(0, 3));
  assert.deepEqual([...timed.subarray(-4)], [123, 0, 0, 0]);
  assert.throws(() => decodeInput(timed), /flags/);
  assert.equal(decodeInput(timed, { timing: true }).at, 123);
  assert.deepEqual(decodeInput(timed, { timing: true }).input, decodeInput(legacy).input);
  assert.throws(() => decodeInput(timed.subarray(0, -1), { timing: true }), /length/);
  const unknown = new Uint8Array(timed); unknown[3] |= 64;
  assert.throws(() => decodeInput(unknown, { timing: true }), /flags/);
  for (const at of [-1, NaN, Infinity, "1"]) assert.throws(() => encodeInput(input, 1, { at }));
});

function clock() {
  let at = 0, id = 0;
  const timers = new Map();
  return { now: () => at, setTimer: (fn, ms) => { timers.set(++id, { fn, at: at + ms }); return id; }, clearTimer: id => timers.delete(id),
    tick(time) { for (;;) { const next = [...timers].sort((a,b) => a[1].at-b[1].at)[0];
      if (!next || next[1].at > time) break; timers.delete(next[0]); at = next[1].at; next[1].fn(); } at = time; },
    get pending() { return timers.size; } };
}
test("pacing ignores stamp-only changes, retains touch time while coalescing, and repeats the original stamp", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ ...c, send: b => sent.push(decodeInput(b, { timing: true })) });
  pacer.configure({ refreshMs: 400, minIntervalMs: 16, repeatsMs: [] });
  const input = NEUTRAL(); input.buttons[0] = 1;
  pacer.update(input, { at: 10 });
  for (let n = 1; n < 20; n++) { c.tick(n); pacer.update(input, { at: 10 + n }); }
  assert.equal(sent.length, 1);
  c.tick(400);
  assert.equal(sent[1].at, 10); assert.equal(sent[1].seq, sent[0].seq);
  c.tick(402); input.axes[0] = .7; pacer.update(input, { at: 401 });
  c.tick(403); input.axes[0] = .8; pacer.update(input, { at: 402 });
  c.tick(404); pacer.update(input, { at: 404 });
  c.tick(416);
  assert.equal(sent.at(-1).at, 402);
  pacer.stop(); assert.equal(c.pending, 0);
});

test("JSON refreshes keep earlier hosts alive with increasing sequence numbers", async t => {
  const host = await fixture(t, { features: [] });
  const phone = Session.fromQR(host.credentials().joinURL, { features: FEATURES, wire: false, peer: false, WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => phone.close()); await phone.connect();
  const frames = [], send = phone.socket.send.bind(phone.socket);
  phone.socket.send = raw => { if (typeof raw === "string") { const frame = JSON.parse(raw); if (frame.type === "input") frames.push(frame); } send(raw); };
  phone.input({ ...NEUTRAL(), buttons: [1, ...Array(15).fill(0)] }, true);
  await sleep(450);
  assert.ok(frames.length >= 3);
  assert.ok(frames.every(f => f.at === undefined));
  assert.ok(frames.slice(1).every((f,i) => f.seq > frames[i].seq));
});

test("motion state is cached before welcome and replayed on the same Session's resume", async t => {
  const host = await fixture(t);
  const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => phone.close());
  assert.equal(phone.reportMotion({ tilt: "off", receiving: false }), false);
  const first = next(host, "status"); await phone.connect(); await first;
  const id = phone.playerId;
  const left = next(host, "leave"); phone.socket.close(); await left;
  phone.name = "Bora\u200b";
  const resumed = next(host, "status"); await phone.connect();
  assert.deepEqual(await resumed, { playerId: id, motion: { tilt: "off", receiving: false } });
  assert.equal(host.players.get(id).name, "Bora");
  assert.equal(host.clock(id), null);
});

// Fixed capture of a simulated phone clock and receiving host, with varying one-way delay.
const recorded = [[100000,10045],[100100,10122],[100200,10280],[100300,10312],[100400,10433],
  [100500,10508],[100600,10620],[100700,10760],[100800,10810],[100900,10918],[101000,11030],
  [101100,11111],[101200,11208],[101300,11314],[101400,11409],[101500,11535],[101600,11610]];
test("recorded jitter stream converges, slides, survives clock jumps, and resets on resume", () => {
  const clock = new InputClock();
  for (const [at, received] of recorded) {
    const time = clock.sample(at, received);
    assert.ok(time <= received && Number.isFinite(time));
  }
  assert.equal(clock.read().offsetMs, -89992);
  assert.equal(clock.read().samples, recorded.length);
  assert.ok(clock.read().jitterMs > 0 && clock.read().jitterMs <= 72);
  clock.sample(97000, 11710); // phone clock moved backwards
  assert.equal(clock.read().samples, 1);
  clock.sample(97100, 11808);
  assert.equal(clock.read().offsetMs, -85292);
  clock.sample(200000, 11910); // phone clock jumped forward
  assert.equal(clock.read().samples, 1);
  clock.reset(); assert.equal(clock.read(), null);
  clock.sample(100, 12010); assert.equal(clock.read().samples, 1);
  const wrap = new InputClock(); wrap.sample(0xfffffff0, 10); wrap.sample(4, 30);
  assert.equal(wrap.read().samples, 2, "uint32 wrap is not a clock jump");
  const sliding = new InputClock({ windowMs: 50, maxSamples: 3 });
  for (const [at, received] of [[0,10],[20,35],[40,55],[60,77]]) sliding.sample(at, received);
  assert.equal(sliding.read().samples, 3); assert.equal(sliding.read().offsetMs, 15);
});

test("surface patches are strict, immutable, bounded and preserve controls and drawings", () => {
  const before = controller();
  const patch = { surface: "rhythm", parts: { score: { text: "Perfect", title: null } }, keys: { hit: { badge: "10", selected: null, disabled: true, color: "#abcdef" } } };
  const after = mergeSurfacePatch(before, patch);
  assert.equal(before.surface.root.children[0].text, "Ready");
  assert.equal(after.surface.root.children[0].text, "Perfect");
  assert.equal(after.surface.root.children[0].title, undefined);
  assert.equal(after.surface.root.children[1].keys[0].button, 0);
  assert.equal(after.surface.root.children[1].keys[0].selected, undefined);
  assert.deepEqual(after.surface.root.children.slice(2), before.surface.root.children.slice(2));
  assert.equal(mergeSurfacePatch(before, { surface: "old" }), null);
  const invalid = [null, [], { surface: "" }, { surface: "rhythm", root: {} }, { surface: "rhythm", parts: [] },
    { surface: "rhythm", parts: { score: { text: "x".repeat(513) } } }, { surface: "rhythm", keys: { hit: { label: "x".repeat(97) } } },
    { surface: "rhythm", keys: { hit: { disabled: 1 } } }, { surface: "rhythm", keys: { hit: { event: "cheat" } } },
    { surface: "rhythm", keys: { hit: { color: "red" } } }, JSON.parse('{"surface":"rhythm","keys":{"__proto__":{"label":"x"}}}')];
  for (const bad of invalid) assert.throws(() => validateSurfacePatch(bad), { code: "invalid_surface_patch" });
  assert.throws(() => mergeSurfacePatch(before, { surface: "rhythm", parts: { missing: { text: "No" } } }));
  const duplicates = surface({ id: "dupe", root: keys([{ id: "a" }, { id: "a" }]) });
  assert.throws(() => mergeSurfacePatch(duplicates, { surface: "dupe", keys: { a: { disabled: true } } }));
});

test("surface update bursts coalesce by field and player, deliver the final patch, and cancel on a full view", () => {
  const c = clock(), frames = [];
  const q = new SurfacePatchUpdates((id, patch) => frames.push({ id, patch, at: c.now() }), { now: c.now, later: c.setTimer, cancel: c.clearTimer });
  for (let at = 0; at < 1000; at++) {
    c.tick(at);
    for (const id of ["p1", "p2"]) q.update(id, { surface: "rhythm", parts: { score: { text: String(at) } } });
  }
  for (const id of ["p1", "p2"]) assert.equal(frames.filter(f => f.id === id).length, 20);
  q.update("p1", { surface: "rhythm", keys: { hit: { badge: "Last", selected: null } } });
  c.tick(1000);
  assert.deepEqual(frames.filter(f => f.id === "p1").at(-1).patch, { surface: "rhythm", parts: { score: { text: "999" } }, keys: { hit: { badge: "Last", selected: null } } });
  q.update("p1", { surface: "rhythm", parts: { score: { text: "Cancel" } } });
  q.cancelPending("p1"); const count = frames.length; c.tick(1100); assert.equal(frames.length, count);
  q.close(); assert.equal(c.pending, 0);
});

for (const wire of [true, false]) for (const [hostNew, phoneNew] of [[true,true],[true,false],[false,true]]) {
  test(`direct mixed versions: host ${hostNew ? "new" : "0.2.2"}, phone ${phoneNew ? "new" : "0.2.2"}, ${wire ? "binary" : "JSON"}`, async t => {
    const host = await fixture(t, { features: hostNew ? FEATURES : [] });
    const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, wire, features: phoneNew ? [...FEATURES, "future"] : [] });
    t.after(() => phone.close());
    const welcome = await phone.connect(), negotiated = hostNew && phoneNew;
    assert.deepEqual([...phone.features], negotiated ? FEATURES : []);
    assert.equal(Object.hasOwn(welcome, "features"), negotiated);
    // force=true sends the changed state and an immediate flush. Observe both timed
    // frames before checking the two samples; WebSocket callbacks need not share a turn.
    const pressed = next(host, "input", f => f.input.buttons[0] === 1 && (!negotiated || host.clock(f.playerId)?.samples === 2));
    const input = NEUTRAL(); input.buttons[0] = 1;
    phone.input(input, true, { at: performance.now() - 30 });
    const frame = await pressed;
    assert.ok(Number.isFinite(frame.time) && frame.time <= performance.now());
    assert.equal(host.clock(phone.playerId)?.samples ?? 0, negotiated ? 2 : 0);
    if (negotiated) {
      const status = next(host, "status");
      assert.equal(phone.reportMotion({ tilt: "on", receiving: true }), true);
      assert.deepEqual((await status).motion, { tilt: "on", receiving: true });
      assert.deepEqual(host.players.get(phone.playerId).motion, { tilt: "on", receiving: true });
      assert.equal(phone.reportMotion({ tilt: "on", receiving: true }), false);
      const result = next(host, "view-result"); phone.viewResult("round-1", "fallback");
      assert.deepEqual(await result, { playerId: phone.playerId, id: "round-1", status: "fallback" });
    } else {
      assert.equal(phone.reportMotion({ tilt: "on", receiving: true }), false);
      assert.equal(phone.viewResult("round-1", "shown"), false);
    }
    const full = next(phone, "view", f => f.view.id === "round-1");
    host.setView(phone.playerId, controller()); await full;
    const patch = { surface: "rhythm", parts: { score: { text: "Perfect" } } };
    const patched = next(phone, negotiated ? "surface-patch" : "view");
    assert.equal(host.patchSurface(phone.playerId, patch), true);
    const received = await patched;
    assert.equal(negotiated ? received.parts.score.text : received.view.surface.root.children[0].text, "Perfect");
    host.patchSurface(phone.playerId, { surface: "rhythm", keys: { hit: { badge: "Final" } } });
    const resume = phone.resume, left = next(host, "leave"); phone.close(); await left;
    const back = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false, resume, features: phoneNew ? FEATURES : [] });
    t.after(() => back.close()); const restored = next(back, "view"); await back.connect();
    assert.equal((await restored).view.surface.root.children[1].keys[0].badge, "Final");
    assert.equal(host.clock(back.playerId), null);
  });
}

test("old engine sockets see legacy input and no new diagnostic frames", async t => {
  const host = await fixture(t), c = host.credentials();
  const old = new Session({ ...c, token: c.hostToken, role: "host", features: [], WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => old.close()); await old.connect();
  const phone = Session.fromQR(c.joinURL, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => phone.close()); await phone.connect();
  const diagnostics = []; old.on("status", f => diagnostics.push(f)); old.on("view-result", f => diagnostics.push(f));
  const input = next(old, "device-input", f => f.input.buttons[0] === 1);
  phone.input({ ...NEUTRAL(), buttons: [1, ...Array(15).fill(0)] }, true);
  assert.equal(Object.hasOwn(await input, "time"), false);
  phone.reportMotion({ tilt: "off", receiving: false }); phone.viewResult("one", "shown");
  await sleep(30); assert.deepEqual(diagnostics, []);
});

test("RelayRoom resets timing on seat changes, keeps motion and forwards view results", t => {
  const room = new RelayRoom({ room: "TEST01", joinURL: "http://localhost/join", endpoint: "ws://localhost/ws", hostToken: "example-token" }, class {}, { peer: false, localControllers: false });
  t.after(() => room.close());
  room.session.features = new Set(FEATURES);
  const roster = link => room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true, link, features: FEATURES }] } });
  roster(1);
  const inputs = []; room.on("input", f => inputs.push(f));
  for (let i = 1; i <= 3; i++) room.session.emit("binary", { path: "socket", bytes: new Uint8Array([4,2,112,49,...encodeInput(NEUTRAL(), i, { at: 100 + i })]) });
  assert.equal(room.clock("p1").samples, 3);
  room.session.emit("binary", { path: "socket", bytes: new Uint8Array([4,2,112,49,...encodeInput(NEUTRAL(), 3, { at: 103 })]) });
  assert.equal(room.clock("p1").samples, 3, "a repeat only refreshes liveness");
  const states = []; room.on("status", f => states.push(f));
  room.session.emit("status", { playerId: "p1", motion: { tilt: "denied", receiving: false } });
  assert.equal(room.players.get("p1").motion.tilt, "denied"); assert.equal(states.length, 1);
  const results = []; room.on("view-result", f => results.push(f));
  room.session.emit("view-result", { playerId: "p1", id: "one", status: "unsupported" });
  assert.equal(results[0].status, "unsupported");
  roster(2); assert.equal(room.clock("p1"), null); assert.equal(room.players.get("p1").motion, undefined);
  assert.ok(inputs.every(f => Number.isFinite(f.time)));
});

test("terminal QR text reconstructs to a readable join QR at both sizes", async t => {
  const host = await fixture(t);
  for (const small of [false, true]) {
    const text = await host.qrText({ small }), lines = text.trimEnd().split("\n");
    assert.match(text, /█/); assert.doesNotMatch(text, /\x1b/);
    const scale = 4, width = small ? lines[0].length : lines[0].length / 2, height = lines.length * (small ? 2 : 1);
    const pixels = new Uint8ClampedArray(width * height * scale * scale * 4);
    for (let y = 0; y < height * scale; y++) for (let x = 0; x < width * scale; x++) {
      const line = lines[Math.floor(y / scale / (small ? 2 : 1))], char = line[small ? Math.floor(x / scale) : Math.floor(x / scale) * 2];
      const white = small ? char === "█" || char === ((Math.floor(y / scale) % 2) ? "▄" : "▀") : char === "█";
      const at = (y * width * scale + x) * 4; pixels[at] = pixels[at+1] = pixels[at+2] = white ? 255 : 0; pixels[at+3] = 255;
    }
    assert.equal(jsQR(pixels, width * scale, height * scale)?.data, host.credentials().joinURL);
  }
});
