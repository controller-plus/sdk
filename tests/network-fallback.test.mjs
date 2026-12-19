import test from "node:test";
import assert from "node:assert/strict";
import { NEUTRAL } from "../src/controls.mjs";
import { RelayRoom } from "../src/relay-host.mjs";
import { FEATURES } from "../src/protocol.mjs";
import { decodeInput, encodeInput, encodeRelayed, frameKind, KIND } from "../src/wire.mjs";
import { FakeRTC, session, openProbe, readyProbe, tick } from "./network-transport-fixture.mjs";

async function hostCandidate(t, id = "old123", open = true, existingRoom, playerId = "p1") {
  const room = existingRoom ?? new RelayRoom({ room: "NET123", endpoint: "ws://127.0.0.1:49690/ws",
    hostToken: "example", joinURL: "http://127.0.0.1:49690/join" }, class {}, {
    RTCPeerConnectionImpl: FakeRTC, localControllers: false,
  });
  if (!existingRoom) {
    t.after(() => room.close());
    room.session.features = new Set(FEATURES);
    room.session.emit("state", { room: { players: [{ id: "p1", name: "Phone", connected: true, features: FEATURES }] } });
  }
  room.session.emit("signal", { playerId, link: id, data: {
    description: { type: "offer", sdp: "example-offer" }, extensions: ["path-handoff"],
  } });
  await tick();
  const entry = room.pendingLinks.get(playerId), link = entry.link;
  if (open) { link.pc.open(); await tick(); }
  return { room, entry, link };
}

function promote(room, link, id, playerId = "p1") {
  link.control.receive({ type: "path-probe" });
  room.session.emit("player-event", { playerId, event: "sdk-path-drain", payload: { link: id } });
  link.control.receive({ type: "path-active" });
  assert.equal(room.links.get(playerId).link, link);
}

// Deliver the authenticated phone socket's output in order, using the relay's public envelopes.
// The two RTC ends are deliberately independent: only the phone observes the failure.
function deliver(room, frames) {
  for (const f of frames) {
    if (f instanceof Uint8Array) room.session.emit("binary", { path: "socket", bytes: encodeRelayed("p1", f) });
    else if (f.type === "signal") room.session.emit("signal", { ...f, playerId: "p1" });
    else if (f.type === "input") room.session.emit("device-input", {
      playerId: "p1", input: { axes: f.axes, buttons: f.buttons },
      ...(f.at === undefined ? {} : { seq: f.seq, at: f.at }),
    });
    else if (f.type === "event") room.session.emit("player-event", { ...f, playerId: "p1" });
  }
}

const failures = ["failed", "interrupted", "send"];
for (const wire of [false, true]) for (const failure of failures) for (const draining of failure === "send" ? [false] : [true, false]) {
  test(`${wire ? "binary" : "JSON"} ${failure} fallback reaches a game whose old peer stays open${draining ? " during a drain" : " without a drain"}`, async t => {
    const s = await session({ wire }); t.after(() => s.close());
    const old = await readyProbe(s, "turn"); old.control.receive({ type: "path-drained" });
    const { room, link } = await hostCandidate(t, old.id);
    promote(room, link, old.id);
    for (const f of old.control.sent) if (f instanceof Uint8Array) link.control.receive(f);
    if (draining) {
      s.lastPathCheck = -Infinity; assert.equal(s.checkPath(), true); await readyProbe(s, "lan");
      const input = NEUTRAL(); input.buttons[0] = 1; s.input(input);
      input.buttons[0] = 0; s.input(input);
    }
    const buttons = []; room.on("input", f => buttons.push(f.input.buttons[0]));
    s.socket.sent.length = 0;
    if (failure === "failed") old.pc.fail();
    else if (failure === "interrupted") {
      old.pc.iceConnectionState = old.pc.connectionState = "disconnected";
      old.pc.oniceconnectionstatechange();
    } else old.control.send = () => { throw new Error("Channel send failed before the RTC state changed"); };
    if (!draining) {
      const input = NEUTRAL(); input.buttons[0] = 1; s.input(input);
      input.buttons[0] = 0; s.input(input);
    }
    assert.equal(link.open, true, "the game's RTC end has not noticed the phone's failure");
    const sent = [...s.socket.sent];
    const retirement = sent.findIndex(f => f.type === "signal" && f.link === old.id && f.data.bye);
    const firstInput = sent.findIndex(f => f.type === "input" || f instanceof Uint8Array && frameKind(f) === KIND.INPUT);
    const checkpoint = sent.findIndex(f => f.type === "event" && f.event === "sdk-path-return" && f.payload.link === old.id);
    const replayInput = sent.findIndex((f, i) => i > checkpoint && inputFrame(f));
    deliver(room, sent);
    const edges = buttons.filter((v, i) => i === 0 || buttons[i - 1] !== v);
    console.log(JSON.stringify({ wire, failure, draining, retirement, firstInput, edges, gameOldPeerClosed: link.closed }));
    assert.deepEqual(edges[0] === 0 ? edges.slice(1) : edges, [1, 0]);
    assert.ok(firstInput >= 0 && firstInput < retirement && retirement < checkpoint && checkpoint < replayInput);
    assert.deepEqual(sent[firstInput], sent[replayInput], "prime the watchdog, then replay the identical state after retirement");
    assert.equal(sent.slice(0, checkpoint).filter(inputFrame).length, 1, "only the first queued state may prime the relay");
    assert.equal(link.closed, true);
    assert.equal(s.metrics.route, "relay");
  });
}

