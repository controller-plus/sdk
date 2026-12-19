import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { surface, column, lcd } from "../src/surface.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome();
test("a held secret stays revealed through an unchanged same-ID setView", { skip: !chrome && "Chrome is not installed", timeout: 20000 }, async t => {
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const view = { ...surface({ id: "held-secret", root: column([lcd({ id: "role", secret: true, text: "Navigator" })]) }), id: "role-receipt" };
  host.setDefaultView(view);
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL);
    const { playerId } = await phone.ready();
    const text = () => phone.evaluate("document.querySelector('.surface-access').textContent");
    await phone.press("role");
    await waitFor(async () => (await text()).includes("Navigator"));
    host.setView(playerId, structuredClone(view));
    // Allow delivery and a repaint before checking the still-held pointer.
    await phone.evaluate("new Promise(resolve => setTimeout(resolve, 150))");
    assert.match(await text(), /Navigator/);
    await phone.release();
    await waitFor(async () => !(await text()).includes("Navigator"));
    assert.deepEqual(phone.errors(), []);
  });
});
