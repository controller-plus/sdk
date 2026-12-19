// The browser controller, after a review of 0.2.1: closing the settings sends the retained
// flight throttle; a local message shows over a game readout; the readout reaches screen readers.
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";

const chrome = await findChrome();
test("settings, local messages and readouts on the browser controller", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  const latest = new Map();
  host.on("input", ({ playerId, input }) => latest.set(playerId, input));
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: "Player", mode: "flight", orientation: "landscape" });
    const { playerId } = await phone.ready();
    await phone.tap("throttle");
    await waitFor(() => latest.get(playerId)?.axes[3] < -0.45, { message: "the throttle did not move" });
    const before = latest.get(playerId).axes[3];
    await phone.tap("options");
    await waitFor(() => latest.get(playerId)?.axes.every((v) => v === 0), { message: "the settings did not send neutral input" });
    await phone.evaluate(`document.getElementById('close-options').click()`);
    await waitFor(() => Math.abs(latest.get(playerId).axes[3] - before) < 0.02, { message: "the retained throttle was not sent after closing the settings" });

    await phone.evaluate(`(()=>{const e=document.getElementById('mode-select');e.value='gamepad';e.dispatchEvent(new Event('change'));return true})()`);
    await phone.evaluate(`(()=>{window.drawnWords=[];const original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(word,...rest){window.drawnWords.push(String(word));return original.call(this,word,...rest)};return true})()`);
    // The game's own hint does not hide its readout (only local messages cover it).
    host.setView(playerId, { kind: "gamepad", completeControls: true, hint: "GAS: right pedal", instruments: { lcd: ["LAP 1/3", "TIME 01:23", "SPEED 120"] } });
    await waitFor(async () => !(await phone.evaluate(`document.getElementById('pad').hidden`)));
    await waitFor(async () => await phone.evaluate(`window.drawnWords.includes('LAP 1/3')`), { message: "the game's hint hid its readout" });
    host.players.get(playerId).socket.send(JSON.stringify({ v: 1, type: "error", code: "operation_failed", message: "Local warning" }));
    await waitFor(async () => await phone.evaluate(`window.drawnWords.some(word=>word.startsWith('C1'))`), { message: "the plain status code did not show over the readout" });
    await phone.press('face.south');await waitFor(()=>latest.get(playerId)?.buttons[0]===1);
    await phone.evaluate("document.getElementById('open-details').click()");await waitFor(()=>latest.get(playerId)?.buttons.every(v=>v===0));
    await phone.release();await phone.evaluate("document.getElementById('close-details').click()");
    assert.ok(latest.get(playerId).buttons.every(v=>v===0),'Connection details releases held controls');
    await delay(50);
    const tree = await phone.send("Accessibility.getFullAXTree", {});
    const names = tree.nodes.flatMap((n) => (n.ignored ? [] : [n.name?.value || "", n.value?.value || ""]));
    assert.ok(names.some((s) => s.includes("LAP 1/3")), "the readout is readable by screen readers");
    assert.deepEqual(phone.errors(), []);
    await phone.close();
  });
});