test("relay synthetic neutral cannot release healthy peer input", async t => {
  const { room, link } = await hostCandidate(t); promote(room, link, "old123");
  const buttons = []; room.on("input", f => buttons.push(f.input.buttons[0]));
  const input = NEUTRAL(); input.buttons[0] = 1;
  link.control.receive(encodeInput(input, 1));
  room.session.emit("device-input", { playerId: "p1", input: NEUTRAL() });
  assert.deepEqual(buttons, [1]); assert.equal(link.open, true);
});

test("an open host candidate has a bounded activation deadline even when cancellation is lost", async t => {
  const { room, link } = await hostCandidate(t, "old123", false);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  link.pc.open();
  t.mock.timers.tick(3500);
  link.pc.iceConnectionState = "disconnected"; link.pc.oniceconnectionstatechange();
  link.pc.open(); // Reopening must not extend the activation deadline.
  t.mock.timers.tick(3499);
  assert.equal(room.pendingLinks.get("p1")?.link, link);
  t.mock.timers.tick(1);
  assert.equal(room.pendingLinks.size, 0); assert.equal(link.closed, true);
});

test("a promoted host link outlives its candidate deadline", async t => {
  const { room, link } = await hostCandidate(t, "old123", false);
  t.mock.timers.enable({ apis: ["setTimeout"] }); link.pc.open();
  promote(room, link, "old123");
  t.mock.timers.tick(14000);
  assert.equal(room.links.get("p1")?.link, link); assert.equal(link.open, true);
});

test("a replacement host candidate gets its own activation deadline", async t => {
  const { room, link } = await hostCandidate(t, "old123", false);
  t.mock.timers.enable({ apis: ["setTimeout"] }); link.pc.open();
  t.mock.timers.tick(3500);
  room.session.emit("signal", { playerId: "p1", link: "next123", data: {
    description: { type: "offer", sdp: "example-offer" }, extensions: ["path-handoff"],
  } });
  const next = room.pendingLinks.get("p1").link; next.pc.open();
  assert.equal(link.closed, true);
  t.mock.timers.tick(3500);
  assert.equal(room.pendingLinks.get("p1")?.link, next); assert.equal(next.open, true);
  t.mock.timers.tick(3500);
  assert.equal(room.pendingLinks.size, 0); assert.equal(next.closed, true);
});

for (const channel of ["input", "control"]) test(`closing the required ${channel} channel retires a host candidate without bye`, async t => {
  const { room, link } = await hostCandidate(t);
  link[channel].close(); link[channel].onclose?.();
  assert.equal(room.pendingLinks.size, 0); assert.equal(link.closed, true);
});

const inputFrame = f => f.type === "input" || f instanceof Uint8Array && frameKind(f) === KIND.INPUT;
const button = f => f instanceof Uint8Array ? decodeInput(f, { timing: true }).input.buttons[0] : f.buttons[0];
const edges = buttons => buttons.filter((v, i) => i === 0 || buttons[i - 1] !== v);

