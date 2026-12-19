import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { ControllerHost } from "../adapters/node-host.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { Session } from "../src/client.mjs";
import { privateView } from "../src/instruments.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { decodeInput } from "../src/wire.mjs";
import { surface, column, lcd, keys, normalizeSurface } from "../src/surface.mjs";

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent = [];
  send(data) { this.sent.push(typeof data === "string" ? JSON.parse(data) : data); }
  close(code) { if (this.readyState !== 1) return; this.readyState = 3; this.emit("close", { code }); }
  terminate() { this.close(1006); }
  ping() {}
  receive(frame) { this.emit("message", Buffer.from(JSON.stringify({ v: 1, ...frame })), false); }
}
const card = text => surface({ id: "role", root: lcd({ id: "role", text, secret: true }) });
function fixture(t, kind) {
  let host, socket, id, view, patch, remove, sentViews;
  if (kind === "direct") {
    host = new ControllerHost({ server: http.createServer(), origin: "http://127.0.0.1:49200" });
    socket = new Socket(); host.accept(socket);
    socket.receive({ type: "hello", role: "player", room: host.room, token: host.joinToken, features: ["surface-patch", "view-result"] });
    socket.sent.length = 0;
    id = socket.playerId;
    view = value => host.setView(id, value);
    patch = value => host.patchSurface(id, value);
    remove = () => host.remove(id);
    sentViews = () => socket.sent.filter(f => f.type === "view").map(f => f.view);
  } else {
    host = new RelayRoom({ room: "ROOM01", endpoint: "ws://127.0.0.1:49200/ws", hostToken: "t".repeat(32) }, class {}, { peer: false, localControllers: false });
    socket = host.session.socket = new Socket(); host.session.ready = true;
    host.session.features.add("surface-patch");
    host.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true, features: ["surface-patch", "view-result"] }] } });
    id = "p1";
    view = value => host.view(id, value);
    patch = value => host.patchSurface(id, value);
    remove = () => host.remove(id);
    sentViews = () => socket.sent.filter(f => f.command === "view").map(f => f.payload.view);
  }
  t.after(() => host.close());
  return { host, socket, id, view, patch, remove, sentViews };
}

for (const kind of ["direct", "relay"]) {
  test(`${kind}: R1/R2 full views survive pressure without an explicit resend`, async t => {
    const f = fixture(t, kind);
    f.view(card("Before"));
    f.socket.bufferedAmount = 250000;
    f.view(card("After"));
    assert.equal(f.sentViews().at(-1).surface.root.text, "Before");
    f.socket.bufferedAmount = 0;
    await sleep(120);
    assert.equal(f.socket.readyState, 1);
    assert.equal(f.sentViews().at(-1).surface.root.text, "After");
  });

  test(`${kind}: a pending full view absorbs patches and is superseded by the newest view`, async t => {
    const f = fixture(t, kind);
    f.socket.bufferedAmount = 250000;
    for (let i = 0; i < 200; i++) f.view(card(`Older ${i}`));
    f.patch({ surface: "role", parts: { role: { text: "Patched" } } });
    f.view(card("Newest"));
    f.patch({ surface: "role", parts: { role: { text: "Final" } } });
    f.socket.bufferedAmount = 0;
    await sleep(120);
    assert.deepEqual(f.sentViews().map(v => v.surface.root.text), ["Final"]);
    assert.equal(f.socket.sent.some(f => f.type === "surface-patch" || f.command === "surface-patch"), false, "patches must wait for their full view");
  });

  test(`${kind}: removal cancels a pending view and close cancels retries`, async t => {
    const f = fixture(t, kind);
    f.socket.bufferedAmount = 262144;
    f.view(card("Must not arrive"));
    f.remove();
    f.socket.bufferedAmount = 0;
    await sleep(120);
    assert.equal(f.sentViews().some(v => v.surface?.root.text === "Must not arrive"), false);
    if (kind === "relay") assert.equal(f.socket.sent.filter(f => f.command === "remove").length, 1);
    await f.host.close();
    const count = f.socket.sent.length;
    await sleep(60);
    assert.equal(f.socket.sent.length, count);
  });
}

