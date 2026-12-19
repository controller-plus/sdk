import test from "node:test";
import assert from "node:assert/strict";
import {
  encodeInput,
  decodeInput,
  encodePing,
  decodePing,
  encodePong,
  decodePong,
  encodeRelayed,
  decodeRelayed,
  isBinaryFrame,
  seqNewer,
  InputPacer,
  InputTrack,
  KIND,
  RELEASE_COPIES_MS,
} from "../src/wire.mjs";
import { PACING } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";
import { classifyRoute, selectedPair, validSignal } from "../src/peer.mjs";

const state = (fn) => {
  const s = NEUTRAL();
  fn?.(s);
  return s;
};

test("input frames are minimal and round-trip", () => {
  assert.equal(encodeInput(NEUTRAL(), 1).length, 6);
  const pressed = state((s) => (s.buttons[0] = 1, s.buttons[13] = 1));
  assert.equal(encodeInput(pressed, 2).length, 6);
  assert.deepEqual(decodeInput(encodeInput(pressed, 2)).input.buttons, pressed.buttons);
  const stick = state((s) => (s.axes = [1, -1, 0.5, 0]));
  const bytes = encodeInput(stick, 3);
  assert.equal(bytes.length, 10);
  const back = decodeInput(bytes).input.axes;
  stick.axes.forEach((v, i) => assert.ok(Math.abs(back[i] - v) <= 1 / 127));
  const trigger = state((s) => (s.buttons[6] = 0.3, s.buttons[7] = 1));
  assert.equal(encodeInput(trigger, 4).length, 8);
  const t = decodeInput(encodeInput(trigger, 4)).input.buttons;
  assert.ok(Math.abs(t[6] - 0.3) < 0.005);
  assert.equal(t[7], 1);
  const full = state((s) => (s.buttons[7] = 1));
  assert.equal(encodeInput(full, 5).length, 6, "a fully pressed trigger is just a button bit");
});

test("motion, ping, pong and relayed frames", () => {
  const m = state((s) => (s.motion = { gyro: [1, -2, 3], accel: [0, 9.81, 0], orientation: [0, 0, 0.7071, 0.7071] }));
  const d = decodeInput(encodeInput(m, 6)).input.motion;
  assert.ok(Math.abs(d.accel[1] - 9.81) < 0.01 && Math.abs(d.orientation[3] - 0.7071) < 0.001);
  assert.deepEqual(decodePing(encodePing(65535, 31.6)), { id: 65535, roundTripMs: 32 });
  assert.deepEqual(decodePing(encodePing(2)), { id: 2, roundTripMs: null });
  assert.deepEqual(decodePong(encodePong(9)), { id: 9 });
  const r = decodeRelayed(encodeRelayed("p3", encodeInput(NEUTRAL(), 7)));
  assert.equal(r.playerId, "p3");
  assert.equal(decodeInput(r.frame).seq, 7);
  assert.equal(isBinaryFrame(encodePing(1)), true);
  assert.equal(isBinaryFrame(new TextEncoder().encode('{"v":1}')), false);
  assert.equal(isBinaryFrame('{"v":1}'), false);
});

test("malformed binary input is rejected", () => {
  assert.throws(() => decodeInput(new Uint8Array([KIND.INPUT, 0, 0, 1, 0, 0])), /length/);
  assert.throws(() => decodeInput(new Uint8Array([KIND.INPUT, 0, 0, 128, 0, 0])), /flags/);
  assert.throws(() => decodeInput(new Uint8Array([KIND.PING, 0, 0])));
  assert.throws(() => decodeRelayed(new Uint8Array([KIND.RELAYED, 9, 1])));
});

test("sequence numbers wrap", () => {
  assert.equal(seqNewer(0, 65535), true);
  assert.equal(seqNewer(65535, 0), false);
  assert.equal(seqNewer(10, 10), false);
});

function clock() {
  let now = 0;
  const timers = [];
  return {
    now: () => now,
    setTimer: (fn, ms) => {
      const t = { at: now + ms, fn };
      timers.push(t);
      return t;
    },
    clearTimer: (t) => {
      const i = timers.indexOf(t);
      if (i >= 0) timers.splice(i, 1);
    },
    advance(ms) {
      const end = now + ms;
      for (;;) {
        timers.sort((a, b) => a.at - b.at);
        const next = timers[0];
        if (!next || next.at > end) break;
        timers.shift();
        now = next.at;
        next.fn();
      }
      now = end;
    },
  };
}

