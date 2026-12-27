import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, waitFor, withControllerTest } from "../testing/index.mjs";
import { BUILTIN_FEEDBACK } from "../src/feedback.mjs";

test("saved game sound preference prevents WAV downloads until enabled", { timeout: 45000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const requests = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === "/") {
      res.writeHead(200, { "Content-Type": "text/html" });
      return res.end("<!doctype html><title>Game feedback</title>");
    }
    if (req.url.endsWith(".wav")) {
      requests.push(req.url);
      return res.writeHead(404).end();
    }
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolve);
  });
  t.after(() => { server.closeAllConnections(); server.close(); });
  await withControllerTest({}, async driver => {
    const page = await driver.openPage("http://127.0.0.1:" + server.address().port + "/");
    const muted = await page.evaluate(`(async () => {
      const { FeedbackPlayer } = await import("/sdk/web/feedback.mjs");
      localStorage.setItem("controller-plus-feedback", JSON.stringify({ sound: false }));
      const p = window.feedback = new FeedbackPlayer({endpoint: "ws://" + location.host + "/ws"});
      await p.unlock();
      await p.register([{id:"court.tap",fallback:"ui.tap",
        sound:{url:"/custom.wav",mime:"audio/wav",sha256:"1".repeat(64),maxBytes:1024}}]);
      p.setActive(false);
      p.setActive(true);
      await p.unlock();
      return p.preferences.sound === false && p.preferences.vibration === true;
    })()`);
    assert.ok(muted);
    assert.deepEqual(requests, []);
    await page.evaluate("document.addEventListener('click', () => feedback.configure('sound', true), { once: true })");
    for (const type of ["mousePressed", "mouseReleased"]) {
      await page.send("Input.dispatchMouseEvent", { type, x: 40, y: 40, button: "left", clickCount: 1 });
    }
    const expected = ["/custom.wav", ...Object.values(BUILTIN_FEEDBACK)
      .map(cue => "/sdk/assets/feedback/" + cue.sound.file)];
    await waitFor(() => requests.length >= expected.length, {
      message: "Expected built-in and registered sounds after a click",
    });
    assert.deepEqual(requests.slice().sort(), expected.sort());
    await page.evaluate("feedback.configure('sound',false)");
    await page.evaluate("feedback.dispose().then(() => true)");
  });
});