async function peerPromotion(t, { wire = false, features = FEATURES } = {}) {
  const s = await session({ wire, features }); t.after(() => s.close());
  const old = await readyProbe(s, "turn"); old.control.receive({ type: "path-drained" });
  const { room, link: oldGame } = await hostCandidate(t, old.id); promote(room, oldGame, old.id);
  room.session.features = new Set(features); room.players.get("p1").features = new Set(features);
  for (const f of old.control.sent) if (f instanceof Uint8Array) oldGame.control.receive(f);
  old.control.sent.length = 0;
  s.lastPathCheck = -Infinity; assert.equal(s.checkPath(), true);
  const candidate = await openProbe(s, "lan");
  const { entry, link: nextGame } = await hostCandidate(t, candidate.id, true, room);
  nextGame.control.receive({ type: "path-probe" });
  candidate.control.receive({ type: "path-ready" });
  for (const f of old.control.sent) oldGame.control.receive(f);
  assert.equal(entry.drained, true); assert.equal(room.links.get("p1").link, oldGame);
  return { s, old, room, oldGame, candidate, entry, nextGame };
}

for (const wire of [false, true]) for (const features of [FEATURES, []]) for (const bye of ["accepted", "refused", "dropped"]) for (const phase of ["before replay", "after replay"]) {
  test(`${wire ? "binary" : "JSON"} late candidate activation ${phase} cannot undo socket fallback with bye ${bye} (${features.length ? "timed" : "untimed"})`, async t => {
    const { s, old, room, oldGame, candidate, entry, nextGame } = await peerPromotion(t, { wire, features });
    assert.ok(entry.activationTimer);
    const state = NEUTRAL();
    for (const pressed of [1, 0]) { state.buttons[0] = pressed; s.input(state); }
    const send = candidate.control.send.bind(candidate.control);
    candidate.control.send = data => {
      if (typeof data !== "string") throw new Error("Replay fails after path-active is queued");
      send(data);
    };
    const buttons = [], errors = [], events = [];
    room.on("input", f => buttons.push(f.input.buttons[0])); room.on("event", f => events.push(f));
    s.on("error", f => errors.push(f.code));
    s.socket.sent.length = 0; candidate.control.receive({ type: "path-drained" });
    const activation = candidate.control.sent.find(f => f.type === "path-active");
    assert.ok(activation); assert.equal(nextGame.open, true);
    // Socket fallback and RTC delivery are independent. Neither RTC end's close
    // nor a successfully forwarded bye may be assumed before this activation.
    for (const f of s.socket.sent) {
      if (f.type === "signal" && bye !== "accepted") {
        if (bye === "refused") s.socket.receive({ type: "error", code: "rate_limited", message: "Too many peer messages." });
        continue;
      }
      deliver(room, [f]);
      if (phase === "before replay" && f.event === "sdk-path-return" && f.payload.link === old.id)
        nextGame.control.receive(activation);
    }
    if (phase === "after replay") nextGame.control.receive(activation);
    assert.deepEqual(edges(buttons), [1, 0], "late activation must not filter the initial replay");
    buttons.length = 0; s.socket.sent.length = 0;
    for (const pressed of [1, 0]) { state.buttons[0] = pressed; s.input(state); }
    deliver(room, s.socket.sent);
    assert.deepEqual(edges(buttons), [1, 0], "later socket taps must remain usable");
    const received = [...buttons], stale = NEUTRAL(); stale.buttons[0] = 1;
    for (const link of [oldGame, nextGame]) {
      link.control.receive({ type: "path-active" });
      link.control.receive(encodeInput(stale, 64)); link.input.receive(encodeInput(stale, 65));
    }
    assert.deepEqual(buttons, received, "retired RTC input must not change state or sequence history");
    assert.equal(oldGame.closed, true); assert.equal(nextGame.closed, true);
    assert.equal(room.links.size, 0); assert.equal(room.pendingLinks.size, 0); assert.equal(entry.activationTimer, null);
    assert.equal(s.inputPath, "socket"); assert.equal(s.metrics.route, "relay");
    assert.deepEqual(errors, bye === "refused" ? ["rate_limited", "rate_limited"] : []);
    assert.deepEqual(events, [], "return checkpoints stay internal to the SDK");
  });
}

