import test from "node:test";
import assert from "node:assert/strict";
import { findChrome, withControllerTest, waitFor } from "../testing/index.mjs";
import { startTennisHost } from "../examples/games/tennis-host.mjs";

test("Rally Court sends keyboard presses and releases when gamepads are blocked", { timeout: 60000 }, async t => {
  if (!await findChrome()) return t.skip("Chrome is not installed");
  const app = await startTennisHost({ manual: true });
  t.after(() => app.close());
  app.server.prependListener("request", (req, res) => res.setHeader("Permissions-Policy", "gamepad=()"));
  await withControllerTest({}, async driver => {
    const page = await driver.openPage(app.origin);
    await page.waitFor("Boolean(window.rallyCourt)");
    const result = await page.evaluate(`(() => {
      document.getElementById("keyboard").checked = true;
      document.body.dispatchEvent(new KeyboardEvent("keydown", { code: "ArrowRight", bubbles: true }));
      try { navigator.getGamepads(); } catch (error) { return error.name; }
    })()`);
    assert.equal(result, "SecurityError");
    await waitFor(() => app.inputs.get("keyboard")?.axes[0] === 1, { timeoutMs: 3000 });
    await page.evaluate('document.body.dispatchEvent(new KeyboardEvent("keyup", { code: "ArrowRight", bubbles: true }))');
    await waitFor(() => app.inputs.get("keyboard")?.axes[0] === 0, { timeoutMs: 3000 });
    await page.close();
  });
});
