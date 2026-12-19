import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import path from "node:path";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";
import { Session } from "../../../src/client.mjs";
import { NEUTRAL } from "../../../src/controls.mjs";
import { withControllerTest, waitFor, findChrome } from "../../../testing/index.mjs";
import { startHost } from "../sample/host.mjs";
import { builtAddon } from "./harness/build-once.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const types = { ".mjs": "text/javascript", ".js": "text/javascript", ".html": "text/html", ".json": "application/json" };
const chrome = await findChrome();

// Serves the built add-on, the harness and the sample sheet to the page. This is the page's own origin,
// different from the host's: the credentials fetch is a real cross-origin request and the WebSocket sends a real Origin.
async function pageServer(port, stage) {
  const roots = { "/addon/": stage, "/sheet/": path.join(here, "../sample"), "/harness/": path.join(here, "harness"), "/browser/": path.join(here, "browser") };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://x");
    const prefix = Object.keys(roots).find((p) => url.pathname.startsWith(p));
    const file = prefix ? path.join(roots[prefix], decodeURIComponent(url.pathname.slice(prefix.length))) : null;
    if (url.pathname === "/page.html") return res.writeHead(200, { "Content-Type": "text/html" }).end(await readFile(path.join(here, "browser/page.html")));
    if (!file || !file.startsWith(roots[prefix]) || file.includes("..")) return res.writeHead(404).end();
    try { res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream", "Cache-Control": "no-store" }).end(await readFile(file)); }
    catch { res.writeHead(404).end(); }
  });
  await new Promise((r) => server.listen(port, "127.0.0.1", r));
  return { server, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) };
}

for (const [mode, hostPort, pagePort] of [["main", 49070, 49078], ["worker", 49073, 49079]]) {
  test(`headless Chrome, ${mode} mode: built add-on runtime and DOM side, real host, two phones`, { timeout: 90000, skip: !chrome && "Chrome not found" }, async (t) => {
    const { stage } = builtAddon();
    const pageOrigin = `http://127.0.0.1:${pagePort}`;
    const app = await startHost({ port: hostPort, constructOrigins: [pageOrigin] });
    const site = await pageServer(pagePort, stage);
    const phones = [];
    t.after(async () => { for (const p of phones) p.close(); await site.close(); await app.close(); });
    await withControllerTest({}, async (driver) => {
      const page = await driver.openPage(`${pageOrigin}/page.html?mode=${mode}`);
      await waitFor(() => page.evaluate("globalThis.cpReady === true"), { timeoutMs: 15000, message: "the harness page loads the add-on" });
      const call = (kind, name, ...args) => page.evaluate(`cp.call(${JSON.stringify(kind)}, ${JSON.stringify(name)}, ...${JSON.stringify(args)})`);
      const vars = () => page.evaluate("cp.vars()");
      const context = await page.evaluate("cp.context()");
      assert.equal(context.hasWindow, mode === "main", "the worker has no window");
      if (mode === "worker") { assert.equal(context.hasDocument, false); assert.equal(context.isWorker, true); }
      assert.equal(await page.evaluate("cp.hasPageHide()"), true);

      await call("act", "OpenLocalRoomFromURL", `${app.origin}/host-credentials`);
      assert.equal(await call("exp", "Status"), "open", await call("exp", "LastError"));
      const credentials = app.host.credentials();
      assert.equal(await call("exp", "JoinURL"), credentials.joinURL);
      assert.ok(!JSON.stringify(await page.evaluate("document.documentElement.outerHTML")).includes(credentials.hostToken), "the host token is not in the page");

      await call("act", "ShowQROverlay", 240);
      const overlays = await page.evaluate("cp.overlays()");
      assert.equal(overlays.length, 1, "the QR overlay is drawn by the DOM side");
      assert.equal(overlays[0].img, "data:image/png;base64,");
      assert.equal(overlays[0].link, credentials.joinURL);

      await new Promise((r) => setTimeout(r, 700));
      for (const name of ["Ada", "Bo"]) {
        const session = Session.fromQR(credentials.joinURL, { name, peer: false, reconnect: false, WebSocketImpl: WebSocket });
        await session.connect(); phones.push(session);
      }
      const [ada, bo] = phones, [a, b] = [ada.playerId, bo.playerId];
      await waitFor(async () => Object.keys((await vars()).dots).length === 2, { timeoutMs: 10000 });
      const held = NEUTRAL(); held.buttons[0] = 1;
      ada.input(held, true);
      await waitFor(async () => (await vars()).dots[a]?.score === 1);
      assert.equal((await vars()).dots[b].score, 0);
      bo.input({ ...NEUTRAL(), axes: [1, 0, 0, 0] }, true);
      await waitFor(async () => (await call("exp", "MoveX", b)) > 0.9);
      const before = (await vars()).dots[b].x;
      await page.evaluate("cp.tick(0.1)");
      assert.ok((await vars()).dots[b].x > before + 15);
      ada.input(NEUTRAL(), true); bo.input(NEUTRAL(), true);
      ada.close();
      await waitFor(async () => (await call("exp", "PlayerConnected", a)) === 0);
      assert.ok((await vars()).events.includes("left " + a));

      // Closing the page: the DOM side tells the runtime, which ends the room.
      await page.evaluate("cp.pagehide()");
      await waitFor(async () => (await call("exp", "Status")) === "closed");
      await waitFor(() => app.host.hosts.size === 0, { message: "the host sees the room end" });
    });
  });
}

test("headless Chrome: an origin the host did not list gets no credentials", { timeout: 60000, skip: !chrome && "Chrome not found" }, async (t) => {
  const { stage } = builtAddon();
  const app = await startHost({ port: 49070, constructOrigins: [] });
  const site = await pageServer(49078, stage);
  t.after(async () => { await site.close(); await app.close(); });
  await withControllerTest({}, async (driver) => {
    const page = await driver.openPage("http://127.0.0.1:49078/page.html?mode=main");
    await waitFor(() => page.evaluate("globalThis.cpReady === true"), { timeoutMs: 15000 });
    await page.evaluate(`cp.call("act", "OpenLocalRoomFromURL", ${JSON.stringify(app.origin + "/host-credentials")})`);
    assert.equal(await page.evaluate('cp.call("exp", "Status")'), "error");
    assert.match(await page.evaluate('cp.call("exp", "LastError")'), /./);
    assert.equal(app.host.hosts.size, 0);
    assert.ok((await page.evaluate("cp.vars()")).errors.length >= 1, "On error fired");
  });
});
