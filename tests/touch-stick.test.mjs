import test from "node:test";
import assert from "node:assert/strict";
import { padLayout, padTargets, touchStickVector } from "../web/gamepad-layout.mjs";

test("touch response follows the well on compact, full and custom controllers", () => {
  const options = [{ compact: { move: "stick" } }, { complete: true }, { analog: true },
    { parts: { left: "stick-buttons", right: "stick-dpad", shoulders: "lr" } }];
  for (const spec of options) {
    const sticks = padTargets(padLayout(spec)).filter(t => t.kind === "stick");
    assert.equal(sticks.length, spec.complete || spec.parts ? 2 : 1);
    for (const {center, radius} of sticks) {
      let last = 0;
      for (let n = 5; n <= 95; n++) {
        const d = radius * n / 100;
        const [x,y] = touchStickVector([center[0] - .6 * d, center[1] + .8 * d], center, radius);
        const r = Math.hypot(x,y);
        assert.ok(r > last && r < 1);
        assert.ok(Math.abs(x + .6 * r) < 1e-6 && Math.abs(y - .8 * r) < 1e-6);
        if (n === 50) assert.ok(Math.abs(r - .45) < 1e-6);
        last = r;
      }
      for (const [fraction, expected] of [[0,0],[.03,0],[.25,.193],[.75,.737],[.98,1],[2,1]]) {
        const [x,y] = touchStickVector([center[0] + radius * fraction, center[1]], center, radius);
        assert.ok(Math.abs(x - expected) < .002);
        assert.equal(y, 0);
      }
    }
  }
});
