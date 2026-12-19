import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocket } from "ws";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";
test("a developer-owned server receives phone controls and sends private views without vendor infrastructure", async (t) => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({ server, origin });
  t.after(async () => {
    await host.close();
    await new Promise((r) => server.close(r));
  });
  const c = host.credentials(),
    engine = new Session({
      endpoint: c.endpoint,
      room: c.room,
      token: c.hostToken,
      role: "host",
      WebSocketImpl: WebSocket,
      reconnect: false,
    });
  await engine.connect();
  t.after(() => engine.close());
  const phone = Session.fromQR(c.joinURL, {
    WebSocketImpl: WebSocket,
    reconnect: false,
  });
  await phone.connect();
  t.after(() => phone.close());
  const received = new Promise((r) => engine.on("device-input", r));
  const input = NEUTRAL();
  input.buttons[0] = 1;
  phone.input(input, true);
  const frame = await received;
  assert.equal(frame.input.buttons[0], 1);
  assert.equal(frame.playerId, phone.playerId);
  const privateFrame = new Promise((r) => phone.on("view", r));
  engine.command("view", {
    playerId: phone.playerId,
    view: { kind: "secret-role", role: "vampire", text: "Private" },
  });
  assert.equal((await privateFrame).view.role, "vampire");
  const publicState = new Promise((r) => engine.on("state", r));
  host.publish({ phase: "play", score: 12 });
  assert(!JSON.stringify(await publicState).includes("vampire"));
});

test("paired clients report a measured round-trip and the declared developer route", async (t) => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({
    server,
    origin: `http://127.0.0.1:${server.address().port}`,
  });
  t.after(async () => {
    await host.close();
    await new Promise((r) => server.close(r));
  });
  const phone = Session.fromQR(host.credentials().joinURL, {
    WebSocketImpl: WebSocket,
    reconnect: false,
    pairingMethod: "qr",
  });
  t.after(() => phone.close());
  const metric = new Promise((resolve, reject) => {
    const timeout = setTimeout(
      () => reject(new Error("Ping was not measured")),
      2000,
    );
    phone.on("connection", (m) => {
      if (m.roundTripMs !== null) {
        clearTimeout(timeout);
        resolve(m);
      }
    });
  });
  await phone.connect();
  const result = await metric;
  assert.equal(result.route, "developer");
  assert.equal(result.pairing, "qr");
  assert(result.roundTripMs >= 0 && result.roundTripMs < 2000);
  assert.equal(result.state, "connected");
});
