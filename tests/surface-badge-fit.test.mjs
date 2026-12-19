// A badge on a short, wide key sits at the key's right end instead of across the label (found in
// the quiz test game's round 3 screenshots: the "×2" pill covered "USE BOOST" on a 320 x 568 phone).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { setTimeout as delay } from "node:timers/promises";
import { ControllerHost, serveControllerAssets } from "../adapters/node-host.mjs";
import { surface, column, lcd, keys } from "../src/surface.mjs";
import { findChrome, withControllerTest } from "../testing/index.mjs";

const chrome = await findChrome();
const record = `(() => {
  window.boxes = [];
  const orig = CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText = function (text, x, y, maxWidth) {
    const m = this.measureText(text), t = this.getTransform();
    let left = x - m.actualBoundingBoxLeft, right = x + m.actualBoundingBoxRight;
    if (maxWidth && m.width > maxWidth) { const k = maxWidth / m.width; left = x - m.actualBoundingBoxLeft * k; right = x + m.actualBoundingBoxRight * k; }
    const top = y - m.actualBoundingBoxAscent, bottom = y + m.actualBoundingBoxDescent;
    const pts = [[left, top], [right, top], [left, bottom], [right, bottom]].map(([px, py]) => [t.a * px + t.c * py + t.e, t.b * px + t.d * py + t.f]);
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    window.boxes.push({ text: String(text), x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) });
    return orig.call(this, text, x, y, maxWidth);
  };
  return true;
})()`;
const overlaps = (a, b, pad) => a.x0 - pad < b.x1 && b.x0 - pad < a.x1 && a.y0 - pad < b.y1 && b.y0 - pad < a.y1;

for (const [width, height, orientation] of [[320, 568, "portrait"], [568, 320, "landscape"], [390, 844, "portrait"]])
  test(`a badge never covers the label of a short, wide key at ${width} x ${height}`, { skip: !chrome && "Chrome is not installed" }, async (t) => {
    const server = http.createServer(async (req, res) => {
      if (req.url === "/api/events") return res.writeHead(204).end();
      if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
    });
    await new Promise((r) => server.listen(0, "127.0.0.1", r));
    const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
    t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
    await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation });
      const { playerId } = await phone.ready();
      await phone.evaluate(record);
      host.setView(playerId, surface({ id: "quiz", root: column([
        lcd({ id: "q", text: "Which word reads the same forwards and backwards?" }),
        keys([{ id: "boost", label: "USE BOOST", badge: "x2", color: "#ffd276", event: "boost" }], { size: 62, shape: "paddle" }),
        keys([{ id: "ready", label: "READY TO PLAY", badge: "SCORE 120", badgeTone: "good", event: "ready" }], { size: 56, shape: "screen" }),
      ]) }));
      let boxes = [];
      for (let i = 0; i < 40 && !boxes.some((b) => b.text === "X2"); i++) { await delay(100); boxes = await phone.evaluate("window.boxes"); }
      for (const [badgeText, labelWords] of [["X2", ["USE", "BOOST", "USE BOOST"]], ["SCORE 120", ["READY", "TO", "PLAY", "READY TO PLAY", "READY TO", "TO PLAY"]]]) {
        const badges = boxes.filter((b) => b.text === badgeText), labels = boxes.filter((b) => labelWords.includes(b.text));
        assert.ok(badges.length && labels.length, `${badgeText} and its label were drawn`);
        // The pill around the badge text: the text is about 0.62 of the pill's height tall (pixel
        // font caps are 0.62 of the size); the pill adds 0.6 of its height on each side.
        const text = badges.at(-1), pillHeight = (text.y1 - text.y0) / 0.62 / 0.62;
        const pill = { x0: text.x0 - 0.6 * pillHeight, x1: text.x1 + 0.6 * pillHeight, y0: (text.y0 + text.y1) / 2 - pillHeight / 2, y1: (text.y0 + text.y1) / 2 + pillHeight / 2 };
        for (const label of labels.slice(-3)) assert.ok(!overlaps(pill, label, 1), `${badgeText} pill overlaps "${label.text}": ${JSON.stringify({ pill, label })}`);
      }
      assert.deepEqual(phone.errors(), []);
    });
  });

// Found by the final review of 0.3.0: a long badge on narrow paddles left negative room for the
// icon, the glyph threw, and the rest of the controller never drew.
test("long badges on narrow paddles never stop the controller from drawing", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  const server = http.createServer(async (req, res) => {
    if (req.url === "/api/events") return res.writeHead(204).end();
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    for (const [width, height, orientation] of [[568, 320, "landscape"], [320, 568, "portrait"], [1024, 768, "landscape"]]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation });
      const { playerId } = await phone.ready();
      host.setView(playerId, surface({ id: "undo-row", root: column([
        lcd({ id: "info", text: "Eight narrow keys with long badges" }),
        keys(Array.from({ length: 8 }, (_, i) => ({ id: "undo-" + i, label: "UNDO", icon: "undo", badge: "WWWWWWWWWWWW", event: "undo" })), { size: 62, shape: "paddle", columns: 8 }),
      ]) }));
      let ids = [];
      for (let i = 0; i < 40 && ids.length < 8; i++) { await delay(100); ids = (await phone.controls()).map((c) => c.id).filter((id) => /^undo-\d$/.test(id)); }
      assert.equal(ids.length, 8, `all eight keys are drawn and reachable at ${width} x ${height}`);
      assert.deepEqual(phone.errors(), [], `no paint error at ${width} x ${height}`);
      await phone.close();
    }
  });
});
