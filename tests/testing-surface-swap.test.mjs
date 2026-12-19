// A held key that stands for a gamepad button must let go when the game swaps the surface
// (a new surface id): before, the button stayed pressed and the phone kept refreshing it.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { surface, column, lcd, keys } from "../src/surface.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome();
test("a held key releases its button when the game shows a new surface", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  const server = http.createServer(async (req, res) => { if (!(await serveControllerAssets(req, res))) res.writeHead(404).end(); });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); await new Promise((r) => server.close(r)); });
  const view = (id, label) => surface({ id, root: column([lcd({ title: label, text: "Hold the key" }), keys([{ id: "go", label, button: 0 }], { shape: "tile" })]) });
  let last = null;
  host.on("join", ({ playerId }) => host.setView(playerId, view("round/1", "GO")));
  host.on("input", ({ input }) => (last = input));
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player" });
    const { playerId } = await phone.ready();
    await waitFor(async () => (await phone.controls()).some((c) => c.id === "go"), { message: "the GO key did not appear" });
    await phone.press("go");
    await waitFor(() => last?.buttons[0] === 1, { message: "holding GO did not press button 0" });
    host.setView(playerId, view("round/2", "NEXT"));
    await waitFor(() => last?.buttons[0] === 0, { timeoutMs: 800, message: "button 0 stayed pressed after the new surface" });
    // Still released a moment later (the phone is not refreshing a held button).
    await new Promise((r) => setTimeout(r, 600));
    assert.equal(last.buttons[0], 0);
    await phone.release();
  });
});
