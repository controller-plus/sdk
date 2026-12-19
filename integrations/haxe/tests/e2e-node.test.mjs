// Real run: the compiled Haxe soccer host (a real ControllerHost on a local socket) against
// simulated phones (the SDK's real Session over real WebSockets). Nothing here is mocked.
// Usage: CP_HAXE_SCRATCH=/abs/scratch node --test tests/e2e-node.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import fs from "node:fs";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { WebSocket } from "ws";
import { Session } from "../../../src/client.mjs";

const scratch = process.env.CP_HAXE_SCRATCH;
assert.ok(scratch && path.isAbsolute(scratch), "set CP_HAXE_SCRATCH to an absolute scratch directory");
const PORT = Number(process.env.CP_HAXE_PORT || 49061);
const CLI_PORT = PORT + 1;
const require = createRequire(path.join(scratch, "x.js"));
const { SoccerHost } = require(path.join(scratch, "build/soccer-host.cjs"));
const capture = [];
const phones = [];
let running;

async function until(check, what, ms = 4000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await check();
    if (v) return v;
    if (Date.now() > end) assert.fail("timed out waiting for " + what);
    await delay(15);
  }
}
async function phone(name, options = {}) {
  const s = Session.fromQR(running.joinURL, { WebSocketImpl: WebSocket, reconnect: false, name, ...options });
  const seen = { views: [], feedback: [], states: [] };
  s.on("view", (f) => seen.views.push(f.view));
  s.on("feedback", (f) => seen.feedback.push(f));
  s.on("state", (f) => seen.states.push(f));
  await s.connect();
  s.seen = seen;
  phones.push(s);
  return s;
}
const pad = (o = {}) => ({ axes: [o.x || 0, o.y || 0, 0, 0], buttons: [o.south || 0, ...Array(15).fill(0)] });
const me = (id) => running.state().players.find((p) => p.id === id);

test.before(async () => {
  running = await SoccerHost.start({ port: PORT, tickMs: 20 });
  for (const type of ["join", "leave", "disconnect", "removed", "input"])
    running.onHost(type, (e) => capture.push({ t: Math.round(performance.now()), type, ...(({ playerId, resumed, recovered, input, reason }) => ({ playerId, resumed, recovered, south: input?.buttons[0], x: input?.axes[0], reason }))(e) }));
});
test.after(async () => {
  for (const p of phones) p.close();
  await running?.stop();
  if (process.env.CP_HAXE_CAPTURE) fs.writeFileSync(process.env.CP_HAXE_CAPTURE, JSON.stringify(capture.filter((e) => e.type !== "input" || e.recovered || e.south === 1 || e.x), null, 0));
});

let a, b;
test("normal entry: screen page, QR, phone page, public state", async () => {
  const base = `http://127.0.0.1:${PORT}`;
  const page = await (await fetch(base + "/")).text();
  assert.match(page, /<canvas id="field"/);
  const qr = await fetch(base + "/qr.svg");
  assert.equal(qr.headers.get("content-type"), "image/svg+xml");
  assert.match(await qr.text(), /^<svg/);
  const join = await fetch(base + "/join");
  assert.equal(join.status, 200);
  assert.equal((await fetch(base + "/nothing")).status, 404);
  const { players } = await (await fetch(base + "/state")).json();
  assert.deepEqual(players, []);
});

test("two phones take seats p1 and p2 on opposite teams and get a private Kick pad", async () => {
  a = await phone("Ana");
  b = await phone("Ben");
  assert.equal(a.playerId, "p1");
  assert.equal(b.playerId, "p2");
  await until(() => a.seen.views.length && b.seen.views.length, "views");
  const view = a.seen.views.at(-1);
  assert.equal(view.layout, "compact");
  assert.deepEqual(view.buttons, [{ id: "face.south", label: "Kick" }]);
  assert.notEqual(a.seen.views.at(-1).title, b.seen.views.at(-1).title);
  const s = running.state();
  assert.deepEqual(s.players.map((p) => [p.id, p.team]), [["p1", 0], ["p2", 1]]);
  await until(() => a.seen.states.some((f) => f.game?.players?.length === 2), "public state on the phone");
});

