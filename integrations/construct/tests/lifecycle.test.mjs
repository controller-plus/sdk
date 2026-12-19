import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { Session } from "../../../src/client.mjs";
import { NEUTRAL } from "../../../src/controls.mjs";
import { waitFor } from "../../../testing/index.mjs";
import { startHost } from "../sample/host.mjs";
import { builtAddon } from "./harness/build-once.mjs";
import { startRuntime } from "./harness/runtime-host.mjs";

const sheet = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../sample/event-sheet.mjs");
const held = (...i) => { const s = NEUTRAL(); for (const n of i) s.buttons[n] = 1; return s; };

// The game connects to a host that already has a phone seated and holding a button; then the game's own
// connection to the host drops and returns. Neither replay of the held button is a press.
for (const [mode, port] of [["main", 49074], ["worker", 49075]]) {
  test(`${mode} mode: held buttons replayed by the host are not presses; connection loss releases and recovers`, { timeout: 60000 }, async (t) => {
    const { stage } = builtAddon();
    const app = await startHost({ port });
    const credentials = app.host.credentials();
    const ada = Session.fromQR(credentials.joinURL, { name: "Ada", peer: false, reconnect: false, WebSocketImpl: WebSocket });
    await ada.connect();
    const a = ada.playerId;
    ada.input(held(0), true); // holding primary before the game exists
    const rt = await startRuntime({ mode, stage, sheet });
    t.after(async () => { ada.close(); await rt.call("act", "CloseRoom"); await rt.stop(); await app.close(); });
    const exp = (name, ...x) => rt.call("exp", name, ...x), vars = () => rt.vars();

    await rt.call("act", "OpenLocalRoomFromURL", `http://127.0.0.1:${port}/host-credentials`);
    await waitFor(async () => (await vars()).dots[a]);
    await waitFor(async () => (await exp("Button", a, 0)) === 1);
    await new Promise((r) => setTimeout(r, 400));
    assert.equal((await vars()).presses, 0, "a button that was already held when the game connected is not a press");
    assert.equal(await rt.call("cnd", "IsButtonHeld", a, 0), true, "but it is held");
    ada.input(NEUTRAL(), true);
    await waitFor(async () => (await exp("Button", a, 0)) === 0);
    ada.input(held(0), true);
    await waitFor(async () => (await vars()).presses === 1, { message: "the next press counts" });

    // The game loses its host connection while Ada holds primary.
    const releases = (await vars()).releases;
    const socket = [...app.host.hosts][0];
    assert.ok(socket, "the host has the game's socket");
    socket.terminate();
    await waitFor(async () => (await vars()).events.includes("connection-lost"));
    assert.equal(await rt.call("cnd", "IsRoomOpen"), false);
    assert.equal(await exp("Button", a, 0), 0, "neutral while the connection is gone");
    assert.equal((await vars()).releases, releases + 1, "held control released on loss");
    assert.ok((await vars()).events.includes("left " + a));
    await waitFor(async () => (await vars()).events.includes("connection-restored"), { timeoutMs: 15000, message: "the SDK session reconnects" });
    assert.equal(await rt.call("cnd", "IsRoomOpen"), true);
    await waitFor(async () => (await vars()).events.includes("resumed " + a));
    await waitFor(async () => (await exp("Button", a, 0)) === 1, { message: "held state returns" });
    await new Promise((r) => setTimeout(r, 400));
    assert.equal((await vars()).presses, 1, "the replayed held button is not a second press");
    assert.equal((await vars()).dots[a].away, false);
    ada.input(NEUTRAL(), true);
    await waitFor(async () => (await exp("Button", a, 0)) === 0);
    ada.input(held(0), true);
    await waitFor(async () => (await vars()).presses === 2);
    ada.input(NEUTRAL(), true);
  });
}