test("the pacer sends changes, coalesces analog, repeats on lossy routes and stays silent when idle", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: (b, o) => sent.push({ seq: decodeInput(b).seq, repeat: o.repeat, at: c.now() }), ...c });
  pacer.configure({ minIntervalMs: 16, repeatsMs: [40, 120], refreshMs: 400 });
  pacer.update(NEUTRAL());
  assert.equal(sent.length, 1, "first state goes out");
  c.advance(5000);
  assert.equal(sent.length, 3, "a neutral state is repeated twice on a lossy route, then silence");
  sent.length = 0;
  for (let i = 1; i <= 10; i++) {
    pacer.update(state((s) => (s.axes[0] = i / 10)));
    c.advance(4);
  }
  assert.ok(sent.filter((x) => !x.repeat).length <= 3, "analog movement is coalesced to one frame per 16 ms");
  c.advance(30);
  const last = sent.at(-1);
  assert.ok(Math.abs(decodeInput(encodeInput(pacer.state, 0)).input.axes[0] - 1) < 0.01);
  sent.length = 0;
  c.advance(1000);
  assert.ok(sent.length >= 3 && sent.every((x) => x.repeat && x.seq === last.seq), "a held stick is refreshed with the same sequence");
  sent.length = 0;
  pacer.update(state((s) => (s.axes[0] = 1, s.buttons[0] = 1)));
  assert.equal(sent.length, 1, "a button change goes out at once");
  assert.ok(seqNewer(sent[0].seq, last.seq));
  pacer.stop();
});

test("the pacer sends nothing for an unchanged state", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: (b) => sent.push(b), ...c });
  pacer.configure({ minIntervalMs: 16, repeatsMs: [], refreshMs: 400 });
  pacer.update(NEUTRAL());
  pacer.update(NEUTRAL());
  c.advance(10000);
  assert.equal(sent.length, 1);
});

test("an input track keeps the newest state and releases a frozen phone", () => {
  let now = 0;
  const track = new InputTrack({ staleMs: 1200, now: () => now });
  const held = state((s) => (s.buttons[0] = 1));
  assert.equal(track.apply(5, held), true);
  assert.equal(track.apply(4, NEUTRAL()), false, "older frames are ignored");
  now = 1000;
  assert.equal(track.apply(5, held), false, "a duplicate refreshes liveness only");
  now = 2100;
  assert.equal(track.stale(), false);
  now = 2300;
  assert.equal(track.stale(), true);
  track.restart();
  assert.equal(track.apply(1, NEUTRAL()), true, "a restarted phone counts from one again");
});

test("routes are classified from the selected candidate pair", () => {
  assert.equal(classifyRoute({ candidateType: "host", address: "192.168.1.4" }, { candidateType: "host", address: "x.local" }), "lan");
  assert.equal(classifyRoute({ candidateType: "host", address: "10.0.0.5" }, { candidateType: "prflx", address: "10.0.0.2" }), "lan");
  assert.equal(classifyRoute({ candidateType: "srflx", address: "81.2.3.4" }, { candidateType: "srflx", address: "92.1.2.3" }), "p2p");
  assert.equal(classifyRoute({ candidateType: "relay" }, { candidateType: "srflx" }), "turn");
  const report = new Map([
    ["t", { type: "transport", selectedCandidatePairId: "cp" }],
    ["cp", { type: "candidate-pair", localCandidateId: "l", remoteCandidateId: "r", currentRoundTripTime: 0.012, bytesSent: 10, bytesReceived: 20 }],
    ["l", { type: "local-candidate", candidateType: "host", address: "192.168.0.2", protocol: "udp" }],
    ["r", { type: "remote-candidate", candidateType: "host", address: "192.168.0.3", protocol: "udp" }],
  ]);
  assert.deepEqual(selectedPair(report).route, "lan");
  assert.equal(selectedPair(report).roundTripMs, 12);
});

test("signaling data is validated", () => {
  assert.equal(validSignal({ description: { type: "offer", sdp: "v=0" } }), true);
  assert.equal(validSignal({ description: { type: "pranswer", sdp: "v=0" } }), false);
  assert.equal(validSignal({ candidate: { candidate: "candidate:1 1 udp 1 1.2.3.4 5 typ host" } }), true);
  assert.equal(validSignal({ candidate: { candidate: "x".repeat(600) } }), false);
  assert.equal(validSignal({ bye: true }), true);
  assert.equal(validSignal({ description: { type: "offer", sdp: "x".repeat(7000) } }), false);
  assert.equal(validSignal(null), false);
});

