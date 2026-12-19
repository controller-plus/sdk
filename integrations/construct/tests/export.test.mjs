// Runs a real Construct "Web (HTML5)" export of the Phone Dots sample, with the real local host and two real phone pages.
// The export comes from the Construct editor (Menu, Project, Export, Web (HTML5), then unzip it into an empty folder):
//   CONSTRUCT_EXPORT_DIR=<that folder> node --test integrations/construct/tests/export.test.mjs
// Skipped when the variable or Chrome is missing, because the export is made by Construct's own editor and is not in the repository.
import test from "node:test";
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import path from "node:path";
import { withControllerTest, findChrome, waitFor } from "../../../testing/index.mjs";
import { serveExport } from "../sample/serve-export.mjs";

const dir = process.env.CONSTRUCT_EXPORT_DIR, chrome = await findChrome();
const skip = (!dir && "set CONSTRUCT_EXPORT_DIR to an unzipped Construct Web (HTML5) export of the sample") || (!chrome && "Chrome not found");

test("exported Phone Dots game: two phones, independent seats, targeted feedback, private question", { timeout: 120000, skip }, async (t) => {
  assert.ok(existsSync(path.join(dir, "scripts/plugins/ControllerPlus_Phones/c3runtime/instance.js")), "the export contains the add-on's runtime");
  const site = await serveExport({ dir });
  t.after(() => site.close());
  await withControllerTest({}, async (driver) => {
    const page = await driver.openPage(site.pageOrigin + "/", { width: 1000, height: 600 });
    const problems = [];
    driver.cdp.on("event", (f) => {
      if (f.sessionId !== page.sessionId) return;
      if (f.method === "Runtime.exceptionThrown" || (f.method === "Runtime.consoleAPICalled" && f.params.type === "error")) problems.push(JSON.stringify(f.params).slice(0, 200));
      if (f.method === "Network.responseReceived" && f.params.response.status >= 400) problems.push(`${f.params.response.status} ${f.params.response.url}`);
    });
    await page.send("Network.enable");
    // Dark pixels of the game canvas inside a band of rows and left of the QR overlay (x < 395): [leftmost, rightmost].
    const extent = async (y0, y1) => {
      const data = (await page.send("Page.captureScreenshot", { format: "png" })).data;
      return page.evaluate(`new Promise((done) => { const i = new Image(); i.onload = () => { const c = document.createElement("canvas"); c.width = i.width; c.height = i.height;
        const x = c.getContext("2d"); x.drawImage(i, 0, 0); const p = x.getImageData(0, ${y0}, i.width, ${y1 - y0}).data; let lo = 1e9, hi = -1;
        for (let k = 0; k < p.length; k += 4) { const px = (k / 4) % i.width; if (px >= 395) continue; if (p[k] < 80 && p[k + 1] < 80 && p[k + 2] < 80) { lo = Math.min(lo, px); hi = Math.max(hi, px); } }
        done([lo, hi]); }; i.src = "data:image/png;base64,${data}"; })`);
    };
    await waitFor(() => site.app.host.hosts.size === 1, { timeoutMs: 20000, message: "the exported game opened a room on the host" });
    const { joinURL, hostToken } = site.app.host.credentials();
    const ada = await driver.openPhone(joinURL, { name: "Ada" });
    await waitFor(() => site.app.host.players.size === 1, { timeoutMs: 10000 });
    const bo = await driver.openPhone(joinURL, { name: "Bo" });
    await waitFor(() => site.app.host.players.size === 2, { timeoutMs: 10000 });
    assert.deepEqual([...site.app.host.players.values()].map((p) => p.name), ["Ada", "Bo"]);
    const rowA = [235, 285], rowB = [300, 345];
    const [a0, b0] = [await waitFor(async () => { const e = await extent(...rowA); return e[1] > 0 && e; }, { timeoutMs: 8000, message: "Ada's dot is drawn" }), await extent(...rowB)];
    assert.ok(b0[1] > 0, "Bo's dot is drawn");

    // Each seat moves on its own: Ada's stick moves only Ada's dot.
    await ada.stick(1, 0); await new Promise((r) => setTimeout(r, 300)); await ada.release(); await new Promise((r) => setTimeout(r, 300));
    const a1 = await extent(...rowA), b1 = await extent(...rowB);
    assert.ok(a1[0] > a0[0] + 40, `Ada's dot moved right (${a0[0]} to ${a1[0]})`);
    assert.equal(b1[0], b0[0], "Bo's dot did not move");

    // Targeted feedback: Ada's main button scores for Ada and her phone alone gets the sound cue and the buzz.
    assert.deepEqual(await bo.feedback(), []);
    const wasA = await extent(...rowA);
    await ada.tap("face.south");
    await waitFor(async () => (await ada.feedback()).length >= 2, { timeoutMs: 5000, message: "Ada's phone got feedback" });
    const frames = (await ada.feedback()).map((f) => f.frame);
    assert.ok(frames.some((f) => f.mode === "cue" && f.cue === "game.pickup"), "a sound cue reached Ada");
    assert.ok(frames.some((f) => f.mode === "rumble"), "a buzz reached Ada");
    assert.deepEqual(await bo.feedback(), [], "nothing reached Bo");
    assert.ok((await waitFor(async () => { const e = await extent(...rowA); return e[1] > wasA[1] + 20 && e; }, { timeoutMs: 5000, message: "Ada's score text grew" })));

    // A private question: Bo's secondary button shows choices on Bo's phone only; his answer comes back and he gets a message.
    await bo.tap("face.east");
    await waitFor(async () => (await bo.snapshot()).view?.surface?.id?.startsWith("choices/"), { timeoutMs: 5000, message: "Bo got the question" });
    assert.ok(!(await ada.snapshot()).view?.surface?.id?.startsWith("choices/"), "Ada did not get Bo's question");
    await bo.tap("c-0");
    await waitFor(async () => (await bo.snapshot()).view?.surface?.id === "waiting/Thanks/You said yes.", { timeoutMs: 5000, message: "Bo's answer came back as an event" });

    assert.deepEqual(problems, [], "the exported page had no console errors or failed requests");
    assert.ok(!(await page.evaluate("document.documentElement.outerHTML")).includes(hostToken), "the host token is not in the page");
  });
});