for (const wire of [false, true]) for (const features of [FEATURES, []]) for (const activationFirst of [false, true]) for (const failAt of activationFirst ? [0, 1] : [0]) {
  test(`${wire ? "binary" : "JSON"} peer promotion replay ${failAt + 1} fails with activation ${activationFirst ? "before" : "after"} socket return (${features.length ? "timed" : "untimed"})`, async t => {
    const { s, old, room, oldGame, candidate, nextGame } = await peerPromotion(t, { wire, features });
    const state = NEUTRAL();
    for (const pressed of [1, 0, 1, 0]) { state.buttons[0] = pressed; s.input(state); }
    assert.equal(s.handoff.queue.length, 4);
    const send = candidate.control.send.bind(candidate.control); let sends = 0;
    candidate.control.send = data => {
      if (typeof data !== "string" && sends++ === failAt) throw new Error("Promotion replay send failed");
      send(data);
    };
    const buttons = [], upgrades = []; room.on("input", f => buttons.push(f.input.buttons[0]));
    s.on("path-check", f => { if (f.phase === "upgraded") upgrades.push(f); });
    s.socket.sent.length = 0;
    candidate.control.receive({ type: "path-drained" });
    assert.ok(candidate.control.sent.some(f => f.type === "path-active"));
    // Separate RTC and socket delivery: fallback can beat path-active and the old RTC close.
    if (activationFirst) for (const f of candidate.control.sent) nextGame.control.receive(f);
    else assert.equal(oldGame.open, true);
    const sent = [...s.socket.sent];
    deliver(room, sent);
    nextGame.control.receive({ type: "path-active" }); // A cancelled candidate cannot reactivate.
    assert.deepEqual(edges(buttons), [1, 0, 1, 0]);
    assert.equal(oldGame.closed, true); assert.equal(nextGame.closed, true);
    assert.equal(room.links.size, 0); assert.equal(room.pendingLinks.size, 0);
    assert.equal(s.inputPath, "socket"); assert.equal(s.peer, null); assert.equal(s.metrics.route, "relay");
    assert.equal(s.handoff, null); assert.equal(candidate.closed, true); assert.deepEqual(upgrades, []);
    const checkpoints = sent.flatMap((f, i) => f.event === "sdk-path-return" ? [{ id: f.payload.link, i }] : []);
    assert.deepEqual(checkpoints.map(f => f.id), [candidate.id, old.id]);
    const firstInput = sent.findIndex(inputFrame), lastCheckpoint = checkpoints.at(-1).i;
    const replayInput = sent.findIndex((f, i) => i > lastCheckpoint && inputFrame(f));
    assert.ok(firstInput >= 0 && firstInput < checkpoints[0].i && lastCheckpoint < replayInput);
    assert.equal(sent.slice(0, lastCheckpoint).filter(inputFrame).length, 1);
    assert.deepEqual(sent[firstInput], sent[replayInput], "prime once, retire both possible owners, then repeat the same state");
    // Repeat the exact socket order with both byes refused; checkpoints must suffice.
    const retry = await hostCandidate(t, old.id); promote(retry.room, retry.link, old.id);
    retry.room.session.features = new Set(features); retry.room.players.get("p1").features = new Set(features);
    const next = await hostCandidate(t, candidate.id, true, retry.room);
    next.link.control.receive({ type: "path-probe" });
    retry.link.control.receive({ type: "path-drain", link: candidate.id });
    const retryButtons = []; retry.room.on("input", f => retryButtons.push(f.input.buttons[0]));
    if (activationFirst) for (const f of candidate.control.sent) next.link.control.receive(f);
    deliver(retry.room, sent.filter(f => f.type !== "signal"));
    assert.deepEqual(edges(retryButtons), [1, 0, 1, 0]);
    assert.equal(retry.link.closed, true); assert.equal(retry.room.links.size, 0);
    assert.equal(next.link.closed, true); assert.equal(retry.room.pendingLinks.size, 0);
    assert.equal(next.entry.activationTimer, null);
  });
}

