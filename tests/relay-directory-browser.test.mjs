// The browser controller and relays it learns from https://controller.plus/api/relays (contract
// rules 2 and 4). Chrome's request interception answers for the list; nothing else leaves this
// computer except name lookups for the reserved .test and .example names, which fail.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { WebSocketServer } from "ws";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const TOKEN = "t".repeat(32);
const LISTED = "https://relay-b.test", UNLISTED = "https://evil.example";
const link = (origin, room) => `${origin}/join#v=1&room=${room}&token=${TOKEN}&path=%2Frelay%2Fws`;

async function relayStub(t, moves) {
  const hellos = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === "/blank") return res.writeHead(200, { "Content-Type": "text/html" }).end("<!doctype html><title>Relay test</title>");
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  for (let port = 49540; ; port++) {
    if (port > 49599) throw new Error("No free test port");
    try { await new Promise((resolve, reject) => { server.once("error", reject); server.listen(port, "127.0.0.1", resolve); }); break; }
    catch (error) { if (error.code !== "EADDRINUSE") throw error; }
  }
  const wss = new WebSocketServer({ server, path: "/relay/ws" });
  wss.on("connection", ws => ws.on("message", raw => {
    let f; try { f = JSON.parse(raw); } catch { return; }
    if (f.type !== "hello") return;
    hellos.push(f);
    if (moves[f.room]) {
      ws.send(JSON.stringify({ v: 1, type: "relay-moved", origin: moves[f.room] }));
      setTimeout(() => ws.close(4003, "Unknown session"), 50);
      return;
    }
    ws.send(JSON.stringify({ v: 1, type: "welcome", role: "player", room: f.room, playerId: "p1", resume: "r".repeat(32), connection: { route: "relay" } }));
  }));
  t.after(async () => { for (const ws of wss.clients) ws.terminate(); await new Promise(r => wss.close(r)); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return { origin: `http://127.0.0.1:${server.address().port}`, hellos };
}

/** A phone page whose relay list requests are answered with `relays`; records its sockets. */
async function phonePage(driver, origin, relays) {
  const page = await driver.openPage(origin + "/blank", { width: 390, height: 844 });
  const sockets = [], listRequests = [];
  const body = Buffer.from(JSON.stringify({ v: 1, relays, default: "eu-fsn", maxAgeSeconds: 21600 })).toString("base64");
  const onEvent = frame => {
    if (frame.sessionId !== page.sessionId) return;
    if (frame.method === "Network.webSocketCreated") sockets.push(frame.params.url);
    if (frame.method === "Fetch.requestPaused") {
      listRequests.push(frame.params.request.url);
      page.send("Fetch.fulfillRequest", { requestId: frame.params.requestId, responseCode: 200, body,
        responseHeaders: [{ name: "Content-Type", value: "application/json" }, { name: "Access-Control-Allow-Origin", value: "*" }] }).catch(() => {});
    }
  };
  driver.cdp.on("event", onEvent);
  await page.send("Network.enable");
  await page.send("Fetch.enable", { patterns: [{ urlPattern: "https://controller.plus/api/relays*" }] });
  await page.evaluate(`(localStorage.setItem('tap-player-name','Player'), true)`);
  const status = () => page.evaluate("window.controllerPlusTest?.snapshot().status?.code ?? null");
  return { page, sockets, listRequests, status, open: async url => { page.joinURL = url; await page.navigate(); }, stop: () => driver.cdp.off("event", onEvent) };
}
const EU = { id: "eu-fsn", region: "eu", name: "Europe", origin: "https://controller.plus" };
const B = { id: "b-test", region: "na", name: "Relay B", origin: LISTED };
const pasted = url => `(document.getElementById('join-link').value=${JSON.stringify(url)}, document.getElementById('join-form').requestSubmit(), true)`;

test("the browser controller joins another site's relay only when controller.plus lists it", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await relayStub(t, {});
  await withControllerTest({}, async driver => {
    const refused = await phonePage(driver, relay.origin, [EU, B]);
    await refused.open(relay.origin + "/join?test");
    await refused.page.waitFor("typeof window.controllerPlusTest === 'object'");
    await refused.page.evaluate(pasted(link(UNLISTED, "ABCD")));
    await waitFor(async () => await refused.status() === "S2", { timeoutMs: 10000, message: "an unlisted relay is not a Controller+ code" });
    assert.deepEqual(refused.listRequests, ["https://controller.plus/api/relays"], "a fresh list was fetched at once");
    assert.deepEqual(refused.sockets, [], "never connected to it");
    // Another unlisted relay within the minute: refused without a second fetch.
    await refused.page.evaluate(pasted(link("https://evil2.example", "ABCD")));
    await new Promise(r => setTimeout(r, 300));
    assert.equal(await refused.status(), "S2");
    assert.equal(refused.listRequests.length, 1);
    // A listed relay is joined (its address does not resolve here; the attempt is what counts).
    await refused.page.evaluate(pasted(link(LISTED, "ABCD")));
    await waitFor(() => refused.sockets.length > 0, { timeoutMs: 10000, message: "the listed relay was joined" });
    assert.deepEqual(refused.sockets, ["wss://relay-b.test/relay/ws"]);
    assert.equal(refused.listRequests.length, 1, "the saved list already had it");
    // The page's own relay needs no list.
    const own = await phonePage(driver, relay.origin, [EU]);
    await own.open(relay.origin + "/join?test#" + link(relay.origin, "OWN1").split("#")[1]);
    await waitFor(async () => (await own.page.evaluate("window.controllerPlusTest?.snapshot().playerId ?? null")) === "p1", { timeoutMs: 10000, message: "joined its own relay" });
    assert.deepEqual(own.listRequests, []);
    refused.stop(); own.stop();
    assert.deepEqual(refused.page.errors(), []);
    assert.deepEqual(own.page.errors(), []);
  });
});

