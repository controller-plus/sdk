// A reloaded phone page takes its seat again; a phone the game removed does not come back.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome();
test("reload keeps the seat; after removal a reload shows the join form", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  const server = http.createServer(async (req, res) => { if (!(await serveControllerAssets(req, res))) res.writeHead(404).end(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); await new Promise((r) => server.close(r)); });
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player" });
    const { playerId } = await phone.ready();
    assert.equal((await phone.reload()).playerId, playerId, "a reload takes the same seat");
    host.remove(playerId);
    await waitFor(async () => !(await phone.snapshot()).connected, { message: "the removed phone still looks connected" });
    const before = await phone.evaluate("performance.timeOrigin");
    await phone.send("Page.reload", {});
    await waitFor(async () => { try { return (await phone.evaluate("performance.timeOrigin")) !== before && (await phone.evaluate("typeof window.controllerPlusTest === 'object'")); } catch { return false; } }, { message: "the page did not reload" });
    await new Promise((r) => setTimeout(r, 1500));
    assert.equal(host.players.size, 0, "the removed phone did not take a seat again");
    assert.equal(await phone.evaluate(`!document.getElementById("entry").hidden`), true, "the join form shows");
  });
});
