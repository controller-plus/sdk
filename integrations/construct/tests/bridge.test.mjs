import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { startHost } from "../sample/host.mjs";
import { builtAddon } from "./harness/build-once.mjs";

// The bridge ships bundled in the built add-on's instance.js (with its .js SDK copy). Import that copy, not the checkout.
const { modules } = builtAddon();   // the unbundled copy of the built tree; the shipped runtime is the same code bundled into instance.js
const built = await import(new URL(`file://${modules}/c3runtime/bridge.js`).href);
const builtSDK = await import(new URL(`file://${modules}/c3runtime/sdk/relay-host.js`).href);
const good = { endpoint: "ws://127.0.0.1:49076/ws", room: "ROOM01", hostToken: "t".repeat(32), joinURL: "http://127.0.0.1:49076/join#v=1&room=ROOM01&token=p" };

// These tests use fakes: they are synthetic, not a real host or the hosted relay.
test("credentials: only values a host could have issued", () => {
  assert.deepEqual(Object.keys(built.validateCredentials(good)).sort(), ["endpoint", "hostToken", "joinURL", "room"]);
  for (const bad of [null, "x", { ...good, endpoint: "http://127.0.0.1/ws" }, { ...good, endpoint: "ws://example.com/ws" }, { ...good, endpoint: "ws://user:pw@127.0.0.1/ws" },
    { ...good, room: "../x" }, { ...good, room: "" }, { ...good, hostToken: "short" }, { ...good, hostToken: "a b".repeat(10) }, { ...good, joinURL: "javascript:alert(1)" }]) {
    assert.throws(() => built.validateCredentials(bad), Error, JSON.stringify(bad)?.slice(0, 60));
  }
  assert.doesNotThrow(() => built.validateCredentials({ ...good, endpoint: "wss://game.example/ws", joinURL: "https://game.example/join" }), "TLS hosts are fine anywhere");
});

test("hosted room: options reach createRoom, bounded, over WebSocket only", async () => {
  let seen;
  class FakeRoom extends EventEmitter { constructor() { super(); this.players = new Map(); this.session = new EventEmitter(); this.joinURL = "https://example.test/join#x"; this.code = "R1"; this.closed = 0; }
    close() { this.closed++; } }
  const fake = new FakeRoom();
  const events = [];
  const bridge = new built.ControllerPlusBridge({ sdk: { createRoom: async (o) => { seen = o; return fake; } }, emit: (t, d) => events.push(t) });
  await bridge.openHosted({ gameId: "My Game!!", gameName: "x".repeat(200), maxPlayers: 99, relay: "https://relay.example/path?x" });
  assert.equal(seen.maxPlayers, 16);
  assert.equal(seen.peer, false, "no WebRTC claim: the plugin uses the WebSocket route");
  assert.equal(seen.localControllers, false);
  assert.equal(seen.relay, "https://relay.example", "only the origin of the relay address is used");
  assert.ok(seen.game.name.length <= 80 && seen.game.id.length <= 48);
  assert.equal(bridge.status, "open");
  assert.equal(bridge.roomCode, "R1");
  assert.ok(events.includes("ready"));
  bridge.close();
  assert.equal(fake.closed, 1, "close() ends the room");
  assert.equal(bridge.status, "closed");
  await assert.rejects(new built.ControllerPlusBridge({ sdk: { createRoom: async () => { throw Object.assign(new Error("room_limit"), { code: "room_limit" }); } } }).openHosted({}), /room_limit/);
  await assert.rejects(new built.ControllerPlusBridge({ sdk: {} }).openHosted({ relay: "ftp://x" }), /relay/i);
});

test("host token never appears in errors or events", async () => {
  const token = "SECRET" + "x".repeat(30);
  const events = [];
  const bridge = new built.ControllerPlusBridge({ sdk: builtSDK, emit: (t, d) => events.push([t, d]),
    WebSocketImpl: class { constructor(url) { throw new Error("cannot reach " + url + " with " + token); } } });
  await assert.rejects(bridge.openLocal({ ...good, hostToken: token }), (e) => !e.message.includes(token) && e.message.includes("[host token]"));
  assert.ok(!bridge.lastError.includes(token));
  assert.ok(!JSON.stringify(events).includes(token));
  assert.equal(bridge.status, "error");
});

test("credentials address: loopback http or https only, bounded and checked", async () => {
  const make = (fetchImpl) => new built.ControllerPlusBridge({ sdk: builtSDK, fetchImpl });
  await assert.rejects(make(async () => { throw new Error("must not fetch"); }).openLocalFromURL("http://192.168.1.5/host-credentials"), /on this computer/);
  await assert.rejects(make(async () => { throw new Error("must not fetch"); }).openLocalFromURL("ftp://127.0.0.1/x"), /http/);
  await assert.rejects(make(async () => ({ ok: false, status: 403 })).openLocalFromURL("http://127.0.0.1:49076/host-credentials"), /403/);
  await assert.rejects(make(async () => ({ ok: true, text: async () => "x".repeat(5000) })).openLocalFromURL("http://127.0.0.1:49076/h"), /too large/);
  await assert.rejects(make(async () => ({ ok: true, text: async () => "not json" })).openLocalFromURL("http://127.0.0.1:49076/h"));
  let init;
  await assert.rejects(make(async (u, i) => { init = i; return { ok: true, text: async () => JSON.stringify({ ...good, room: "!" }) }; }).openLocalFromURL("http://127.0.0.1:49076/h"), /room code/);
  assert.equal(init.credentials, "omit"); assert.equal(init.cache, "no-store");
});

test("sample host: credentials only for this computer and allowed origins; nothing private reaches a page", async (t) => {
  const app = await startHost({ port: 49077, constructOrigins: ["http://localhost:50000"] });
  t.after(() => app.close());
  const token = app.host.credentials().hostToken;
  const get = (p, headers = {}) => new Promise((resolve, reject) => http.get({ host: "127.0.0.1", port: 49077, path: p, headers }, (res) => {
    let body = ""; res.on("data", (c) => body += c); res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on("error", reject));
  assert.equal((await get("/host-credentials")).status, 200, "a local tool without an Origin header");
  const allowed = await get("/host-credentials", { Origin: "http://localhost:50000" });
  assert.equal(allowed.status, 200); assert.equal(allowed.headers["access-control-allow-origin"], "http://localhost:50000");
  assert.equal(allowed.headers["cache-control"], "no-store");
  const other = await get("/host-credentials", { Origin: "https://evil.example" });
  assert.equal(other.status, 403); assert.ok(!other.headers["access-control-allow-origin"]); assert.ok(!other.body.includes(token));
  for (const p of ["/", "/players.json", "/qr.svg", "/join"]) { const r = await get(p); assert.ok(!r.body.includes(token), p + " must not carry the host token"); }
  assert.equal((await get("/qr.svg")).headers["content-type"], "image/svg+xml");
  await assert.rejects(startHost({ port: 49078, constructOrigins: ["http://localhost:50000/path"] }), /origins/);
  await assert.rejects(startHost({ port: 80 }), /PORT/);
});