test("relay: R3 removal uses reserved capacity and survives a completely full socket", async t => {
  const f = fixture(t, "relay");
  f.socket.bufferedAmount = 250000;
  f.remove();
  assert.equal(f.socket.sent.filter(f => f.command === "remove").length, 1, "removal has reserved capacity");
  f.host.session.emit("state", { room: { players: [] } });
  f.host.session.emit("state", { room: { players: [{ id: "p2", connected: true }] } });
  f.socket.bufferedAmount = 262144;
  f.host.remove("p2");
  f.host.remove("p2");
  f.host.view("p2", card("Removed"));
  f.socket.bufferedAmount = 0;
  await sleep(120);
  assert.deepEqual(f.socket.sent.filter(f => f.command === "remove").map(f => f.payload.playerId), ["p1", "p2"]);
  assert.equal(f.socket.sent.some(f => f.command === "view" && f.payload.playerId === "p2"), false);
  for (let i = 0; i < 100; i++) f.host.remove(`unknown-${i}`);
  assert.equal(f.host.removing.size, 1, "only an existing seat can retain a removal");
});

test("relay: reconnect replays pending removals and the latest view only after the roster", async t => {
  const f = fixture(t, "relay");
  f.socket.bufferedAmount = 262144;
  f.view(card("Latest"));
  f.host.session.emit("state", { room: { players: [{ id: "p1", connected: true }, { id: "p2", connected: true }] } });
  f.host.remove("p2");
  f.host.session.ready = false;
  f.host.session.emit("disconnected", {});
  f.socket.bufferedAmount = 0;
  f.host.session.ready = true;
  f.host.session.emit("welcome", {});
  await sleep(60);
  assert.equal(f.socket.sent.length, 0, "reconnect must wait for the authoritative roster");
  f.host.session.emit("state", { room: { players: [{ id: "p1", connected: true }, { id: "p2", connected: true }] } });
  await sleep(60);
  assert.deepEqual(f.sentViews().map(v => v.surface.root.text), ["Latest"]);
  assert.equal(f.socket.sent.filter(f => f.command === "remove" && f.payload.playerId === "p2").length, 1);
});

test("R4 strict validation rejects a nested empty tray at its own path; receivers remain tolerant", () => {
  const view = surface({ id: "empty-tray", root: column([lcd({ text: "Choose a card" }), keys([])]) });
  assert.equal(normalizeSurface(view.surface).root.children.length, 1);
  assert.throws(() => privateView(view), e => e.code === "invalid_view" && e.path === "surface.root.children[1].keys");
  const root = surface({ id: "empty-root", root: keys([]) });
  assert.throws(() => privateView(root), e => e.code === "invalid_view" && e.path === "surface.root.keys");
});

function sessionFixture(t) {
  const session = new Session({ endpoint: "ws://127.0.0.1:49200/ws", room: "ROOM01", token: "t".repeat(32), peer: false });
  session.socket = new Socket(); session.ready = true; session.features.add("motion-state"); session.statusFrames = true;
  t.after(() => session.close());
  return session;
}

test("R6 an identical rejected motion report is immediately retryable", t => {
  const s = sessionFixture(t), motion = { tilt: "on", receiving: true };
  s.socket.bufferedAmount = 250000;
  assert.equal(s.reportMotion(motion), false);
  s.socket.bufferedAmount = 0;
  assert.equal(s.reportMotion(motion), true);
  assert.equal(s.reportMotion(motion), false);
  assert.deepEqual(s.socket.sent.filter(f => f.type === "status").map(f => f.motion), [motion]);
});

test("R6 motion and network reports automatically retry only their latest state", async t => {
  const s = sessionFixture(t), motion = { tilt: "on", receiving: true };
  s.socket.bufferedAmount = 250000;
  for (let i = 0; i < 200; i++) {
    s.reportMotion({ tilt: "off", receiving: false });
    s.setNetwork("cellular");
  }
  s.reportMotion(motion); s.setNetwork("wifi");
  s.socket.bufferedAmount = 0;
  await sleep(120);
  const statuses = s.socket.sent.filter(f => f.type === "status");
  assert.deepEqual(statuses.filter(f => f.motion).map(f => f.motion), [motion]);
  assert.deepEqual(statuses.filter(f => f.network).map(f => f.network), ["wifi"]);
  s.reportMotion(motion); s.setNetwork("wifi");
  await sleep(60);
  assert.equal(s.socket.sent.filter(f => f.type === "status").length, 2);
});

for (const wire of [false, true]) test(`a final ${wire ? "binary" : "JSON"} release survives pressure beyond its repeat window`, async t => {
  const s = sessionFixture(t); s.wire = wire;
  const held = NEUTRAL(); held.buttons[0] = 1;
  s.input(held);
  s.socket.bufferedAmount = 262144;
  s.input(NEUTRAL());
  await sleep(500);
  s.socket.bufferedAmount = 0;
  await sleep(120);
  const inputs = s.socket.sent.filter(f => wire ? f instanceof Uint8Array : f.type === "input");
  assert.equal(wire ? decodeInput(inputs.at(-1)).input.buttons[0] : inputs.at(-1).buttons[0], 0);
});
