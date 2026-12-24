import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { Session } from "../../../src/client.mjs";
import { waitFor } from "../../../testing/index.mjs";
import { startHost } from "../sample/host.mjs";
import { builtAddon } from "./harness/build-once.mjs";
import { startRuntime } from "./harness/runtime-host.mjs";

const sheet = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "harness/events-sheet.mjs");

// One runtime of each kind: a second one in the same thread would meet the first one's classes.
async function open(t, port, mode) {
  const { stage } = builtAddon();
  const app = await startHost({ port }), rt = await startRuntime({ mode, stage, sheet });
  t.after(async () => { await rt.call("act", "CloseRoom"); await rt.stop(); await app.close(); });
  await rt.call("act", "OpenLocalRoomFromURL", `http://127.0.0.1:${port}/host-credentials`);
  await waitFor(async () => rt.call("cnd", "IsRoomOpen"));
  return { app, rt };
}

test("an error inside On player joined leaves that event with its own player", { timeout: 30000 }, async (t) => {
  const { app, rt } = await open(t, 49076, "main");
  const ada = Session.fromQR(app.host.credentials().joinURL, { name: "Ada", peer: false, reconnect: false, WebSocketImpl: WebSocket });
  await ada.connect(); t.after(() => ada.close());
  await waitFor(async () => (await rt.vars()).after.length === 1);
  const { errors, after } = await rt.vars();
  assert.equal(errors, 1, "the empty list of choices is an error");
  assert.deepEqual(after, [ada.playerId], "no player would have meant every player");
  assert.equal(await rt.call("exp", "CurrentPlayer"), "", "outside an event there is none");
});

test("a code on the screen is always the current one, and goes with the room", { timeout: 30000 }, async (t) => {
  const { app, rt } = await open(t, 49077, "worker");
  const shown = () => rt.domMessages.filter((m) => m.name === "show-qr").map((m) => m.data.joinURL);
  await rt.call("act", "ShowQROverlay", 300);
  assert.equal(shown().length, 1);
  app.host.rotateInvitation();
  await waitFor(async () => shown().length === 2);
  assert.notEqual(shown()[1], shown()[0]); assert.equal(shown()[1], app.host.credentials().joinURL);
  await rt.call("act", "HideQROverlay");
  app.host.rotateInvitation();
  await new Promise((r) => setTimeout(r, 300));
  assert.equal(shown().length, 2, "a hidden code stays hidden");
  await rt.call("act", "ShowQROverlay", 300);
  await rt.call("act", "CloseRoom");
  assert.equal(rt.domMessages.at(-1).name, "hide-qr", "nobody can join a closed room");
});
