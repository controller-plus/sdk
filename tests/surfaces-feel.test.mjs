// The browser controller's tilt feel matches the apps: a one-euro filter in degrees that keeps a
// steady hand steady and a fast turn sharp, and a 2% wheel dead zone.
import test from "node:test";
import assert from "node:assert/strict";
import { OneEuro, WHEEL_DEADZONE, gravityFromOrientation, levelAngle, turnDegrees } from "../web/surfaces.mjs";

const RATE = 60;
function run(signal, seconds, filter = new OneEuro()) {
  const out = [];
  for (let i = 0; i <= seconds * RATE; i++) { const t = i / RATE; out.push({ t, in: signal(t), out: filter.filter(signal(t), t) }); }
  return out;
}

test("one-euro: a steady hand's 8 Hz tremor is mostly removed", () => {
  const rows = run((t) => 0.6 * Math.sin(2 * Math.PI * 8 * t), 3).filter((r) => r.t > 1);
  const peak = Math.max(...rows.map((r) => Math.abs(r.out)));
  assert.ok(peak < 0.6 * 0.3, `tremor peak ${peak.toFixed(3)} deg should be under 30% of 0.6 deg`);
});

test("one-euro: a fast 30 degree turn is followed within a few frames", () => {
  const turn = (t) => (t < 1 ? 0 : t < 1.12 ? (30 * (t - 1)) / 0.12 : 30);
  const rows = run(turn, 2);
  const in90 = 1 + 0.12 * 0.9, out90 = rows.find((r) => r.t >= 1 && r.out >= 27).t;
  assert.ok((out90 - in90) * 1000 <= 50, `90% reached ${Math.round((out90 - in90) * 1000)} ms after the hand`);
  assert.ok(Math.abs(rows.at(-1).out - 30) < 0.05, "settles on the new angle");
});

test("one-euro: resetting (recentering) starts afresh; repeated timestamps change nothing", () => {
  const f = new OneEuro();
  f.filter(10, 0);
  f.filter(12, 1 / 60);
  assert.equal(f.filter(50, 1 / 60), f.filter(50, 1 / 60), "the same instant twice is ignored");
  f.reset();
  assert.equal(f.filter(-5, 2), -5, "the first value after a reset passes straight through");
});

test("the wheel dead zone is 2% like the apps", () => assert.equal(WHEEL_DEADZONE, 0.02));

// Straight ahead is level for the way the screen is turned, never the hold when tilt started.
test("tilt: level is straight and clockwise is right, in every way the screen can be turned", () => {
  const near = (a, b, msg) => assert.ok(Math.abs(a - b) < 0.2, `${msg}: ${a.toFixed(2)} vs ${b}`);
  // A landscape hold with the top to the left (screen angle 90): beta is the clockwise turn.
  for (const t of [0, 10, -25]) near(turnDegrees(gravityFromOrientation(t, -89.9), levelAngle(90)), t, `angle 90, turn ${t}`);
  // The top to the right (angle 270, or -90 from window.orientation): clockwise is -beta.
  for (const t of [0, 10, -25]) near(turnDegrees(gravityFromOrientation(-t, 89.9), levelAngle(270)), t, `angle 270, turn ${t}`);
  near(turnDegrees(gravityFromOrientation(-10, 89.9), levelAngle(-90)), 10, "window.orientation -90");
  // A portrait page drawn turned 90 degrees (rotation lock) is the same hold as angle 90.
  near(turnDegrees(gravityFromOrientation(10, -89.9), levelAngle(0 + 90)), 10, "portrait page turned 90");
  // Held upright in portrait, gravity points to the bottom of the phone.
  const g = gravityFromOrientation(90, 0);
  assert.ok(Math.abs(g.x) < 1e-9 && Math.abs(g.y + 1) < 1e-9 && Math.abs(g.z) < 1e-9);
});

test("tilt: CENTER's offset makes the current hold straight", () => {
  const g = gravityFromOrientation(30, -89.9), level = levelAngle(90);
  const offset = (turnDegrees(g, level) * Math.PI) / 180;
  assert.ok(Math.abs(turnDegrees(g, level, offset)) < 1e-9, "the centred hold reads straight");
  assert.ok(Math.abs(turnDegrees(gravityFromOrientation(0, -89.9), level, offset) + 30) < 0.2, "level now reads 30 degrees left");
});