for (const failure of ["refresh", "later input"]) test(`JSON unconfirmed peer promotion retains the previous identity through ${failure} failure`, async t => {
  const { s, old, room, oldGame, candidate, nextGame } = await peerPromotion(t);
  const send = candidate.control.send.bind(candidate.control);
  const fail = () => { candidate.control.send = data => {
    if (typeof data !== "string") throw new Error("Unconfirmed peer send failed");
    send(data);
  }; };
  const buttons = []; room.on("input", f => buttons.push(f.input.buttons[0]));
  s.socket.sent.length = 0;
  if (failure === "refresh") fail();
  candidate.control.receive({ type: "path-drained" });
  if (failure === "later input") { assert.equal(s.peer, candidate); fail(); }
  assert.equal(old.closed, true); assert.equal(oldGame.open, true);
  const state = NEUTRAL();
  for (const pressed of [1, 0]) { state.buttons[0] = pressed; s.input(state); }
  deliver(room, s.socket.sent);
  nextGame.control.receive({ type: "path-active" });
  assert.deepEqual(edges(buttons).filter((v, i) => i !== 0 || v !== 0), [1, 0]);
  assert.equal(oldGame.closed, true); assert.equal(nextGame.closed, true);
  assert.equal(s.peer, null); assert.equal(s.inputPath, "socket"); assert.equal(room.links.size, 0);
});

test("a later completed peer drain needs only the two latest retirement identities", async t => {
  const { s, old, room, candidate: middle, nextGame: middleGame } = await peerPromotion(t);
  middle.control.receive({ type: "path-drained" });
  for (const f of middle.control.sent) middleGame.control.receive(f);
  assert.equal(room.links.get("p1").link, middleGame);
  // A selected route can change during play; make another local upgrade worthwhile.
  middle.pc.route = "turn"; await middle.refreshRoute(); middle.control.sent.length = 0;
  s.lastPathCheck = -Infinity; assert.equal(s.checkPath(), true);
  const candidate = await openProbe(s, "lan");
  const { entry, link: nextGame } = await hostCandidate(t, candidate.id, true, room);
  nextGame.control.receive({ type: "path-probe" }); candidate.control.receive({ type: "path-ready" });
  for (const f of middle.control.sent) middleGame.control.receive(f);
  assert.equal(entry.drained, true);
  const state = NEUTRAL();
  for (const pressed of [1, 0]) { state.buttons[0] = pressed; s.input(state); }
  const send = candidate.control.send.bind(candidate.control);
  candidate.control.send = data => { if (typeof data !== "string") throw new Error("Replay failed"); send(data); };
  const buttons = []; room.on("input", f => buttons.push(f.input.buttons[0]));
  s.socket.sent.length = 0; candidate.control.receive({ type: "path-drained" });
  deliver(room, s.socket.sent);
  assert.deepEqual(edges(buttons), [1, 0]);
  const retired = s.socket.sent.filter(f => f.event === "sdk-path-return").map(f => f.payload.link);
  assert.deepEqual(retired, [candidate.id, middle.id]); assert.equal(retired.includes(old.id), false);
  assert.equal(middleGame.closed, true); assert.equal(room.links.size, 0);
});

for (const wire of [false, true]) for (const phase of ["promotion", "cancellation"]) for (const failAt of [0, 1]) {
  test(`${wire ? "binary" : "JSON"} ${phase} preserves every queued edge when replay send ${failAt + 1} fails`, async t => {
    const s = await session({ wire }); t.after(() => s.close());
    let old;
    if (phase === "cancellation") {
      old = await readyProbe(s, "turn"); old.control.receive({ type: "path-drained" });
      s.lastPathCheck = -Infinity; assert.equal(s.checkPath(), true);
    }
    const candidate = await readyProbe(s, "lan"), target = old ?? candidate;
    const { room, link } = await hostCandidate(t, target.id); promote(room, link, target.id);
    for (const f of target.control.sent) if (f instanceof Uint8Array) link.control.receive(f);
    target.control.sent.length = 0;
    const buttons = [], upgrades = []; room.on("input", f => buttons.push(f.input.buttons[0]));
    s.on("path-check", f => { if (f.phase === "upgraded") upgrades.push(f); });
    const state = NEUTRAL();
    for (const pressed of [1, 0, 1, 0]) { state.buttons[0] = pressed; s.input(state); }
    assert.equal(s.handoff.queue.length, 4);
    const send = target.control.send.bind(target.control); let sends = 0;
    target.control.send = data => {
      if (typeof data !== "string" && sends++ === failAt) throw new Error("Replay channel send failed");
      send(data);
    };
    s.socket.sent.length = 0;
    if (phase === "promotion") candidate.control.receive({ type: "path-drained" });
    else candidate.pc.fail();
    for (const f of target.control.sent) if (f instanceof Uint8Array) link.control.receive(f);
    deliver(room, s.socket.sent);
    assert.deepEqual(edges(buttons), [1, 0, 1, 0]);
    assert.equal(s.inputPath, "socket"); assert.equal(s.peer, null); assert.equal(s.metrics.route, "relay");
    assert.equal(s.handoff, null); assert.equal(candidate.closed, true); assert.deepEqual(upgrades, []);
    // A later real press still uses the socket, including its liveness refreshes.
    state.buttons[0] = 1; s.socket.sent.length = 0; s.input(state);
    deliver(room, s.socket.sent); assert.equal(buttons.at(-1), 1);
  });
}

