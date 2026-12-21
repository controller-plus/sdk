import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import crypto from "node:crypto";
import http from "node:http";
import { WebSocket } from "ws";
import {
  BUILTIN_FEEDBACK,
  validateCatalog,
  validateFeedback,
  inspectFeedbackWav,
} from "../src/feedback.mjs";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { FeedbackCache, FeedbackPlayer } from "../web/feedback.mjs";
test("a trailing small data chunk cannot hide a long first WAV chunk", async () => {
  const original = await fs.readFile(
    new URL("../assets/feedback/game.win.wav", import.meta.url),
  );
  const extra = Buffer.alloc(10);
  extra.write("data");
  extra.writeUInt32LE(2, 4);
  const duplicate = Buffer.concat([original, extra]);
  duplicate.writeUInt32LE(duplicate.length - 8, 4);
  assert.throws(() => inspectFeedbackWav(duplicate), /Duplicate/);
  const repeatedFormat = Buffer.concat([
    original.subarray(0, 36),
    original.subarray(12, 36),
    original.subarray(36),
  ]);
  repeatedFormat.writeUInt32LE(repeatedFormat.length - 8, 4);
  assert.throws(() => inspectFeedbackWav(repeatedFormat), /Duplicate/);
});
test("feedback status distinguishes custom haptics, unknown cues and muted channels", async () => {
  const previous = globalThis.document;
  globalThis.document = { hidden: false };
  try {
    const statuses = [];
    const p = new FeedbackPlayer({
      endpoint: "wss://game.example/game/ws",
      result: (r) => statuses.push(r.status),
    });
    p.preferences = { sound: false, vibration: true };
    p.vibration = () => true;
    p.catalog.set("custom.pattern", {
      id: "custom.pattern",
      fallback: "game.hit",
      pattern: [{ atMs: 0, durationMs: 50, intensity: 1 }],
    });
    await p.play({ mode: "cue", cue: "custom.pattern", id: "a" });
    await p.play({ mode: "cue", cue: "unknown.cue", id: "b" });
    assert.deepEqual(statuses, ["played", "fallback"]);
    const entry = {
      id: "custom.sound",
      fallback: "game.hit",
      sound: {
        url: "a.wav",
        mime: "audio/wav",
        sha256: "b".repeat(64),
        maxBytes: 100,
      },
    };
    assert.equal(
      validateCatalog([entry], p.endpoint)[0].sound.url,
      "https://game.example/a.wav",
    );
  } finally {
    globalThis.document = previous;
  }
});
test("all 17 original cues decode as bounded PCM and match the shipped hashes", async () => {
  assert.equal(Object.keys(BUILTIN_FEEDBACK).length, 17);
  for (const cue of Object.values(BUILTIN_FEEDBACK)) {
    const data = await fs.readFile(
      new URL("../assets/feedback/" + cue.sound.file, import.meta.url),
    );
    const info = inspectFeedbackWav(data);
    assert(info.duration > 0 && info.duration <= 5);
    assert.equal(
      crypto.createHash("sha256").update(data).digest("hex"),
      cue.sound.sha256,
    );
    const malicious = Buffer.from(data);
    malicious.writeUInt32LE(0xffffffff, 16);
    assert.throws(() => inspectFeedbackWav(malicious));
  }
});
test("custom audio rejects foreign origins, credentials, oversized catalogs and invalid patterns", () => {
  const sound = {
    url: "/sound.wav",
    mime: "audio/wav",
    sha256: "a".repeat(64),
    maxBytes: 100,
  };
  const entry = { id: "level.hit", fallback: "game.hit", sound };
  assert.equal(
    validateCatalog([entry], "wss://game.example/ws")[0].sound.url,
    "https://game.example/sound.wav",
  );
  for (const url of [
    "https://other.example/a.wav",
    "https://user:pass@game.example/a.wav",
    "http://game.example/a.wav",
    "file:///tmp/a.wav",
  ])
    assert.throws(() =>
      validateCatalog(
        [{ ...entry, sound: { ...sound, url } }],
        "wss://game.example/ws",
      ),
    );
  assert.throws(() =>
    validateCatalog(Array(33).fill(entry), "wss://game.example/ws"),
  );
  for (const value of [NaN, Infinity, 2, -1])
    assert.throws(() =>
      validateFeedback({
        mode: "rumble",
        low: value,
        high: 0,
        durationMs: 100,
      }),
    );
  assert.throws(() =>
    validateFeedback({
      mode: "cue",
      cue: "game.hit",
      pattern: [{ atMs: 1900, durationMs: 200, intensity: 1 }],
    }),
  );
});
test("audio cache evicts old bytes; stopping playback preserves downloads until backgrounding", async () => {
  const cache = new FeedbackCache(6);
  await cache.put("a", new Uint8Array(3));
  await cache.put("b", new Uint8Array(3));
  await cache.get("a");
  await cache.put("c", new Uint8Array(3));
  assert.equal(await cache.get("b"), null);
  assert.equal(cache.bytes, 6);
  let stopped = 0,
    aborted = 0;
  const player = Object.assign(Object.create(FeedbackPlayer.prototype), {
    generation: 0,
    catalogGeneration: 0,
    requests: new Set([
      {
        abort() {
          aborted++;
        },
      },
    ]),
    voices: new Set([
      {
        stop() {
          stopped++;
        },
      },
    ]),
  });
  player.stop();
  assert.equal(player.generation, 1);
  assert.equal(stopped, 1);
  assert.equal(aborted, 0);
  player.setActive(false);
  assert.equal(aborted, 1);
});
test("an actual engine connection sends per-player cues, catalogs, rumble and stop", async (t) => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const host = new ControllerHost({
    server,
    origin: `http://127.0.0.1:${server.address().port}`,
  });
  t.after(async () => {
    await host.close();
    await new Promise((r) => server.close(r));
  });
  const c = host.credentials();
  const engine = new Session({
    ...c,
    token: c.hostToken,
    role: "host",
    WebSocketImpl: WebSocket,
    reconnect: false,
  });
  await engine.connect();
  t.after(() => engine.close());
  const phone = Session.fromQR(c.joinURL, {
    WebSocketImpl: WebSocket,
    reconnect: false,
    capabilities: ["output.feedback.v1"],
  });
  await phone.connect();
  t.after(() => phone.close());
  const once = (type) =>
    new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(Error("Missing " + type)), 1000);
      const off = phone.on(type, (f) => {
        off();
        clearTimeout(timer);
        resolve(f);
      });
    });
  let got = once("feedback");
  engine.playFeedback(phone.playerId, "game.hit", { id: "hit1" });
  assert.equal((await got).cue, "game.hit");
  got = once("feedback");
  engine.rumble(phone.playerId, { low: 0.5, high: 0.2, durationMs: 120 });
  assert.equal((await got).durationMs, 120);
  got = once("feedback");
  engine.stopFeedback(phone.playerId);
  assert.equal((await got).mode, "stop");
  got = once("feedback-catalog");
  engine.registerFeedbackCatalog([
    {
      id: "level.alert",
      fallback: "game.warning",
      pattern: [{ atMs: 0, durationMs: 50, intensity: 0.5 }],
    },
  ]);
  assert.equal((await got).entries[0].id, "level.alert");
});

