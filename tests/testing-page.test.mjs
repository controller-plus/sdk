// The driver opens the game's own page next to the phones: a phone's press shows on the game page.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome();
test("a game page and a phone in the same Chrome", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  let presses = 0;
  const server = http.createServer(async (req, res) => {
    if (await serveControllerAssets(req, res)) return;
    if (req.url === "/presses") return res.writeHead(200, { "Content-Type": "application/json" }).end(String(presses));
    res.writeHead(200, { "Content-Type": "text/html" }).end(`<!doctype html><title>Lobby</title><p id="n">0</p><script>setInterval(async () => { document.getElementById("n").textContent = await (await fetch("/presses")).text(); }, 50);</script>`);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({ server, origin });
  t.after(async () => { await host.close(); await new Promise((r) => server.close(r)); });
  let down = false;
  host.on("input", ({ input }) => { if (input.buttons[0] > 0.5 && !down) presses++; down = input.buttons[0] > 0.5; });
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const page = await driver.openPage(origin + "/");
    assert.equal(await page.waitFor("document.title"), "Lobby");
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player" });
    await phone.ready();
    await phone.tap("face.south");
    await waitFor(() => presses === 1, { message: "the press did not reach the game" });
    assert.equal(await page.waitFor(`document.getElementById("n").textContent === "1" && "1"`), "1");
    assert.deepEqual(page.errors(), []);
    await page.close();
  });
});
