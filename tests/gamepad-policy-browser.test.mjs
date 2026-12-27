import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, waitFor, withControllerTest } from "../testing/index.mjs";

test("a browser that blocks physical gamepads can still host phone players", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const server = http.createServer(async (req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html", "Permissions-Policy": "gamepad=()" });
      return res.end("<!doctype html><title>Phone host</title>");
    }
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(49405, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); server.close(); });
  await withControllerTest({}, async driver => {
    const page = await driver.openPage("http://127.0.0.1:" + server.address().port + "/");
    const result = await page.evaluate(`(async () => {
      const { RelayRoom } = await import("/sdk/src/relay-host.mjs");
      const { NEUTRAL } = await import("/sdk/src/controls.mjs");
      let blocked;
      try { navigator.getGamepads(); } catch (error) { blocked = error.name; }
      const errors = [], input = [];
      window.addEventListener("error", event => errors.push(event.error?.name || event.message));
      const room = new RelayRoom({ room: "ROOM01", endpoint: "ws://" + location.host + "/ws",
        hostToken: "t".repeat(32) }, class {}, { peer: false });
      try {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        room.on("input", event => input.push([event.playerId, event.input.buttons[0]]));
        room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true }] } });
        const press = NEUTRAL();
        press.buttons[0] = 1;
        room.session.emit("device-input", { playerId: "p1", seq: 1, input: press });
        const players = [...room.players.keys()];
        return { blocked, errors, players, input: input.slice() };
      } finally { room.close(); }
    })()`);
    await page.close();
    assert.equal(result.blocked, "SecurityError");
    assert.deepEqual(result.players, ["p1"]);
    assert.deepEqual(result.input, [["p1", 1]]);
    assert.deepEqual(result.errors, []);
  });
});

test("the browser controller can send touch input with physical gamepads disabled", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const server = http.createServer(async (req, res) => {
    res.setHeader("Permissions-Policy", "gamepad=()");
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(49406, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const host = new ControllerHost({ server, origin });
  t.after(async () => { await host.close(); server.closeAllConnections(); server.close(); });
  const states = [];
  host.on("input", ({ input }) => states.push(input));
  host.setDefaultView({ kind: "gamepad", title: "Test", completeControls: true });
  await withControllerTest({}, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Ana", orientation: "landscape" });
    await phone.ready();
    assert.equal(await phone.evaluate("(()=>{try{navigator.getGamepads()}catch(e){return e.name}})()"), "SecurityError");
    await phone.press("face.south");
    await waitFor(() => states.at(-1)?.buttons[0] === 1);
    await phone.release();
    await waitFor(() => states.at(-1)?.buttons[0] === 0);
    // Let the controller's idle physical input check run after touch has ended.
    await phone.evaluate("new Promise(resolve => setTimeout(resolve, 120))");
    assert.deepEqual(phone.errors(), []);
  });
});

test("the phone skips a disconnected pad when another controller is still playing", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(49407, "127.0.0.1", resolve));
  const origin = "http://127.0.0.1:" + server.address().port;
  const host = new ControllerHost({ server, origin });
  t.after(async () => { await host.close(); server.closeAllConnections(); server.close(); });
  let latest;
  host.on("input", ({ input }) => { latest = input; });
  host.setDefaultView({ kind: "gamepad", title: "Test", completeControls: true });
  await withControllerTest({}, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Ana", orientation: "landscape" });
    await phone.ready();
    await phone.evaluate(`(() => { window.pads = [
      { id: "First", index: 0, connected: true, buttons: [{value:1}], axes: [1] },
      { id: "Second", index: 1, connected: true, buttons: [{value:0},{value:1}], axes: [-1] }
    ]; navigator.getGamepads = () => window.pads; return true; })()`);
    await waitFor(() => latest?.buttons[0] === 1);
    await phone.evaluate("window.pads[0].connected = false");
    await waitFor(() => latest?.buttons[1] === 1, { message: "The second pad should take over the first pad’s released input" });
    assert.equal(latest.buttons[0], 0);
    assert.equal(latest.axes[0], -1);
    await phone.evaluate("window.pads[1].connected = false");
    await waitFor(() => latest?.buttons[1] === 0);
    assert.equal(latest.axes[0], 0);
    assert.deepEqual(phone.errors(), []);
  });
});