test("a held stick moves only its owner; release stops it", async () => {
  const x0 = me("p1").x, bx0 = me("p2").x;
  a.input(pad({ x: 1 }), true);
  await until(() => me("p1").x > x0 + 4, "p1 to move right");
  assert.equal(me("p2").x, bx0, "the other seat did not move");
  a.input(pad(), true);
  await delay(120);
  const stopped = me("p1").x;
  await delay(200);
  assert.equal(me("p1").x, stopped, "no drift after release");
});

test("walk to the ball and kick: one press is one kick; holding does not repeat", async () => {
  // A bot that reads the public state and steers by the stick, as a player would.
  for (let i = 0; i < 400; i++) {
    const s = running.state(), p = me("p1");
    const dx = s.ball.x - p.x, dy = s.ball.y - p.y, d = Math.hypot(dx, dy);
    if (d < 2) break;
    a.input(pad({ x: dx / d, y: dy / d }), true);
    await delay(25);
  }
  a.input(pad(), true);
  const before = me("p1");
  assert.equal(before.kicks, 0);
  a.input(pad({ south: 1 }), true);
  await until(() => me("p1").kicks === 1, "the kick");
  assert.equal(me("p1").presses, before.presses + 1);
  await delay(900); // phone refreshes the held button; the host sees it for a second
  assert.equal(me("p1").presses, before.presses + 1, "a held button is not a new press");
  a.input(pad(), true);
  await until(() => a.seen.feedback.length, "hit feedback on the kicker's phone");
  assert.equal(b.seen.feedback.length, 0, "the other phone gets no feedback");
  const ballMoved = await until(() => Math.abs(running.state().ball.x - 50) > 3, "ball rolling").catch(() => null);
  assert.ok(ballMoved !== null);
});

test("an unreachable kick still counts as a press but not a kick", async () => {
  const p0 = me("p2");
  b.input(pad({ south: 1 }), true);
  await until(() => me("p2").presses === p0.presses + 1, "press");
  b.input(pad(), true);
  assert.equal(me("p2").kicks, p0.kicks);
});

test("a dropped socket releases the player at once and keeps its seat and position", async () => {
  a.input(pad({ x: 1 }), true);
  await until(() => running.seatInfo("p1")?.axisX === 1, "stick seen by the host");
  const ticket = a.resume;
  a.socket.terminate(); // no goodbye, no neutral frame: a phone that fell off the network
  await until(() => running.seatInfo("p1").connected === false, "loss noticed");
  const info = running.seatInfo("p1");
  assert.equal(info.axisX, 0, "input is neutral");
  assert.equal(info.southHeld, false);
  assert.ok(info.reservedUntil > Date.now(), "the host reserves the seat");
  assert.equal(me("p1").present, false);
  const x = me("p1").x;
  await delay(250);
  assert.equal(me("p1").x, x, "a lost phone does not keep walking");
  assert.equal(running.state().players.length, 2, "the footballer stays");
  a.ticket = ticket;
});

test("reconnect with the resume ticket returns the same seat; a button held across the drop is not a press", async () => {
  const before = me("p1");
  const views = a.seen.views.length;
  const a2 = await phone("Ana", { resume: a.ticket });
  assert.equal(a2.playerId, "p1", "stable player id");
  await until(() => a2.seen.views.length, "view re-sent");
  assert.equal(running.seatInfo("p1").connected, true);
  assert.equal(me("p1").present, true);
  assert.equal(me("p1").x, before.x, "same footballer, same place");
  assert.equal(running.state().players.length, 2, "no second footballer");
  // The thumb is still on Kick when the phone is back.
  a2.input(pad({ south: 1 }), true);
  await until(() => running.seatInfo("p1").southHeld, "held seen");
  await delay(500);
  assert.equal(me("p1").presses, before.presses, "no phantom press on return");
  a2.input(pad(), true);
  await delay(100);
  a2.input(pad({ south: 1 }), true);
  await until(() => me("p1").presses === before.presses + 1, "a real press after release counts");
  a2.input(pad(), true);
  a = a2;
  assert.ok(views >= 1);
});

