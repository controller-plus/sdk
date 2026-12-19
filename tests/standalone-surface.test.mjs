// A page that embeds the surface renderer without the controller's stylesheet still paints:
// the renderer brings its own pixel font (0.2.1 waited for faces that were never declared).
import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { serveControllerAssets } from "../adapters/node-host.mjs";
import { findChrome, withControllerTest } from "../testing/index.mjs";

const chrome = await findChrome();
const page = `<!doctype html><meta charset="utf-8"><title>Bare renderer</title>
<style>body{margin:0;background:#172030}#pad{height:402px;width:874px;position:relative}.surface-canvas{position:absolute;inset:0;width:100%;height:100%}</style>
<div id="pad"></div>
<script type="module">
import { createSurfaceView } from '/sdk/web/surface.mjs';
import { surface, column, lcd, keys } from '/sdk/src/surface.mjs';
createSurfaceView({ element: document.getElementById('pad') }).show(surface({ id: 'bare', root: column([
  lcd({ size: 100, title: 'BARE PAGE', text: 'No font declarations' }),
  keys([1, 2, 3, 4].map((n) => ({ id: 'k' + n, label: String(n), badge: 'X' + n, button: n - 1 })), { shape: 'paddle', columns: 4 }),
]) }));
</script>`;
const painted = `(() => {
  const canvas = document.querySelectorAll('#pad canvas')[1];
  if (!canvas) return 0;
  const rgba = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
  let n = 0;
  for (let i = 3; i < rgba.length; i += 4) if (rgba[i]) n++;
  return n;
})()`;

test("the surface renderer paints on a page without font declarations", { skip: !chrome && "Chrome is not installed" }, async (t) => {
  const server = http.createServer(async (req, res) => {
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(200, { "Content-Type": "text/html" }).end(page);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  t.after(() => new Promise((r) => server.close(r)));
  await withControllerTest({ chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const bare = await driver.openPage(`http://127.0.0.1:${server.address().port}/`, { width: 1000, height: 540 });
    assert.ok(await bare.waitFor(`${painted} > 10000 && ${painted}`, { timeoutMs: 8000, message: "the controls never painted" }));
    assert.equal(await bare.evaluate("[...document.fonts].filter(f => f.family === 'Pixel' && f.status === 'loaded').length"), 2);
    assert.deepEqual(bare.errors(), []);
  });
});