for (const wire of [false, true]) for (const features of [FEATURES, []]) {
  test(`${wire ? "binary" : "JSON"} return keeps a button held across an interleaved relay watchdog (${features.length ? "timed" : "legacy relay"})`, async t => {
    t.mock.timers.enable({ apis: ["setInterval"] });
    const s = await session({ wire, features }); t.after(() => s.close());
    const held = NEUTRAL(); held.buttons[0] = 1; s.input(held);
    const old = await readyProbe(s, "lan"); old.control.receive({ type: "path-drained" });
    const { room, link } = await hostCandidate(t, old.id); promote(room, link, old.id);
    for (const f of old.control.sent) if (f instanceof Uint8Array) link.control.receive(f);
    const track = room.tracks.get("p1"); let now = 999, lastInput = 0, relayHeld = true;
    track.now = () => now; track.at = now;
    const buttons = []; room.on("input", f => buttons.push(f.input.buttons[0]));
    s.socket.sent.length = 0; old.pc.fail();
    let retired = false;
    for (const f of s.socket.sent) {
      if (inputFrame(f)) { lastInput = now; relayHeld = !!button(f); }
      deliver(room, [f]);
      if (f.type === "signal" && f.link === old.id && f.data.bye) {
        retired = true; now = 1001;
        // The relay's old pressed socket snapshot used to expire between bye and refresh.
        if (relayHeld && now - lastInput > 1000) {
          relayHeld = false; room.session.emit("device-input", { playerId: "p1", input: NEUTRAL() });
        }
      }
    }
    assert.equal(retired, true); assert.equal(link.closed, true);
    assert.equal(buttons.includes(0), false); assert.equal(track.input.buttons[0], 1);
    // Priming the relay must not extend the game's own safety deadline without real input.
    now += 1201; t.mock.timers.tick(250);
    assert.equal(track.input.buttons[0], 0); assert.equal(buttons.at(-1), 0);
  });

  test(`${wire ? "binary" : "JSON"} queued fallback survives refused retirement (${features.length ? "timed" : "legacy relay"})`, async t => {
    const s = await session({ wire, features }); t.after(() => s.close());
    const old = await readyProbe(s, "turn"); old.control.receive({ type: "path-drained" });
    const { room, link } = await hostCandidate(t, old.id); promote(room, link, old.id);
    s.lastPathCheck = -Infinity; assert.equal(s.checkPath(), true); await readyProbe(s, "lan");
    const state = NEUTRAL();
    for (const pressed of [1, 0, 1, 0]) { state.buttons[0] = pressed; s.input(state); }
    const buttons = [], errors = [], events = [];
    room.on("input", f => buttons.push(f.input.buttons[0])); room.on("event", f => events.push(f));
    s.on("error", f => errors.push(f.code));
    s.socket.sent.length = 0; old.pc.fail();
    for (const f of s.socket.sent) {
      if (f.type === "signal") s.socket.receive({ type: "error", code: "rate_limited", message: "Too many peer messages." });
      else deliver(room, [f]);
    }
    assert.ok(errors.includes("rate_limited")); assert.equal(s.ready, true); assert.equal(s.socket.readyState, 1);
    assert.deepEqual(edges(buttons), [1, 0, 1, 0]); assert.equal(link.closed, true);
    assert.deepEqual(events, [], "the return checkpoint stays internal to the SDK");
  });
}

