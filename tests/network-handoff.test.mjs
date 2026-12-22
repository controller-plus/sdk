import test from "node:test";
import assert from "node:assert/strict";
import { NEUTRAL } from "../src/controls.mjs";
import { decodeInput, encodeInput, encodeRelayed, frameKind, KIND } from "../src/wire.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { PeerLink, PEER_EXTENSIONS, validSignal } from "../src/peer.mjs";
import { waitFor } from "../testing/index.mjs";
import { FakeRTC, session, openProbe, readyProbe, pause, tick } from "./network-transport-fixture.mjs";

for (const wire of [true, false]) test(`active peer failure during drain closes the candidate, replays ${wire ? "binary" : "JSON"} input and schedules a fresh check`, async t => {
  const s = await session({ wire }); t.after(() => s.close());
  const old = await readyProbe(s, "turn");
  old.control.receive({ type: "path-drained" });
  assert.equal(s.peer, old); assert.equal(s.metrics.route, "turn");
  s.lastPathCheck = -Infinity;
  assert.equal(s.checkPath(), true);
  const candidate = await readyProbe(s, "lan");
  assert.equal(s.handoff.link, candidate);
  const held = NEUTRAL(); held.buttons[0] = 1; s.input(held);
  held.buttons[1] = 1; s.input(held);
  held.buttons[1] = 0; s.input(held);
  assert.ok(s.handoff.queue.length);
  s.socket.sent.length = 0;
  old.pc.fail(); await tick();
  candidate.control.receive({ type: "path-drained" });
  await pause(1100);
  assert.ok(candidate.closed, "a cancelled candidate must close instead of blocking every later check");
  assert.equal(s.handoff, null); assert.equal(s.probe, null); assert.equal(s.metrics.route, "relay");
  const buttons = s.socket.sent.flatMap(f => {
    const input = f instanceof Uint8Array && frameKind(f) === KIND.INPUT ? decodeInput(f, { timing: true }).input : f.type === "input" ? f : null;
    return input ? [input.buttons.slice(0, 2).join("")] : [];
  });
  assert.deepEqual(buttons.filter((f, i) => i === 0 || buttons[i - 1] !== f), ["10", "11", "10"]);
  await waitFor(() => s.probe && s.probe !== candidate, { timeoutMs: 2000, message: "fallback must schedule another check after the retry limit" });
  const replacement = await readyProbe(s, "lan");
  replacement.control.receive({ type: "path-drained" });
  assert.equal(s.peer, replacement); assert.equal(s.metrics.route, "local");
  assert.deepEqual(s.lastState.buttons.slice(0, 2), [1, 0]);
});

for (const extensions of [["path-handoff"], null]) test(`probe timeout keeps the working path when support is ${extensions ? "agreed" : "unknown"}`, async t => {
  const s = await session(); t.after(() => s.close());
  const candidate = await openProbe(s, "lan", extensions);
  await pause(750);
  assert.equal(s.metrics.route, "relay"); assert.equal(s.peer, null);
  assert.ok(candidate.closed); assert.equal(s.probe, null);
  candidate.control.receive({ type: "path-ready" });
  assert.equal(s.peer, null, "a late ready cannot resurrect the cancelled candidate");
  assert.ok(s.socket.sent.some(f => f.type === "signal" && f.link === candidate.id && f.data.bye));
  s.lastPathCheck = -Infinity; assert.equal(s.checkPath(), true);
});

for (const extensions of [[], "legacy"]) test(`an actual legacy answer (${extensions === "legacy" ? "omitted" : "empty"} extensions) permits only a first peer`, async t => {
  const s = await session(); t.after(() => s.close());
  const candidate = await openProbe(s, "lan", extensions);
  await pause(750);
  assert.equal(s.peer, candidate); assert.equal(s.metrics.route, "local");
  assert.equal(candidate.handoff, false); assert.ok(!s.handoff);
  s.lastPathCheck = -Infinity;
  assert.equal(s.checkPath(), false, "never send a speculative offer to a working legacy host");
  assert.equal(s.probe, null); assert.equal(candidate.closed, false);
});

test("a timely ready from a host predating capability negotiation still uses the drain", async t => {
  const s = await session(); t.after(() => s.close());
  const candidate = await openProbe(s, "lan", "legacy");
  candidate.control.receive({ type: "path-ready" });
  assert.equal(s.handoff.link, candidate); assert.equal(s.peer, null);
  candidate.control.receive({ type: "path-drained" });
  assert.equal(s.peer, candidate); assert.equal(candidate.handoff, true);
});

test("failed activation cancels the candidate and replays input on the old route", async t => {
  const s = await session(); t.after(() => s.close());
  const candidate = await readyProbe(s);
  const held = NEUTRAL(); held.buttons[0] = 1; s.input(held);
  const send = candidate.control.send.bind(candidate.control);
  candidate.control.send = data => {
    if (typeof data === "string" && JSON.parse(data).type === "path-active") throw new Error("Channel closed");
    send(data);
  };
  candidate.control.receive({ type: "path-drained" });
  assert.ok(candidate.closed); assert.equal(s.probe, null); assert.equal(s.handoff, null);
  assert.equal(s.peer, null); assert.equal(s.metrics.route, "relay");
  const inputs = s.socket.sent.filter(f => f instanceof Uint8Array && frameKind(f) === KIND.INPUT);
  assert.equal(decodeInput(inputs.at(-1), { timing: true }).input.buttons[0], 1);
});

