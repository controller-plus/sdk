// Real run in headless Chrome: the compiled Haxe soccer page (browser JS, global SDK mode) hosts the
// game through the SDK's RelayRoom, attached to a local ControllerHost. Phones: one real browser
// controller page driven with real touches, one simulated Node Session. No Controller+ service used.
// Usage: CP_HAXE_SCRATCH=/abs/scratch node --test tests/e2e-browser.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import http from "node:http";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { ControllerHost, serveControllerAssets } from "../../../adapters/node-host.mjs";
import { Session } from "../../../src/client.mjs";
import { findChrome, launchControllerTest, waitFor } from "../../../testing/index.mjs";

const scratch = process.env.CP_HAXE_SCRATCH;
assert.ok(scratch && path.isAbsolute(scratch), "set CP_HAXE_SCRATCH to an absolute scratch directory");
const PORT = Number(process.env.CP_HAXE_BROWSER_PORT || 49063);
const here = path.dirname(fileURLToPath(import.meta.url));
const chrome = await findChrome();
const skip = chrome ? false : "Chrome is not installed";

let server, host, driver, page;
const phones = [];
const state = () => page.evaluate("SoccerWeb.state()");
const seat = (id) => page.evaluate(`SoccerWeb.seatInfo(${JSON.stringify(id)})`);
const player = async (id) => (await state()).players.find((p) => p.id === id);

test.before(async () => {
  if (skip) return;
  server = http.createServer(async (req, res) => {
    if (await serveControllerAssets(req, res)) return;
    const files = { "/game.html": [path.join(here, "../samples/soccer/web/game.html"), "text/html"], "/soccer-web.js": [path.join(scratch, "build/soccer-web.js"), "text/javascript"] };
    const f = files[req.url.split("?")[0]];
    if (!f) { res.writeHead(404); return res.end(); }
    res.writeHead(200, { "Content-Type": f[1] + "; charset=utf-8" });
    res.end(fs.readFileSync(f[0]));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(PORT, "127.0.0.1", resolve); });
  host = new ControllerHost({ server, origin: `http://127.0.0.1:${PORT}`, game: { id: "haxe-soccer", name: "Haxe Soccer", controls: {} }, maxPlayers: 4 });
  driver = await launchControllerTest({ tmpRoot: path.join(scratch, "chrome") });
});
test.after(async () => {
  for (const p of phones) await Promise.resolve(p.close()).catch(() => {});
  await page?.close().catch(() => {});
  await driver?.close();
  await host?.close();
  server?.closeAllConnections();
  if (server?.listening) await new Promise((r) => server.close(r));
});

test("the compiled Haxe page opens its room on a local host", { skip }, async () => {
  const c = host.credentials();
  const local = Buffer.from(JSON.stringify({ room: c.room, endpoint: c.endpoint, hostToken: c.hostToken, joinURL: c.joinURL })).toString("base64url");
  page = await driver.openPage(`http://127.0.0.1:${PORT}/game.html#local=${local}`);
  await page.waitFor("SoccerWeb.ready === true || SoccerWeb.failure !== null");
  assert.equal(await page.evaluate("SoccerWeb.failure == null"), true, await page.evaluate("String(SoccerWeb.failure)"));
  assert.equal(await page.evaluate("location.hash"), "", "credentials are cleared from the address");
  assert.equal(await page.evaluate("SoccerWeb.joinURL"), c.joinURL);
  assert.match(await page.evaluate("document.getElementById('status').textContent"), /Ready/);
});

test("a real browser controller joins and its touches move its own footballer", { skip }, async () => {
  const joinURL = await page.evaluate("SoccerWeb.joinURL");
  const a = await driver.openPhone(joinURL, { name: "Ana" });
  const seatRecord = await a.ready();
  phones.push({ close: () => a.close() });
  assert.equal(seatRecord.playerId, "p1");
  const controls = (await a.controls()).map((c) => c.id);
  assert.ok(controls.includes("face.south"), "the Kick button is on the pad: " + controls.join());
  assert.equal((await a.snapshot()).view.buttons[0].label, "Kick");
  const x0 = (await player("p1")).x;
  await a.stick(1, 0);
  await waitFor(async () => (await player("p1")).x > x0 + 4, { message: "p1 moves right" });
  await a.release();
  await delay(300);
  const stopped = (await player("p1")).x;
  await delay(250);
  assert.equal((await player("p1")).x, stopped, "stops after release");
  await a.tap("face.south");
  await waitFor(async () => (await player("p1")).presses === 1, { message: "kick press seen once" });
  globalThis.__ana = a;
});

test("a simulated Node phone joins the same page; seats are separate", { skip }, async () => {
  const joinURL = await page.evaluate("SoccerWeb.joinURL");
  const b = Session.fromQR(joinURL, { WebSocketImpl: WebSocket, reconnect: false, name: "Ben" });
  const views = [];
  b.on("view", (f) => views.push(f.view));
  await b.connect();
  phones.push(b);
  assert.equal(b.playerId, "p2");
  await waitFor(() => views.some((v) => v.layout === "compact"), { message: "private view" });
  assert.deepEqual(views.at(-1).buttons, [{ id: "face.south", label: "Kick" }]);
  const s = await state();
  assert.deepEqual(s.players.map((p) => [p.id, p.team]), [["p1", 0], ["p2", 1]]);
  const b0 = (await player("p2")).x;
  b.input({ axes: [-1, 0, 0, 0], buttons: Array(16).fill(0) }, true);
  await waitFor(async () => (await player("p2")).x < b0 - 4, { message: "p2 moves left" });
  b.input({ axes: [0, 0, 0, 0], buttons: Array(16).fill(0) }, true);
  globalThis.__ben = b;
});

test("losing the browser phone releases it; reconnect keeps the same seat; held Kick is no phantom press", { skip }, async () => {
  const a = globalThis.__ana;
  const before = await player("p1");
  await a.press("face.south"); // thumb down on Kick (counts one real press)
  await waitFor(async () => (await player("p1")).presses === before.presses + 1, { message: "press" });
  await a.disconnect(); // fingers stay down on the page; the socket is gone
  await waitFor(async () => (await seat("p1")).connected === false, { message: "loss seen by the page" });
  const lost = await seat("p1");
  assert.equal(lost.southHeld, false, "released on loss");
  assert.equal(lost.axisX, 0);
  assert.equal((await player("p1")).present, false);
  await a.reconnect(); // the finger is still on Kick
  await waitFor(async () => (await seat("p1")).connected === true, { message: "back in the seat" });
  await delay(900);
  assert.equal((await player("p1")).presses, before.presses + 1, "the held Kick did not press again");
  assert.equal((await state()).players.length, 2, "same footballer, no duplicate");
  await a.release();
  await delay(100);
  await a.press("face.south");
  await waitFor(async () => (await player("p1")).presses === before.presses + 2, { message: "a fresh press counts" });
  await a.release();
});

test("no page errors; closing the page releases every seat", { skip }, async () => {
  assert.deepEqual(await page.errors(), []);
  await page.evaluate("dispatchEvent(new Event('pagehide'))");
  await waitFor(async () => (await seat("p1")).connected === false && (await seat("p2")).connected === false, { message: "seats released" });
  assert.deepEqual(await page.errors(), []);
});
