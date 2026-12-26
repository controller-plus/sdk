import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { validateInstruments } from "../src/protocol.mjs";
import { InstrumentUpdates, mergeInstruments, privateView } from "../src/instruments.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { gamepadInstruments } from "../web/surface-layout.mjs";
import { paintCaptions, paintReadout, padTheme } from "../web/gamepad-paint.mjs";
import { padLayout, screenFit } from "../web/gamepad-layout.mjs";
import { STANDARD_LABELS } from "../src/controls.mjs";

function clock() {
  let at = 0, id = 0;
  const timers = new Map();
  return {
    options: { now: () => at, later: (fn, ms) => { timers.set(++id, { fn, at: at + ms }); return id; }, cancel: id => timers.delete(id) },
    tick(time) { while (true) { const next = [...timers].sort((a,b) => a[1].at-b[1].at)[0];
      if (!next || next[1].at > time) break; timers.delete(next[0]); at = next[1].at; next[1].fn(); } at = time; },
    get at() { return at; }, get pending() { return timers.size; },
  };
}
const invalid = [null, [], true, 1, "text", { nope: 0 }, { rpm: NaN }, { rpm: Infinity }, { rpm: -.01 }, { rpm: 1.01 }, { rpm: "1" },
  { shift: 1 }, { stall: "true" }, { lcd: "one" }, { lcd: ["a", "b", "c", "d"] }, { lcd: ["a".repeat(21)] },
  { lcd: ["line\nbreak"] }, { lcd: ["é"] }, { lcd: ["\x7f"] }, { lcd: [1] }, { lcd: new Array(1) },
  { attitude: [] }, { attitude: {} }, { attitude: { roll: 0 } }, { attitude: { roll: true, pitch: 0 } },
  { attitude: { roll: 180.1, pitch: 0 } }, { attitude: { roll: 0, pitch: -90.1 } },
  { attitude: { roll: 0, pitch: NaN } }, { attitude: { roll: 0, pitch: Infinity } }, { attitude: { roll: 0, pitch: 0, yaw: 0 } }];

test("instruments validate strict types, ASCII, lengths and degree boundaries before serialization", () => {
  for (const bad of invalid) assert.throws(() => validateInstruments(bad), { code: "invalid_instruments" }, JSON.stringify(bad));
  for (const roll of [-180, 0, 180]) for (const pitch of [-90, 0, 90]) {
    const valid = { rpm: 0, shift: false, stall: true, lcd: ["", "~ !09Az"], attitude: { roll, pitch } };
    assert.deepEqual(validateInstruments(valid), valid);
  }
  assert.deepEqual(validateInstruments({ lcd: [], attitude: null, rpm: null, shift: null, stall: null }),
    { lcd: [], attitude: null, rpm: null, shift: null, stall: null });
  // A full view keeps only valid fields: clients always ignored the rest, and older games may send
  // extra keys or a value slightly out of range (patches stay strict).
  assert.deepEqual(privateView({ kind: "gamepad", instruments: { rpm: NaN } }).instruments, {});
  assert.deepEqual(privateView({ kind: "gamepad", instruments: { rpm: 1.02, gear: 3, shift: true } }).instruments, { shift: true });
});

test("patches merge independent fields, null deletes, and caller objects cannot change a saved readout", () => {
  const before = { rpm: .4, shift: true, lcd: ["LAP 1/3"], attitude: { roll: 0, pitch: 0 } };
  const patch = { lcd: ["LAP 2/3"], shift: null, attitude: { roll: 25, pitch: 8 } };
  const next = mergeInstruments(before, patch);
  patch.lcd[0] = "changed"; patch.attitude.roll = 90;
  assert.deepEqual(next, { rpm: .4, lcd: ["LAP 2/3"], attitude: { roll: 25, pitch: 8 } });
  assert.equal(before.lcd[0], "LAP 1/3");
  assert.deepEqual(mergeInstruments(next, { lcd: null, attitude: null, rpm: null }), {});
});

test("a burst sends no more than 20 updates per second per player, including the last value", () => {
  const c = clock(), frames = [], latest = new Map();
  const q = new InstrumentUpdates(id => frames.push({ id, at: c.at, value: latest.get(id) }), c.options);
  for (let ms = 0; ms < 1000; ms++) {
    c.tick(ms); latest.set("p1", ms); q.update("p1"); latest.set("p2", ms); q.update("p2");
  }
  for (const id of ["p1", "p2"]) assert.equal(frames.filter(f => f.id === id).length, 20);
  c.tick(1000);
  for (const id of ["p1", "p2"]) {
    const sent = frames.filter(f => f.id === id);
    assert.equal(sent.at(-1).value, 999);
    assert.ok(sent.slice(1).every((f,i) => f.at - sent[i].at >= 50));
  }
  latest.set("p1", 1001); q.update("p1"); q.forget("p1"); q.close();
  assert.equal(c.pending, 0);
});

