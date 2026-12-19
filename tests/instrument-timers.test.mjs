import test from "node:test";
import assert from "node:assert/strict";
import { InstrumentUpdates } from "../src/instruments.mjs";

// In a browser, setTimeout throws "Illegal invocation" when called with another object as `this`.
test("the LCD updater calls the timers the way a browser requires", async () => {
  const real = { set: globalThis.setTimeout, clear: globalThis.clearTimeout };
  globalThis.setTimeout = function (fn, ms) { if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation"); return real.set(fn, ms); };
  globalThis.clearTimeout = function (t) { if (this !== undefined && this !== globalThis) throw new TypeError("Illegal invocation"); return real.clear(t); };
  try {
    const sent = [];
    const updates = new InstrumentUpdates((id) => sent.push(id));
    updates.update("p1");
    updates.update("p1"); // within 50 ms: schedules the trailing update
    await new Promise((r) => real.set(r, 80));
    assert.deepEqual(sent, ["p1", "p1"]);
    updates.update("p1");
    updates.cancelPending("p1");
  } finally {
    globalThis.setTimeout = real.set; globalThis.clearTimeout = real.clear;
  }
});