test("a stale release followed by the host's recovered refresh gives no phantom press", async () => {
  // Raw protocol frames on a JSON-input phone: the same frame is sent, goes quiet past the host's
  // one-second liveness limit (synthetic release), then is repeated (recovered: true).
  const c = await phone("Cy", { wire: false });
  const id = c.playerId;
  const frame = { type: "input", seq: 5, axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] };
  const p0 = me(id).presses;
  c.send(frame);
  await until(() => me(id).presses === p0 + 1, "first press");
  await until(() => running.seatInfo(id).southHeld === false, "stale release by the host", 3000);
  const releases = capture.filter((e) => e.playerId === id && e.type === "input" && e.south === 0).length;
  assert.ok(releases >= 1, "the host emitted the synthetic neutral");
  c.send(frame); // same sequence number: refresh of the same held state
  await until(() => running.seatInfo(id).southHeld === true, "held restored");
  assert.ok(capture.some((e) => e.playerId === id && e.recovered === true), "the host flagged recovered");
  await delay(300);
  assert.equal(me(id).presses, p0 + 1, "recovered hold is not a press");
  c.send({ ...frame, seq: 6, buttons: Array(16).fill(0) });
  c.send({ ...frame, seq: 7 });
  await until(() => me(id).presses === p0 + 2, "a real press after release");
  c.send({ ...frame, seq: 8, buttons: Array(16).fill(0) });
});

test("the game removes a seat and its footballer goes", async () => {
  const n = running.state().players.length;
  assert.ok(running.seatInfo("p3"));
  running.removeSeat("p3");
  await until(() => running.state().players.length === n - 1, "footballer removed");
  assert.equal(running.seatInfo("p3"), null);
});

test("a phone cannot move the ball with a made-up action; unknown events are ignored", async () => {
  const kicks = () => running.state().players.map((p) => p.kicks).join();
  const before = kicks();
  assert.ok(a.event("kick-now", { x: 1 }));
  assert.ok(a.event("nickname", { text: "  Captain Ana  " }));
  await until(() => running.state().players.find((p) => p.id === "p1").name === "Captain Ana", "nickname applied and trimmed");
  assert.equal(kicks(), before, "no kick came from a phone event");
});

test("compiled host runs from the command line, shows no host token, and exits on SIGTERM", async () => {
  const child = spawn(process.execPath, [path.join(scratch, "build/soccer-host.cjs")], { env: { ...process.env, PORT: String(CLI_PORT) }, stdio: ["ignore", "pipe", "pipe"] });
  let out = "";
  child.stdout.on("data", (d) => (out += d));
  child.stderr.on("data", (d) => (out += d));
  const exit = new Promise((r) => child.once("exit", (code, signal) => r({ code, signal })));
  try {
    await until(() => /Soccer on port/.test(out), "start message");
    await until(() => /█|▀|▄/.test(out), "terminal QR");
    const state = await (await fetch(`http://127.0.0.1:${CLI_PORT}/state`)).json();
    assert.deepEqual(state.players, []);
    assert.doesNotMatch(out, /hostToken|#v=1|token=/i);
  } finally {
    child.kill("SIGTERM");
  }
  const { code } = await exit;
  assert.equal(code, 0);
  await assert.rejects(fetch(`http://127.0.0.1:${CLI_PORT}/state`), "port is released");
});

test("stop() closes the room, sockets and port", async () => {
  await running.stop();
  await running.stop(); // twice is fine
  await assert.rejects(fetch(`http://127.0.0.1:${PORT}/state`));
  await until(() => phones.every((p) => !p.ready), "phones see the host go");
});