function relay(t) {
  const room = new RelayRoom({ room: "READ01", joinURL: "https://example.test/join", hostToken: "t".repeat(32), endpoint: "wss://example.test/ws" }, class {}, { peer: false, localControllers: false, game: { name: "Readouts" } });
  const c = clock(), frames = [];
  room.session.command = (command, payload) => frames.push({ command, payload: structuredClone(payload), at: c.at });
  room.instrumentUpdates.close();
  room.instrumentUpdates = new InstrumentUpdates(id => room.session.command("view", { playerId: id, view: room.views.get(id) }), c.options);
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Driver", connected: true }] } });
  t.after(() => room.close());
  return { room, c, frames };
}

test("RelayRoom patches preserve the view, coalesce, survive roster changes and host reconnect, and clear with a full view", t => {
  const { room, c, frames } = relay(t);
  room.view("p1", { kind: "gamepad", title: "Race", hint: "Keep this hint", modes: ["wheel", "gamepad"], completeControls: true, instruments: { stall: true } });
  room.instruments("p1", { rpm: .2, lcd: ["LAP 1/3"] });
  room.instruments("p1", { rpm: .8, lcd: ["LAP 2/3"] });
  room.instruments("p1", { stall: null });
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Driver renamed", connected: false }] } });
  c.tick(50);
  const view = frames.at(-1).payload.view;
  assert.deepEqual(view, { kind: "gamepad", title: "Race", hint: "Keep this hint", modes: ["wheel", "gamepad"], completeControls: true, instruments: { rpm: .8, lcd: ["LAP 2/3"] } });
  room.session.emit("welcome", {});
  assert.deepEqual(frames.at(-1).payload.view, view);
  room.instruments("p1", { lcd: ["Queued"] });
  room.view("p1", { kind: "waiting", title: "Next race" });
  const count = frames.length; c.tick(150); assert.equal(frames.length, count);
  assert.equal(room.instruments("p1", { rpm: 0 }), false);
  assert.equal(room.instruments("missing", { lcd: ["ignore"] }), false);
  room.players.set("pad1", { source: "gamepad" });
  assert.equal(room.instruments("pad1", { rpm: 0 }), false);
  for (const bad of invalid) assert.throws(() => room.instruments("p1", bad));
  room.session.emit("state", { room: { players: [] } });
  assert.equal(room.views.has("p1"), false);
});

test("RelayRoom default gamepad view and full-view budget are preserved atomically", t => {
  const { room, c, frames } = relay(t);
  room.instruments("p1", { rpm: .7 });
  assert.equal(frames.at(-1).payload.view.title, "Readouts");
  room.instruments("p1", { lcd: null });
  const count = frames.length; c.tick(100); assert.equal(frames.length, count, "no-op patches send nothing");
  room.view("p1", { kind: "gamepad", text: "a".repeat(13960) });
  const previous = room.views.get("p1");
  assert.throws(() => room.instruments("p1", { lcd: ["x".repeat(20)] }), RangeError);
  assert.equal(room.views.get("p1"), previous);
});

function event(session, name, predicate = () => true) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { off(); reject(new Error(`Missing ${name}`)); }, 2000);
    const off = session.on(name, frame => { if (predicate(frame)) { clearTimeout(timer); off(); resolve(frame); } });
  });
}
test("ControllerHost remembers the latest merged view before a phone reconnects, including a queued update", async t => {
  const server = http.createServer(); await new Promise(r => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); await new Promise(r => server.close(r)); });
  const url = host.credentials().joinURL;
  const phone = Session.fromQR(url, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => phone.close()); await phone.connect();
  const id = phone.playerId;
  host.setView(id, { kind: "gamepad", title: "Flight", hint: "Keep flying", faceLabels: { "face.south": "OK" }, instruments: { rpm: .3 } });
  host.instruments(id, { lcd: ["SPD 240 ALT 1200"], attitude: { roll: 30, pitch: 10 } });
  host.instruments(id, { rpm: .9 });
  assert.equal(host.players.get(id).view.instruments.rpm, .9);
  const resume = phone.resume; const left = new Promise(r => host.once("leave", r)); phone.close(); await left;
  host.instruments(id, { lcd: ["RINGS 4/8"], attitude: null });
  const next = Session.fromQR(url, { WebSocketImpl: WebSocket, reconnect: false, resume });
  t.after(() => next.close()); const restored = event(next, "view"); await next.connect();
  const view = (await restored).view;
  assert.equal(next.playerId, id); assert.equal(view.hint, "Keep flying"); assert.deepEqual(view.faceLabels, { "face.south": "OK" });
  assert.deepEqual(view.instruments, { rpm: .9, lcd: ["RINGS 4/8"] });
  for (const bad of invalid) assert.throws(() => host.instruments(id, bad));
  // Full views drop invalid fields instead of failing.
  host.setView(id, { kind: "gamepad", instruments: { lcd: ["bad\ntext"], rpm: 0.5 } });
  assert.deepEqual(host.players.get(id).view.instruments, { rpm: 0.5 });
  host.instruments(id, { rpm: null, lcd: null });
  assert.deepEqual(host.players.get(id).view.instruments, {});
  const delivered = event(next, "view", f => f.view.instruments?.lcd?.[0] === "Final");
  host.instruments(id, { lcd: ["Final"] }); await delivered;
  host.instruments(id, { lcd: ["Discard"] }); host.setView(id, { kind: "waiting", title: "Done" });
  assert.equal(host.instrumentUpdates.entries.get(id).timer, null);
  assert.equal(host.instruments(id, { rpm: 0 }), false);
  host.setDefaultView({ kind: "gamepad", instruments: { attitude: { roll: Infinity, pitch: 0 } } });
  assert.deepEqual(host.defaultView.instruments, {});
});

