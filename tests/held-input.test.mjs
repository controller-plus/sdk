import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { ControllerManager } from "../src/actions.mjs";

// A player holding a button still: the phone refreshes the same compact frame, and an engine whose
// ControllerManager ages samples out after a second must keep seeing the button held.
test("a held button stays held for an engine connection through compact refreshes", async (t) => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); await new Promise((r) => server.close(r)); });
  const c = host.credentials();
  const engine = new Session({ ...c, token: c.hostToken, role: "host", WebSocketImpl: WebSocket, reconnect: false });
  await engine.connect();
  t.after(() => engine.close());
  const manager = new ControllerManager({ timeout: 1000 });
  manager.bindSession(engine);
  const phone = Session.fromQR(c.joinURL, { WebSocketImpl: WebSocket, reconnect: false });
  await phone.connect();
  t.after(() => phone.close());
  assert.ok(phone.wire, "the phone negotiated compact input");
  phone.input({ axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] }, true);
  await new Promise((r) => setTimeout(r, 1600));
  const held = manager.state(phone.playerId).buttons[0];
  assert.equal(held, 1, "the engine still sees the button held after 1.6 s");
});