test("the browser controller follows a relay move only to a listed relay", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await relayStub(t, { MOVEME: LISTED, MOVEBAD: UNLISTED });
  await withControllerTest({}, async driver => {
    const moved = await phonePage(driver, relay.origin, [EU, B]);
    await moved.open(relay.origin + "/join?test#" + link(relay.origin, "MOVEME").split("#")[1]);
    await waitFor(() => moved.sockets.length >= 2, { timeoutMs: 10000, message: "followed the move" });
    assert.deepEqual(moved.sockets, [relay.origin.replace("http", "ws") + "/relay/ws", "wss://relay-b.test/relay/ws"]);
    assert.deepEqual(moved.listRequests, ["https://controller.plus/api/relays"]);
    const refused = await phonePage(driver, relay.origin, [EU, B]);
    await refused.open(relay.origin + "/join?test#" + link(relay.origin, "MOVEBAD").split("#")[1]);
    await waitFor(async () => await refused.status() === "S3", { timeoutMs: 10000, message: "the same failure as a relay without the room" });
    assert.deepEqual(refused.sockets, [relay.origin.replace("http", "ws") + "/relay/ws"]);
    assert.equal(refused.listRequests.length, 1);
    moved.stop(); refused.stop();
    assert.deepEqual(moved.page.errors(), []);
    assert.deepEqual(refused.page.errors(), []);
  });
});

// Serve real controller assets over intercepted HTTPS. The relay list and all
// page resources stay in this browser and the local HTTP fixture.
test("only Controller+ pages refresh the public relay list at startup over HTTPS", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const relay = await relayStub(t, {});
  await withControllerTest({}, async driver => {
    for (const [origin, hosted] of [["https://game.test", false], ["https://controller.plus.game.test", false],
                                    ["https://controller.plus", true], ["https://eu.controller.plus", true]]) {
      const page = await driver.openPage(relay.origin + "/blank", { width: 390, height: 844 });
      const requests = [], failures = [], pending = new Set();
      const fulfill = async ({ requestId, request }) => {
        const url = new URL(request.url);
        let type, data;
        if (request.url === "https://controller.plus/api/relays") {
          requests.push(request.url);
          type = "application/json";
          data = Buffer.from(JSON.stringify({ v: 1, relays: [EU], default: "eu-fsn", maxAgeSeconds: 21600 }));
        } else if (url.origin === origin && (url.pathname === "/join" || url.pathname.startsWith("/sdk/"))) {
          const response = await fetch(relay.origin + url.pathname, { redirect: "error" });
          if (!response.ok) throw new Error("Missing test resource " + url.pathname);
          type = response.headers.get("content-type");
          data = Buffer.from(await response.arrayBuffer());
        } else {
          return page.send("Fetch.fulfillRequest", { requestId, responseCode: 204 });
        }
        await page.send("Fetch.fulfillRequest", {
          requestId, responseCode: 200, body: data.toString("base64"),
          responseHeaders: [{ name: "Content-Type", value: type }, { name: "Access-Control-Allow-Origin", value: "*" }],
        });
      };
      const intercept = frame => {
        if (frame.sessionId === page.sessionId && frame.method === "Fetch.requestPaused") {
          const job = fulfill(frame.params).catch(async e => {
            failures.push(e.message);
            await page.send("Fetch.failRequest", { requestId: frame.params.requestId, errorReason: "Failed" });
          }).finally(() => pending.delete(job));
          pending.add(job);
        }
      };
      driver.cdp.on("event", intercept);
      try {
        await page.send("Fetch.enable", { patterns: [{ urlPattern: "https://*" }] });
        await page.send("Page.addScriptToEvaluateOnNewDocument", { source: `
          window.startupRequests = [];
          const realFetch = window.fetch;
          window.fetch = (url, ...args) => {
            window.startupRequests.push(String(url));
            return realFetch(url, ...args);
          };
        ` });
        page.joinURL = origin + "/join?test";
        await page.navigate();
        await page.waitFor("typeof window.controllerPlusTest === 'object'");
        const calls = await page.evaluate("window.startupRequests");
        assert.deepEqual(calls.filter(u => u === "https://controller.plus/api/relays"),
          hosted ? ["https://controller.plus/api/relays"] : [], origin);
        if (hosted) await waitFor(() => requests.length === 1, { timeoutMs: 3000, message: origin });
        else {
          assert.deepEqual(requests, []);
          await page.evaluate(pasted(link(UNLISTED, "ABCD")));
          await waitFor(async () => await page.evaluate("window.controllerPlusTest.snapshot().status?.code === 'S2'"),
            { timeoutMs: 6000, message: "invalid remote relay refused on " + origin });
          assert.deepEqual(requests, ["https://controller.plus/api/relays"], "explicit remote join still checks the list");
        }
        await waitFor(() => pending.size === 0, { timeoutMs: 5000, message: "test requests completed" });
        assert.deepEqual(failures, []);
        assert.deepEqual(page.errors(), []);
      } finally {
        await page.send("Fetch.disable");
        driver.cdp.off("event", intercept);
        await Promise.all(pending);
        await page.close();
      }
    }
  });
});