test("a real move does not wait behind a pending jitter hold-back", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: (b) => sent.push(c.now()), ...c });
  pacer.configure({ minIntervalMs: 16, repeatsMs: [], refreshMs: 400, settleMs: 100 });
  pacer.update(state((s) => (s.axes[0] = 0.5)));
  c.advance(5);
  pacer.update(state((s) => (s.axes[0] = 0.5 + 1 / 127)));
  c.advance(5);
  pacer.update(state((s) => (s.axes[0] = 0.6)));
  c.advance(10);
  assert.equal(sent.length, 2, "the steering move goes out at the normal rate, not after the hold-back");
  pacer.stop();
});

test("the pacer holds back jitter-sized analog changes", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: (b) => sent.push(c.now()), ...c });
  pacer.configure({ minIntervalMs: 16, repeatsMs: [], refreshMs: 400, settleMs: 100 });
  pacer.update(state((s) => (s.axes[0] = 0.5)));
  c.advance(30);
  pacer.update(state((s) => (s.axes[0] = 0.5 + 1 / 127)));
  c.advance(30);
  assert.equal(sent.length, 1, "a one-step wobble waits");
  c.advance(80);
  assert.equal(sent.length, 2, "and goes out once it has settled");
  pacer.update(state((s) => (s.axes[0] = 0.6)));
  c.advance(20);
  assert.equal(sent.length, 3, "a real movement goes out at the normal rate");
  pacer.stop();
});


test("letting go goes out with extra copies on every route, so a lost packet never sticks", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: (b, o) => sent.push({ seq: decodeInput(b).seq, input: decodeInput(b).input, repeat: o.repeat, at: c.now() }), ...c });
  pacer.configure({ minIntervalMs: 16, repeatsMs: [], refreshMs: 400, settleMs: 50 });
  pacer.update(state((s) => (s.axes[1] = -1)));
  c.advance(100);
  sent.length = 0;
  pacer.update(NEUTRAL());
  c.advance(1000);
  const release = sent[0];
  assert.equal(release.repeat, false);
  assert.deepEqual(sent.slice(1).map((x) => [x.at - release.at, x.repeat, x.seq]), RELEASE_COPIES_MS.map((ms) => [ms, true, release.seq]),
    "the neutral frame is copied at 30, 100 and 250 ms with its own sequence number");
  assert.ok(sent.every((x) => x.input.axes.every((v) => v === 0)), "every copy is the released state");
  sent.length = 0;
  pacer.update(NEUTRAL());
  c.advance(1000);
  assert.equal(sent.length, 0, "an idle phone stays silent");
  pacer.stop();
});

test("a copy of the release is dropped when the player moves again first", () => {
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: (b, o) => sent.push({ input: decodeInput(b).input, repeat: o.repeat }), ...c });
  pacer.configure({ minIntervalMs: 16, repeatsMs: [], refreshMs: 400 });
  pacer.update(state((s) => (s.buttons[0] = 1)));
  pacer.update(NEUTRAL());
  c.advance(50);
  pacer.update(state((s) => (s.buttons[1] = 1)));
  c.advance(1000);
  assert.ok(sent.filter((x) => x.repeat).every((x) => x.input.buttons[1] === 1 || x.input.buttons.every((v) => v === 0)));
  assert.equal(sent.filter((x) => x.repeat && x.input.buttons.every((v) => v === 0)).length, 1, "only the copy sent before the new press");
  pacer.stop();
});

test("direct links pace at 120 a second with a short settle; the server socket settles at 50 ms", () => {
  assert.equal(PACING.lan.minIntervalMs, 8);
  assert.equal(PACING.p2p.minIntervalMs, 8);
  assert.equal(PACING.lan.settleMs, 30);
  assert.equal(PACING.p2p.settleMs, 30);
  assert.equal(PACING.socket.settleMs, 50);
  assert.equal(PACING.turn.minIntervalMs, 40, "the paid relay keeps its cap");
  const c = clock(), sent = [];
  const pacer = new InputPacer({ send: () => sent.push(c.now()), ...c });
  pacer.configure(PACING.p2p);
  for (let i = 1; i <= 100; i++) {
    pacer.update(state((s) => (s.axes[0] = Math.sin(i / 10))));
    c.advance(1);
  }
  assert.ok(sent.length >= 11 && sent.length <= 14, `a fast sweep goes out every 8 ms (${sent.length} frames in 100 ms)`);
  pacer.stop();
});