test("a return checkpoint retires only its seat's matching active link and preserves a replacement candidate", async t => {
  const { room, link } = await hostCandidate(t); promote(room, link, "old123");
  room.session.emit("signal", { playerId: "p1", link: "next123", data: {
    description: { type: "offer", sdp: "example-offer" }, extensions: ["path-handoff"],
  } });
  await tick(); const next = room.pendingLinks.get("p1"); next.link.pc.open(); await tick();
  const checkpoint = (playerId, id) => room.session.emit("player-event", { playerId, event: "sdk-path-return", payload: { link: id } });
  for (const [seat, id] of [["p2", "old123"], ["p2", "next123"], ["p1", "other123"], ["p1", null]]) checkpoint(seat, id);
  assert.equal(link.open, true); assert.equal(next.link.open, true);
  checkpoint("p1", "old123");
  assert.equal(link.closed, true); assert.equal(room.links.size, 0); assert.equal(room.pendingLinks.get("p1"), next);
  promote(room, next.link, "next123"); checkpoint("p1", "old123");
  assert.equal(room.links.get("p1"), next); assert.equal(next.link.open, true);
});

test("a return checkpoint retires its matching pending candidate and preserves active links, other seats and a fresh candidate", async t => {
  const { room, link: active } = await hostCandidate(t); promote(room, active, "old123");
  room.session.emit("state", { room: { players: ["p1", "p2"].map(id => ({ id, name: "Phone", connected: true, features: FEATURES })) } });
  const cancelled = await hostCandidate(t, "next123", true, room);
  const other = await hostCandidate(t, "next123", true, room, "p2"); promote(room, other.link, "next123", "p2");
  const otherPending = await hostCandidate(t, "fresh123", true, room, "p2");
  const inputs = [], routes = []; room.on("input", f => inputs.push(f)); room.on("route", f => routes.push(f));
  const checkpoint = () => room.session.emit("player-event", { playerId: "p1", event: "sdk-path-return", payload: { link: "next123" } });
  checkpoint(); checkpoint();
  assert.equal(cancelled.link.closed, true); assert.equal(cancelled.entry.activationTimer, null);
  assert.equal(room.pendingLinks.has("p1"), false); assert.equal(room.links.get("p1")?.link, active);
  const fresh = await hostCandidate(t, "fresh123", true, room);
  checkpoint(); cancelled.link.control.receive({ type: "path-active" });
  cancelled.link.input.receive(encodeInput(NEUTRAL(), 64));
  room.session.emit("signal", { playerId: "p1", link: "next123", data: { bye: true } });
  assert.equal(active.open, true); assert.equal(room.pendingLinks.get("p1"), fresh.entry);
  assert.equal(room.links.get("p2"), other.entry); assert.equal(other.link.open, true);
  assert.equal(room.pendingLinks.get("p2"), otherPending.entry); assert.equal(otherPending.link.open, true);
  assert.deepEqual(inputs, []); assert.deepEqual(routes, []);
  promote(room, fresh.link, "fresh123");
  assert.equal(active.closed, true); assert.equal(fresh.link.open, true);
});

for (const features of [FEATURES, []]) test(`JSON fallback of a failed held-state repeat uses the peer state (${features.length ? "timed" : "legacy relay"})`, async t => {
  const s = await session({ wire: false, features }); t.after(() => s.close());
  s.input(NEUTRAL(), true); // The last socket JSON frame predates the peer's held state.
  const old = await readyProbe(s, "lan"); old.control.receive({ type: "path-drained" });
  const { room, link } = await hostCandidate(t, old.id); promote(room, link, old.id);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const held = NEUTRAL(); held.buttons[0] = 1; s.input(held);
  for (const f of old.control.sent) if (f instanceof Uint8Array) link.control.receive(f);
  assert.equal(room.tracks.get("p1").input.buttons[0], 1);
  const buttons = []; room.on("input", f => buttons.push(f.input.buttons[0]));
  old.control.send = () => { throw new Error("Held refresh send failed"); };
  s.socket.sent.length = 0; t.mock.timers.tick(400);
  deliver(room, s.socket.sent);
  assert.equal(s.inputPath, "socket"); assert.equal(room.tracks.get("p1").input.buttons[0], 1);
  assert.equal(buttons.includes(0), false, "a pre-peer JSON cache must not release the held button");
});
