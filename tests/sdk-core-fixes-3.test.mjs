import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { EventEmitter } from "node:events";
import { ControllerHost } from "../adapters/node-host.mjs";
import { Session } from "../src/client.mjs";
import { NEUTRAL } from "../src/controls.mjs";

class Socket extends EventEmitter {
  readyState = 1;
  bufferedAmount = 0;
  sent = [];
  send(data) { this.sent.push(JSON.parse(data)); }
  receive(frame) { this.emit("message", Buffer.from(JSON.stringify({ v: 1, ...frame })), false); }
  close() { this.readyState = 3; this.emit("close"); }
  terminate() { this.close(); }
  ping() {}
}

function clock() {
  let at = 0, id = 0;
  const timers = new Map();
  return {
    now: () => at,
    setTimer(fn, ms) { timers.set(++id, { fn, at: at + ms }); return id; },
    clearTimer(id) { timers.delete(id); },
    tick(time) {
      for (;;) {
        const next = [...timers].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > time) break;
        timers.delete(next[0]); at = next[1].at; next[1].fn();
      }
      at = time;
    },
  };
}

function fixture(t, timed) {
  const c = clock(), features = timed ? ["input-time"] : [];
  const host = new ControllerHost({ server: http.createServer(), origin: "http://127.0.0.1:49200", now: c.now });
  const phone = new Socket();
  host.accept(phone);
  phone.receive({ type: "hello", role: "player", room: host.room, token: host.joinToken, features });
  const session = new Session({ endpoint: "ws://127.0.0.1:49200/ws", room: host.room, token: host.joinToken, peer: false, wire: false });
  session.ready = true;
  session.features = new Set(features);
  Object.assign(session.pacer, { now: c.now, setTimer: c.setTimer, clearTimer: c.clearTimer });
  const transport = session.socket = new Socket();
  transport.send = data => {
    const frame = JSON.parse(data);
    transport.sent.push(frame);
    phone.receive(frame);
  };
  t.after(async () => { session.close(); await host.close(); });
  return { session, transport, tick: c.tick, saved: () => host.players.get(phone.playerId).input };
}

const moving = (accel = 7) => ({ ...NEUTRAL(), motion: { accel: [accel, 0, 0], gyro: [0, 2, 0] } });
const pressed = button => { const input = NEUTRAL(); input.buttons[button] = 1; return input; };
const cleared = { accel: [0, 0, 0], gyro: [0, 0, 0] };

for (const timed of [false, true]) {
  test(`N2: superseding JSON inputs retain a rejected motion clear (input-time ${timed})`, t => {
    const f = fixture(t, timed);
    f.session.input(moving(), false, { at: 10 });
    assert.deepEqual(f.saved().motion, moving().motion);
    f.transport.bufferedAmount = 262144;
    f.session.input(NEUTRAL(), true, { at: 20 });
    f.session.input(pressed(1), false, { at: 30 });
    f.session.input(pressed(2), false, { at: 40 });
    assert.equal(f.transport.sent.length, 1, "the release and newer buttons were rejected");
    f.transport.bufferedAmount = 0;
    f.tick(460);
    assert.equal(f.saved().buttons[2], 1, "the newest button arrives");
    assert.deepEqual(f.saved().motion, cleared, "the rejected clear survives every superseding packet");
    assert.ok(f.transport.sent.slice(1).every(frame => frame.buttons[2] === 1), "rejected older inputs never arrive later");
    if (timed) {
      assert.ok(f.transport.sent.slice(1).every(frame => frame.at === 40));
      assert.equal(new Set(f.transport.sent.slice(1).map(frame => frame.seq)).size, 1);
    } else {
      assert.ok(f.transport.sent.every(frame => frame.at === undefined));
      assert.ok(f.transport.sent.slice(1).every((frame, i) => frame.seq > f.transport.sent[i].seq));
    }
    f.session.input(pressed(3));
    assert.equal(f.transport.sent.at(-1).motion, undefined, "an accepted retry finishes the clear");
    assert.deepEqual(f.saved().motion, cleared);
  });

  test(`JSON motion accepted on retry is cleared by the next input (input-time ${timed})`, t => {
    const f = fixture(t, timed);
    f.transport.bufferedAmount = 262144;
    f.session.input(moving());
    f.tick(500);
    assert.equal(f.transport.sent.length, 0);
    f.transport.bufferedAmount = 0;
    f.tick(550);
    assert.deepEqual(f.saved().motion, moving().motion, "motion arrives only through the retry");
    f.session.input(pressed(1));
    assert.deepEqual(f.saved().motion, cleared, "a successful motion retry must be remembered");
  });

  test(`JSON motion retry uses its saved state while a newer sample is coalescing (input-time ${timed})`, t => {
    const f = fixture(t, timed);
    f.session.pacer.configure({ minIntervalMs: 100, repeatsMs: [], refreshMs: 400 });
    f.transport.bufferedAmount = 262144;
    f.session.input(moving());
    f.tick(10);
    const next = moving(3); next.axes[0] = 0.5;
    f.session.input(next);
    f.transport.bufferedAmount = 0;
    f.tick(50);
    assert.deepEqual(f.saved().motion, moving().motion, "the retry still carries the earlier motion");
    f.tick(100);
    assert.ok(f.saved().axes[0] > 0.49, "the coalesced input follows the retry");
    assert.deepEqual(f.saved().motion, next.motion);
    f.session.input(NEUTRAL());
    assert.deepEqual(f.saved().motion, cleared, "delivery bookkeeping follows the retried packet, not the desired state");
  });

  test('a stop supersedes undelivered JSON motion before the next retry (input-time '+timed+')', t => {
    const f = fixture(t, timed);
    f.session.pacer.configure({ minIntervalMs: 100, repeatsMs: [], refreshMs: 400 });
    f.transport.bufferedAmount = 262144;
    f.session.input(moving());
    f.tick(10);
    const stopped = NEUTRAL(); stopped.axes[0] = 0.5;
    f.session.input(stopped);
    f.transport.bufferedAmount = 0;
    f.tick(50);
    assert.equal(f.transport.sent.length, 0, "a stop cancels the stalled packet's pending retry");
    f.tick(60);
    assert.ok(f.saved().axes[0] > 0.49, "the stop retries after 50 ms without waiting for the analog interval");
    f.tick(500);
    assert.ok(f.transport.sent.length > 0 && f.transport.sent.every(frame => frame.motion === undefined),
      "a queued or refreshed frame never starts motion that the host did not receive");
  });

  test(`resumed JSON motion supersedes a rejected clear (input-time ${timed})`, t => {
    const f = fixture(t, timed);
    f.session.input(moving());
    f.transport.bufferedAmount = 262144;
    f.session.input(NEUTRAL(), true);
    const resumed = moving(3); resumed.buttons[1] = 1;
    f.session.input(resumed);
    f.transport.bufferedAmount = 0;
    f.tick(1000);
    assert.deepEqual(f.saved().motion, resumed.motion);
    assert.ok(f.transport.sent.slice(1).every(frame => frame.buttons[1] === 1 && frame.motion.accel[0] === 3), "an obsolete clear never follows resumed motion");
  });
}
