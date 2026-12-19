// A phone that opens a game on a home network address over plain HTTP has no crypto.randomUUID
// (secure pages only). The optional usage counter used it on the first join and threw inside the
// welcome handler, so a fresh phone never became ready (found by the kart test game, 6 Nov 2026).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest } from "../testing/index.mjs";

const chrome = await findChrome();
test("a fresh phone joins on a page without crypto.randomUUID (plain HTTP on a LAN)", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL);
    await phone.ready();
    // As on an insecure page: no randomUUID, and a first visit (no saved install id).
    await phone.send("Page.addScriptToEvaluateOnNewDocument", { source: "delete Crypto.prototype.randomUUID; localStorage.removeItem('controller-plus-install');" });
    await phone.reload();
    assert.equal(await phone.evaluate("typeof crypto.randomUUID"), "undefined");
    assert.match(await phone.evaluate("localStorage.getItem('controller-plus-install')"), /^[0-9a-f]{32}$/);
    assert.deepEqual(phone.errors(), []);
  });
});