for (const reason of ["failed candidate", "closed candidate", "failed marker", "timeout", "queue overflow"]) test(`cancelling a drain closes the candidate: ${reason}`, async t => {
  const s = await session(); t.after(() => s.close());
  const candidate = await openProbe(s);
  if (reason === "failed marker") {
    const send = s.send.bind(s);
    s.send = frame => frame.event === "sdk-path-drain" ? false : send(frame);
  }
  candidate.control.receive({ type: "path-ready" });
  const state = NEUTRAL(); state.buttons[0] = 1; s.input(state);
  state.buttons[0] = 0; s.input(state);
  if (reason === "failed candidate") candidate.pc.fail();
  if (reason === "closed candidate") candidate.close(false);
  if (reason === "timeout") await pause(1100);
  if (reason === "queue overflow") {
    for (let i = 0; i < 260; i++) { state.buttons[0] = (i + 1) % 2; s.input(state, true); }
  }
  assert.ok(candidate.closed); assert.equal(s.probe, null); assert.equal(s.handoff, null);
  assert.equal(s.metrics.route, "relay");
  const inputs = s.socket.sent.filter(f => f instanceof Uint8Array && frameKind(f) === KIND.INPUT)
    .map(f => decodeInput(f, { timing: true }).input.buttons[0]);
  const edges = inputs.filter((v, i) => i === 0 || inputs[i - 1] !== v);
  assert.deepEqual(edges.slice(edges[0] === 0 ? 1 : 0, edges[0] === 0 ? 3 : 2), [1, 0]);
});

test("peer extensions travel in descriptions, survive legacy signal validation, and ignore unknown names", async t => {
  const sent = [];
  const link = new PeerLink({ role: "offer", RTCPeerConnectionImpl: FakeRTC, extensions: PEER_EXTENSIONS, signal: f => sent.push(f) });
  t.after(() => link.close(false));
  await link.start();
  assert.deepEqual(sent[0].extensions, ["path-handoff"]);
  // Earlier signaling relays validate description type, SDP and total size, then forward data.
  assert.equal(sent[0].description.type, "offer"); assert.ok(JSON.stringify(sent[0]).length < 6000);
  assert.equal(link.remoteExtensions, null);
  await link.receive({ description: { type: "answer", sdp: "example-answer" }, extensions: ["future", "path-handoff"] });
  assert.deepEqual([...link.remoteExtensions], ["path-handoff"]);
  assert.equal(validSignal({ description: { type: "answer", sdp: "example-answer" }, extensions: "path-handoff" }), false);
  assert.equal(validSignal({ description: { type: "answer", sdp: "example-answer" }, extensions: null }), false);
  assert.equal(validSignal({ description: { type: "answer", sdp: "example-answer" }, extensions: Array(17).fill("x") }), false);
});

async function hostLink(t, extensions) {
  const room = new RelayRoom({ room: "NET123", endpoint: "ws://localhost", hostToken: "example", joinURL: "http://localhost/join" }, class {}, {
    RTCPeerConnectionImpl: FakeRTC, localControllers: false,
  });
  t.after(() => room.close());
  room.session.emit("state", { room: { players: [{ id: "p1", name: "Player", connected: true }] } });
  const frames = []; room.on("input", f => frames.push(f.input.buttons[0]));
  room.session.emit("signal", { playerId: "p1", link: "abcd12", data: {
    description: { type: "offer", sdp: "example-offer" }, ...(extensions ? { extensions } : {}),
  } });
  await tick();
  const link = room.pendingLinks.get("p1").link;
  link.pc.open(); await tick();
  return { room, link, frames };
}

test("a negotiated host candidate ignores premature input and activation until the old stream drains", async t => {
  const { room, link, frames } = await hostLink(t, ["path-handoff"]);
  const held = NEUTRAL(); held.buttons[0] = 1;
  link.control.receive(encodeInput(NEUTRAL(), 3));
  assert.equal(room.links.size, 0); assert.deepEqual(frames, []);
  link.control.receive({ type: "path-probe" });
  link.control.receive({ type: "path-active" });
  assert.equal(room.links.size, 0);
  room.session.emit("binary", { path: "socket", bytes: encodeRelayed("p1", encodeInput(held, 1)) });
  room.session.emit("player-event", { playerId: "p1", event: "sdk-path-drain", payload: { link: "abcd12" } });
  link.control.receive(encodeInput(NEUTRAL(), 3));
  assert.equal(room.links.size, 0); assert.deepEqual(frames, [1]);
  assert.ok(link.control.sent.some(f => f.type === "path-drained"));
  link.control.receive({ type: "path-active" });
  link.control.receive(encodeInput(NEUTRAL(), 3));
  assert.equal(room.links.get("p1").link, link); assert.deepEqual(frames, [1, 0]);
});

test("an older phone's first input still activates a new host", async t => {
  const { room, link, frames } = await hostLink(t);
  const held = NEUTRAL(); held.buttons[0] = 1;
  link.input.receive(encodeInput(held, 1));
  assert.equal(room.links.get("p1").link, link); assert.deepEqual(frames, [1]);
});

test("a host retry checks a relayed path once, survives a duplicate and leaves a live peer alone", async t => {
  const s = await session(); t.after(() => s.close());
  s.socket.receive({ type: "ice", iceServers: [] });
  assert.equal(s.probe, null);
  s.lastPathCheck = -Infinity;
  const retry = { type: "peer", retry: true, ice: [] };
  s.socket.receive(retry);
  const candidate = s.probe;
  assert.ok(candidate);
  s.socket.receive(retry);
  assert.equal(s.probe, candidate);
  const link = await readyProbe(s, "lan");
  link.control.receive({type:"path-drained"});
  assert.equal(s.peer, link);
  s.lastPathCheck = -Infinity;
  s.socket.receive(retry);
  assert.equal(s.peer, link);
  assert.equal(s.probe, null);
});