test("browser validates each incoming readout and falls back for null, missing or invalid data", () => {
  const parse = instruments => gamepadInstruments({ kind: "gamepad", instruments });
  assert.deepEqual(parse({ lcd: ["Mixed case 123!?"], attitude: { roll: -180, pitch: 90 } }).lcd, ["Mixed case 123!?"]);
  assert.deepEqual(parse({ lcd: [], attitude: { roll: 0, pitch: 0 } }).attitude, { roll: 0, pitch: 0 });
  for (const bad of invalid.filter(v => v && !Array.isArray(v) && typeof v === "object")) {
    if ("lcd" in bad) assert.equal(parse(bad).lcd, null);
    if ("attitude" in bad) assert.equal(parse(bad).attitude, null);
  }
  for (const value of [null, {}]) { assert.equal(parse(value).lcd, null); assert.equal(parse(value).attitude, null); }
});

test("pixel readouts fit phone LCDs and truncate long lines without overflowing or changing the input", () => {
  for (const [w,h] of [[200,120],[210,65],[135,48]]) {
    const drawn = [], input = ["WWWWWWWWWWWWWWWWWWWW", "Mixed case 123!?", "TIME 01:23.45"];
    const ctx = { save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
      measureText(value) { return { width: value.length * parseFloat(this.font.split(" ")[1]) * .9 }; },
      fillText(value,x,y) { drawn.push({value,x,y,width:this.measureText(value).width}); } };
    paintReadout(ctx,{x:0,y:0,w,h},"#123",input);
    assert.equal(drawn.length,3);
    assert.ok(drawn.every(line => line.value.length<=20 && line.x>=0 && line.x+line.width<=w && line.y>0 && line.y<h));
    assert.equal(input[0].length,20);
  }
});

test("a caption that only repeats the word on its key is left out", () => {
  const words = { "face.south": "BOOST", "face.east": "BRAKE", "face.west": "DRIFT", "face.north": "RESET" };
  const captions = { "stick.left": "Steer", "face.south": "Boost", "face.east": " brake ", "face.west": "Hold to drift", "face.north": "Back on track" };
  const drawn = (layout, labels, given = captions) => {
    const out = new Set(), noop = () => {};
    const ctx = new Proxy({ measureText: word => ({ width: word.length * 8 }), fillText: word => out.add(word) }, { get: (o, key) => key in o ? o[key] : noop, set: () => true });
    paintCaptions(ctx, padLayout({ screen: screenFit(1000, 450), ...layout }), padTheme("classic"), given, labels);
    return [...out].sort();
  };
  const parts = { left: "stick", right: "buttons-4", shoulders: "none" };
  // The keys say BOOST and BRAKE themselves. A caption that says more, or that names a stick, stays.
  for (const [layout, stick] of [[{ complete: true }, ["STEER"]], [{ parts }, ["STEER"]], [{}, []]]) {
    assert.deepEqual(drawn(layout, words), ["BACK ON TRACK", "HOLD TO DRIFT", ...stick], JSON.stringify(layout));
    assert.deepEqual(drawn(layout, STANDARD_LABELS), [" BRAKE ", "BACK ON TRACK", "BOOST", "HOLD TO DRIFT", ...stick], JSON.stringify(layout));
  }
  // A game's small gamepad names its own buttons; those names count as well.
  const compact = { move: "stick", buttons: [{ id: "face.south", label: "Jump" }, { id: "face.east", label: "Dash" }] };
  assert.deepEqual(drawn({ compact }, words, { "face.south": "JUMP", "face.east": "Fire" }), ["FIRE"]);
});

test("LCD fitting preserves an entire valid action even if the canvas rounds the font up", () => {
  // A font change can shift the measurement by a fraction of one pixel.
  const words = ["BLOCK JAM", "P1 PHONE", "Release at the top"];
  const drawn = [];
  const ctx = {
    save() {}, restore() {}, beginPath() {}, rect() {}, clip() {},
    measureText(s) { return { width: s.length * Math.ceil(parseFloat(this.font.split(" ")[1]) * 8) / 8 }; },
    fillText(s, x) { drawn.push(s); assert.ok(x + this.measureText(s).width <= 187.151); },
  };
  paintReadout(ctx, {x:0, y:0, w:197, h:90}, "#123", words);
  assert.deepEqual(drawn, words);
});