test("a browser's vibration has one strength, so a faint cue is a short pulse and a strong one a long pulse", async () => {
  const { vibrationSteps } = await import("../web/feedback.mjs");
  // Shooter Demo: a shot (0.9 for 60 ms), a reload tick (0.22 for 16 ms), the empty click (0.18 for 35 ms).
  assert.deepEqual(vibrationSteps([{ atMs: 0, durationMs: 60, intensity: .9 }]), [54]);
  assert.deepEqual(vibrationSteps([{ atMs: 0, durationMs: 16, intensity: .22 }]), [8], "never under 8 ms");
  assert.deepEqual(vibrationSteps([{ atMs: 0, durationMs: 35, intensity: .18 }]), [8]);
  // A pattern that starts later begins with a pause; pulses keep their places; silence is no pulse.
  assert.deepEqual(vibrationSteps([{ atMs: 0, durationMs: 100, intensity: .35 }, { atMs: 170, durationMs: 70, intensity: .4 }]), [35, 135, 28]);
  assert.deepEqual(vibrationSteps([{ atMs: 40, durationMs: 50, intensity: 1 }]), [0, 40, 50]);
  assert.deepEqual(vibrationSteps([{ atMs: 0, durationMs: 50, intensity: 0 }]), []);
  // Overlapping pulses become one.
  assert.deepEqual(vibrationSteps([{ atMs: 0, durationMs: 40, intensity: 1 }, { atMs: 30, durationMs: 40, intensity: 1 }]), [70]);
  // Every built-in cue gives a valid navigator.vibrate pattern of whole milliseconds.
  for (const [name, cue] of Object.entries(BUILTIN_FEEDBACK)) {
    const steps = vibrationSteps(cue.pattern);
    assert.ok(steps.length > 0 && steps.every(n => Number.isInteger(n) && n >= 0), name);
  }
});

test("corner contact collapses to one short impact, while stronger hits and stops still work",async()=>{
  const doc=globalThis.document;
  globalThis.document={hidden:false};
  try {
    const statuses=[], player=new FeedbackPlayer({endpoint:"wss://game.example/game/ws",result:r=>statuses.push(r.status)});
    let count=0;
    player.vibration=()=>{count++;return true;};
    const pulse=(high=.6,durationMs=115)=>player.play({mode:"rumble",high,low:.3,durationMs,id:"corner"});
    for(let i=0;i<360;i++)await pulse();
    assert.equal(count,1);
    assert.equal(statuses.filter(s=>s==='rate_limited').length,359);
    await pulse(1,170);assert.equal(count,2);
    await player.play({mode:'stop',channel:'vibration'});
    await pulse();assert.equal(count,3);
    await pulse(.45,250);await pulse(.45,250);assert.equal(count,5);
  }finally{globalThis.document=doc;}
});
