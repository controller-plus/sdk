// The Room API fixture that the Unity lobby test uses, checked on its own with a plain WebSocket game and a protocol phone.
import test from "node:test";
import assert from "node:assert/strict";
import { WebSocket } from "ws";
import { Session } from "../src/client.mjs";
import { startRoomRelay } from "../scripts/unity-lobby-relay.mjs";

const post = (relay, body) => fetch(relay.origin + "/relay/api/rooms", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const frames = ws => { const list = []; ws.on("message", raw => list.push(JSON.parse(raw.toString()))); return list; };
const until = async (check, what) => { for (let i = 0; i < 100; i++) { const v = check(); if (v) return v; await new Promise(r => setTimeout(r, 20)); } throw new Error("Missing " + what); };

test("the fixture opens a room, seats a phone, rotates the link and ends on the game's command", async t => {
  const relay = await startRoomRelay();
  t.after(() => relay.close());
  assert.equal((await post(relay, { game: { id: "Bad Id", name: "x" } })).status, 400);
  const created = await (await post(relay, { game: { id: "my-game", name: "My Game" }, maxPlayers: 2 })).json();
  assert.match(created.joinCode, /^[A-Z0-9]{6}$/);
  const game = new WebSocket(created.endpoint), seen = frames(game);
  await new Promise(r => game.on("open", r));
  game.send(JSON.stringify({ v: 1, type: "hello", role: "host", room: created.room, token: created.hostToken }));
  await until(() => seen.find(f => f.type === "welcome"), "welcome");
  const phone = Session.fromQR(created.joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false, name: "Ann" });
  await phone.connect();
  const pressed = NEUTRALPRESS(phone);
  await until(() => seen.find(f => f.type === "device-input" && f.input.buttons[0] === 1), "input " + pressed);
  game.send(JSON.stringify({ v: 1, type: "command", command: "rotate" }));
  const next = await until(() => seen.find(f => f.type === "join-token"), "join-token");
  assert.notEqual(next.token, new URLSearchParams(new URL(created.joinURL).hash.slice(1)).get("token"));
  const stale = Session.fromQR(created.joinURL, { WebSocketImpl: WebSocket, reconnect: false, peer: false });
  await assert.rejects(stale.connect());
  assert.equal(relay.rooms.size, 1);
  game.send(JSON.stringify({ v: 1, type: "command", command: "end" }));
  await until(() => relay.rooms.size === 0, "end");
  phone.close(); game.close();
});

test("the fixture refuses a wrong host token", async t => {
  const relay = await startRoomRelay();
  t.after(() => relay.close());
  const created = await (await post(relay, { game: { id: "g", name: "G" } })).json();
  const game = new WebSocket(created.endpoint), seen = frames(game);
  await new Promise(r => game.on("open", r));
  game.send(JSON.stringify({ v: 1, type: "hello", role: "host", room: created.room, token: "wrong" }));
  assert.equal((await until(() => seen.find(f => f.type === "error"), "error")).code, "unauthorized");
});

function NEUTRALPRESS(phone) { const input = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }; input.buttons[0] = 1; phone.input(input, true); return "press"; }
