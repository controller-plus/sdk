// A phone that scans the code while the relay is being updated: the front door answers 503 for a few
// seconds, and the controller joins as soon as the relay is back, without another scan.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocketServer } from "ws";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

test("the browser controller waits for a relay that is being updated, and takes a refusal at once", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = { away: true, tries: 0, refuse: false };
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    relay.tries++;
    if (relay.away) return void socket.end("HTTP/1.1 503 Service Unavailable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
    wss.handleUpgrade(req, socket, head, ws => ws.on("message", raw => {
      if (raw[0] !== 0x7b) return;
      const f = JSON.parse(raw);
      if (f.type === "ping") ws.send(JSON.stringify({ v: 1, type: "pong", at: f.at }));
      if (f.type !== "hello") return;
      if (relay.refuse) {
        ws.send(JSON.stringify({ v: 1, type: "error", code: "room_expired", message: "Scan the current game QR." }));
        return void ws.close(4003, "Unknown session");
      }
      ws.send(JSON.stringify({ v: 1, type: "welcome", role: "player", room: f.room, playerId: "p1", resume: "r".repeat(32), connection: { route: "relay" } }));
      ws.send(JSON.stringify({ v: 1, type: "view", view: { kind: "gamepad" } }));
    }));
  });
  for (let port = 49600; ; port++) {
    if (port > 49630) throw new Error("No free test port");
    try { await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); }); break; }
    catch (error) { if (error.code !== "EADDRINUSE") throw error; }
  }
  t.after(async () => { for (const ws of wss.clients) ws.terminate(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const origin = `http://127.0.0.1:${server.address().port}`;
  const link = room => `${origin}/join?test#v=1&room=${room}&token=${"t".repeat(32)}&path=%2Frelay%2Fws`;
  await withControllerTest({}, async driver => {
    const open = async room => {
      const page = await driver.openPage(origin + "/join?test", { width: 390, height: 844 });
      await page.evaluate("(localStorage.setItem('tap-player-name','Player'), true)");
      page.joinURL = link(room);
      await page.navigate();
      return page;
    };
    const status = page => page.evaluate("window.controllerPlusTest?.snapshot().status?.code ?? null");
    const phone = await open("ABCD");
    await waitFor(() => relay.tries >= 3, 8000);
    assert.equal(await status(phone), "N6", "it says that it is connecting, not that the game is gone");
    assert.equal(await phone.evaluate("window.controllerPlusTest.snapshot().connected"), false);
    relay.away = false;
    await phone.waitFor("window.controllerPlusTest.snapshot().connected === true", 6000);
    // The room has ended: said at once, not tried again.
    relay.refuse = true;
    relay.tries = 0;
    const late = await open("EFGH");
    await late.waitFor("window.controllerPlusTest?.snapshot().status?.code === 'J4'", 6000);
    await new Promise(resolve => setTimeout(resolve, 900));
    assert.equal(relay.tries, 1);
  });
});
