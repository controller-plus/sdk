import assert from "node:assert/strict";
import test from "node:test";
import { BUILTIN_FEEDBACK } from "../src/feedback.mjs";
import { FeedbackPlayer } from "../web/feedback.mjs";

const entry = {
  id: "court.tap",
  fallback: "ui.tap",
  sound: { url: "/tap.wav", mime: "audio/wav", sha256: "1".repeat(64), maxBytes: 1024 },
};

function controller(t, muted = false) {
  const requests = [];
  const pulses = [];
  const globals = {
    localStorage: { getItem: () => JSON.stringify({ sound: !muted }), setItem() {} },
    document: { hidden: false },
    navigator: { vibrate: (steps) => { pulses.push(steps); return true; } },
    location: new URL("https://example.invalid/phone"),
    fetch: async (url) => { requests.push(url); return { ok: false }; },
    AudioContext: class {
      state = "running";
      async resume() {}
      async close() {}
    },
  };
  for (const [key, value] of Object.entries(globals)) {
    const saved = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, writable: true, configurable: true });
    t.after(() => {
      if (saved) Object.defineProperty(globalThis, key, saved);
      else delete globalThis[key];
    });
  }
  const player = new FeedbackPlayer({ endpoint: "wss://example.invalid/ws" });
  return { player, requests, pulses };
}

test("muted join, reconnect and catalog updates make no sound requests", async (t) => {
  const { player, requests, pulses } = controller(t, true);
  await player.unlock();
  await player.register([entry]);
  player.setActive(false);
  player.setActive(true);
  await player.unlock();
  await player.prefetch();
  await player.play({ mode: "cue", cue: entry.id });
  assert.deepEqual(requests, []);
  assert.equal(player.audio, undefined);
  assert.ok(pulses.some(Array.isArray), "vibration still works while sounds are off");
  player.configure("sound", true);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(player.audio.state, "running");
  assert.ok(requests.includes("https://example.invalid/tap.wav"));
  assert.equal(requests.filter((s) => s.includes("/sdk/assets/feedback/")).length,
    Object.keys(BUILTIN_FEEDBACK).length);
  await player.dispose();
});

test("muting during a download aborts it and stops the remaining queue", async (t) => {
  const { player } = controller(t);
  const first = Promise.withResolvers();
  const seen = [];
  globalThis.fetch = async (_url, { signal }) => {
    seen.push(signal);
    if (seen.length > 1) return { ok: false };
    first.resolve();
    return new Promise((resolve) => {
      signal.addEventListener("abort", () => resolve({ ok: false }), { once: true });
    });
  };
  const pending = player.unlock();
  await first.promise;
  player.configure("sound", false);
  assert.equal(seen[0].aborted, true);
  await pending;
  assert.equal(seen.length, 1);
  await player.dispose();
});

test("a slow cache lookup cannot revive downloads after mute or a canceled preload", async (t) => {
  const { player, requests } = controller(t);
  const read = Promise.withResolvers();
  const started = Promise.withResolvers();
  player.cache.get = () => { started.resolve(); return read.promise; };
  const pending = player.unlock();
  await started.promise;
  player.configure("sound", false);
  player.setActive(false);
  player.setActive(true);
  read.resolve(null);
  await pending;
  assert.equal(requests.length, 0);
  await player.dispose();
});
