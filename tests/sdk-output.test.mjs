import test from "node:test";
import assert from "node:assert/strict";
import { Session } from "../src/client.mjs";
import { PeerLink } from "../src/peer.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { encodeInput, decodeInput } from "../src/wire.mjs";
import { ReadoutQueue } from "../src/output.mjs";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
function session(t) {
  const session = new Session({ endpoint: "ws://127.0.0.1:49200/ws", room: "ROOM01", token: "t".repeat(32), role: "host", peer: false });
  const sent = [];
  session.ready = true;
  session.socket = { readyState: 1, bufferedAmount: 0, send: data => sent.push({ frame: JSON.parse(data), at: performance.now() }), close() {} };
  t.after(() => session.close());
  return { session, sent };
}

test("Session coalesces readouts before sending, merges fields and retains the final clear", async t => {
  const { session: s, sent } = session(t);
  for (let tick = 0; tick < 60; tick++) for (let player = 0; player < 4; player++) {
    assert.equal(s.send({ type: "command", command: "instruments", payload: { playerId: `p${player}`, patch: { rpm: tick / 60 } } }), true);
  }
  for (let player = 0; player < 4; player++) {
    s.send({ type: "command", command: "instruments", payload: { playerId: `p${player}`, patch: { lcd: ["FINAL"], rpm: null } } });
  }
  await sleep(160);
  assert.ok(sent.length <= 8, `${sent.length} frames for one burst`);
  for (let player = 0; player < 4; player++) {
    const frames = sent.filter(f => f.frame.payload.playerId === `p${player}`);
    assert.deepEqual(frames.at(-1).frame.payload.patch, { rpm: null, lcd: ["FINAL"] });
    for (let i = 1; i < frames.length; i++) assert.ok(frames[i].at - frames[i - 1].at >= 49);
  }
});

test("a backed-up Session retains bounded readouts while stop feedback uses the reserved space", async t => {
  const { session: s, sent } = session(t);
  s.socket.bufferedAmount = 250000;
  let accepted = 0;
  for (let player = 0; player < 100; player++) {
    if (s.send({ type: "command", command: "instruments", payload: { playerId: `p${player}`, patch: { rpm: 1 } } })) accepted++;
  }
  assert.ok(accepted > 0 && accepted <= 32);
  assert.equal(sent.length, 0);
  assert.equal(s.stopFeedback("p0"), true);
  assert.equal(sent.at(-1).frame.payload.mode, "stop");
  s.socket.bufferedAmount = 0;
  await sleep(60);
  assert.ok(sent.some(f => f.frame.command === "instruments"), "latest values resume after pressure clears");
  s.close();
  const count = sent.length;
  await sleep(30);
  assert.equal(sent.length, count, "close cancels pending output");
});

test("a rejected full view keeps pending readouts available for retry", async t => {
  const { session: s, sent } = session(t);
  s.socket.bufferedAmount = 250000;
  assert.equal(s.command("instruments", { playerId: "p0", patch: { rpm: 1 } }), true);
  assert.equal(s.command("view", { playerId: "p0", view: { kind: "gamepad" } }), false);
  s.socket.bufferedAmount = 0;
  await sleep(30);
  assert.equal(sent.at(-1)?.frame.command, "instruments");
});

test("peer data channels check byte budgets and keep capacity for releases and stop feedback", () => {
  const sent = [];
  const channel = { readyState: "open", bufferedAmount: 250000, send: frame => sent.push(frame) };
  const link = Object.create(PeerLink.prototype);
  link.pc = { iceConnectionState: "connected" };
  link.input = channel; link.control = { ...channel }; link.closed = false;
  const input = NEUTRAL(); input.axes[0] = 1;
  assert.equal(link.sendInput(encodeInput(input, 1)), false);
  assert.equal(link.sendInput(encodeInput(NEUTRAL(), 2)), true);
  assert.equal(link.sendControl({ type: "feedback", mode: "cue", cue: "ui.tap" }), false);
  assert.equal(link.sendControl({ type: "feedback", mode: "stop" }), true);
  const partialRelease = NEUTRAL(); partialRelease.buttons[1] = 1;
  assert.equal(link.sendInput(encodeInput(partialRelease, 3), { priority: true }), true, "a button release while another is held has reserved capacity");
  link.control.bufferedAmount = 262144;
  assert.equal(link.sendReliable(encodeInput(NEUTRAL(), 4)), false);
  assert.equal(sent.length, 3);
});

test("Session marks a partial button release as priority on a direct peer link", t => {
  const { session: s } = session(t), frames = [];
  s.role = "player"; s.inputPath = "peer";
  s.peer = { route: "lan", close() {}, sendInput(bytes, options) { frames.push({ ...decodeInput(bytes), ...options }); return true; } };
  const input = NEUTRAL(); input.buttons[0] = input.buttons[1] = 1;
  s.input(input); input.buttons[0] = 0; s.input(input);
  assert.ok(frames.some(frame => frame.input.buttons[0] === 0 && frame.input.buttons[1] === 1 && frame.priority));
});

test("sixteen readout streams share an aggregate budget and deliver every final value", () => {
  let now = 0, serial = 0;
  const timers = new Map(), sent = [];
  const queue = new ReadoutQueue((id, patch) => sent.push({ id, patch, at: now }), {
    now: () => now, later: (fn, ms) => { timers.set(++serial, { fn, at: now + ms }); return serial; }, cancel: id => timers.delete(id),
  });
  function advance(until) {
    for (;;) {
      const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
      if (!next || next[1].at > until) break;
      timers.delete(next[0]); now = next[1].at; next[1].fn();
    }
    now = until;
  }
  for (let tick = 0; tick < 60; tick++) {
    advance(tick * 1000 / 60);
    for (let player = 0; player < 16; player++) queue.update(`p${player}`, { rpm: tick / 60 });
  }
  assert.ok(sent.length <= 100);
  advance(1250);
  for (let player = 0; player < 16; player++) {
    const frames = sent.filter(frame => frame.id === `p${player}`);
    assert.equal(frames.at(-1).patch.rpm, 59 / 60);
    assert.ok(frames.slice(1).every((frame, i) => frame.at - frames[i].at >= 50));
  }
  assert.ok(sent.slice(1).every((frame, i) => frame.at - sent[i].at >= 10));
  queue.close(); assert.equal(timers.size, 0);
});

test("Unity's actual WebGL bridge counts UTF-8 bytes and reserves buffer space for stops", async () => {
  const source = await readFile(new URL("../integrations/unity/Plugins/WebGL/ControllerPlus.jslib", import.meta.url), "utf8");
  const sent = [], socket = { readyState: 1, bufferedAmount: 250000, send: frame => sent.push(frame), close() { this.readyState = 3; } };
  // Emscripten exposes $ControllerPlusSockets as this global when linking the bridge.
  const context = { LibraryManager: { library: {} }, mergeInto: Object.assign, UTF8ToString: text => text, TextEncoder, ControllerPlusSockets: { sockets: { 1: socket } } };
  vm.runInNewContext(source, context);
  const send = context.LibraryManager.library.ControllerPlusSend;
  assert.equal(send(1, "normal", 0), 0);
  assert.equal(send(1, "stop", 1), 1);
  socket.bufferedAmount = 262142;
  assert.equal(send(1, "éé", 1), 0, "check encoded bytes, including the proposed message");
  assert.equal(socket.readyState, 1, "pressure retains the connection for a later retry");
  assert.deepEqual(sent, ["stop"]);
});
