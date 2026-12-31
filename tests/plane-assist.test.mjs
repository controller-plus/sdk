import test from 'node:test';
import assert from 'node:assert/strict';
import * as plane from '../examples/games/plane-demo.mjs';
import {obstacleTop, currentTip} from '../examples/games/plane-demo.mjs';
import {NEUTRAL} from '../src/controls.mjs';

const pilot = (source = 'phone') => [{id: 'me', name: 'Pilot', source}];
const input = (x = 0, y = 0, buttons = {}, throttle = 0) => {const i = NEUTRAL(); i.axes[0] = x; i.axes[1] = y; i.axes[3] = -throttle; Object.assign(i.buttons, buttons); return i;};
function fly(g, control, seconds, each = () => {}) {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {plane.step(g, {me: control(t, g.public.vehicle)}, 1 / 60); each(g.public.vehicle, t);}
  return g.public.vehicle;
}
function random(seed) {let s = seed >>> 0 || 1; return () => {s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296;};}

test('Plane Demo: the first ring sits in a cloud straight ahead and is passed in seconds with no input', () => {
  const g = plane.create(pilot(), 1), p = g.public.vehicle;
  const first = p.rings.list[0];
  assert.equal(first.cloud, true, 'the first ring is in a bank of cloud');
  assert.equal(currentTip(p), 'ring');
  const ahead = (first.x - p.x) * Math.sin(p.yaw) + (first.z - p.z) * Math.cos(p.yaw);
  assert.ok(ahead > 120 && ahead < 180, `the first ring is just ahead (${ahead})`);
  let passedAt = null;
  fly(g, () => input(), 6, (v, t) => {if (v.rings.passed && passedAt === null) passedAt = t;});
  assert.ok(passedAt !== null && passedAt < 5, `passed at ${passedAt}`);
  assert.equal(p.event.kind, 'ring');
  assert.ok(g.secret.feedback.some(f => f.cue === 'game.pickup'), 'the phone feels the ring');
  assert.equal(currentTip(p), 'turn', 'the next hint teaches turning');
});

test('Plane Demo: clumsy hands never touch the ground or a rock in the first minute', () => {
  const pilots = {
    'full dive': () => () => input(0, -1),
    'diving turn': () => () => input(.6, -1, {}, 1),
    'roll and dive': () => t => input(t % 6 < 3 ? 1 : -.4, -.8),
    'wild': seed => {const r = random(seed); let x = 0, y = 0, next = 0; return t => {if (t >= next) {x = r() * 2 - 1; y = r() * 2 - 1; next = t + .4 + r() * 1.2;} return input(x, y, {}, .5);};},
  };
  for (const [name, make] of Object.entries(pilots)) for (const seed of [3, 11, 29]) {
    const g = plane.create(pilot(), seed * 7919), p = g.public.vehicle;
    let lowest = Infinity;
    fly(g, make(seed), 60, v => {lowest = Math.min(lowest, v.y - obstacleTop(g.public.seed, v.x, v.z));});
    assert.equal(p.impact.id, 0, `${name}, seed ${seed}: no impact`);
    assert.ok(lowest > 5, `${name}, seed ${seed}: lowest ${lowest.toFixed(1)} m above ground and rocks`);
  }
});

test('Plane Demo: a pilot who steers roughly at the rings passes most of them', () => {
  for (const seed of [2, 5]) {
    const g = plane.create(pilot(), seed), r = random(seed);
    let wobble = 0, next = 0;
    const p = fly(g, (t, v) => {
      const ring = v.rings.list[0], want = Math.atan2(ring.x - v.x, ring.z - v.z), side = Math.atan2(Math.sin(want - v.yaw), Math.cos(want - v.yaw));
      if (t >= next) {wobble = (r() - .5) * .5; next = t + 1 + r();}
      return input(Math.max(-.8, Math.min(.8, -side * 1.6 + wobble)), 0, {}, .5);
    }, 60);
    assert.ok(p.rings.passed >= 8, `seed ${seed}: ${p.rings.passed} rings`);
    assert.ok(p.rings.missed <= 2, `seed ${seed}: ${p.rings.missed} missed`);
  }
});

test('Plane Demo: full pull loops and full tilt rolls; letting go levels; the game names each stunt', () => {
  const g = plane.create(pilot(), 4), p = g.public.vehicle;
  p.y = 900;
  const kinds = [];
  fly(g, () => input(0, 1, {}, .8), 3.4, v => {if (v.event && !kinds.includes(v.event.kind)) kinds.push(v.event.kind);});
  assert.ok(p.tricks.loops >= 1 && kinds.includes('loop'), 'a held pull flies a named loop');
  assert.equal(p.tricks.rolls, 0, 'a loop is not mistaken for a roll');
  fly(g, () => input(1, 0, {}, .8), 1.8, v => {if (v.event && !kinds.includes(v.event.kind)) kinds.push(v.event.kind);});
  assert.ok(p.tricks.rolls >= 1 && kinds.includes('roll'), 'a held full tilt flies a named roll');
  fly(g, () => input(), 2);
  assert.ok(Math.abs(p.roll) < .05 && Math.abs(p.pitch) < .1, `a still phone levels the plane (${p.roll}, ${p.pitch})`);
  assert.ok(g.secret.feedback.some(f => f.cue === 'game.unlock'), 'each stunt reaches the phone');
});

test('Plane Demo: ordinary steering never rolls or loops; near the ground a pull does not loop', () => {
  const g = plane.create(pilot(), 6), p = g.public.vehicle;
  p.y = 900;
  fly(g, t => input(Math.sin(t) * .75, Math.cos(t * .7) * .7, {}, .5), 12);
  assert.equal(p.tricks.loops + p.tricks.rolls, 0);
  const low = plane.create(pilot(), 6), q = low.public.vehicle;
  q.y = obstacleTop(low.public.seed, q.x, q.z) + 30;
  fly(low, () => input(0, 1), 2.5);
  assert.equal(q.tricks.loops, 0, 'no loop starts 30 m above the ground');
  assert.equal(q.impact.id, 0);
});

test('Plane Demo: keyboard double taps roll and loop; gamepad L and R roll; keys are never held-to-roll', () => {
  const keys = plane.create(pilot('keyboard'), 7), k = keys.public.vehicle;
  k.y = 900;
  assert.equal(k.mode, 'keyboard');
  // Let go first, then two quick taps.
  const tap = (button) => [input(), input(0, 0, {[button]: 1}), input(), input(0, 0, {[button]: 1}), input()];
  // Holding an arrow banks and turns; it does not roll over.
  fly(keys, () => input(0, 0, {15: 1}), 3);
  assert.equal(k.tricks.rolls, 0, 'a held arrow turns without rolling');
  const sequence = tap(15);
  fly(keys, t => sequence[Math.min(sequence.length - 1, Math.floor(t * 30))], 2.2);
  assert.ok(k.tricks.rolls >= 1, 'two taps on an arrow roll');
  const down = tap(13);
  fly(keys, t => down[Math.min(down.length - 1, Math.floor(t * 30))], 3.6);
  assert.ok(k.tricks.loops >= 1, 'two taps on down loop');
  const pad = plane.create(pilot('gamepad'), 8), q = pad.public.vehicle;
  q.y = 900;
  fly(pad, t => t < .1 ? input(0, 0, {5: 1}) : input(), 2.2);
  assert.ok(q.tricks.rolls >= 1, 'R rolls on a gamepad');
});

test('Plane Demo: a missed ring gives way to new rings just ahead, explained on the phone', () => {
  const g = plane.create(pilot(), 9), p = g.public.vehicle;
  // Turn hard away from the course and keep going.
  fly(g, () => input(-.8, 0, {}, .6), 3.5);
  fly(g, () => input(), 12);
  assert.ok(p.rings.missed >= 1);
  const ring = p.rings.list[0], ahead = (ring.x - p.x) * Math.sin(p.yaw) + (ring.z - p.z) * Math.cos(p.yaw);
  assert.ok(ahead > 0 && Math.hypot(ring.x - p.x, ring.z - p.z) < 420, 'the new ring is ahead of the plane');
  const missAt = (() => {const copy = plane.create(pilot(), 9); let at = null; fly(copy, () => input(-.8, 0, {}, .6), 3.5); fly(copy, () => input(), 12, (v, t) => {if (v.event?.kind === 'miss' && at === null) at = v.event.at;}); return at;})();
  assert.ok(missAt !== null);
});

test('Plane Demo: the phone names keys as it shows them, LCD lines fit, and the attitude is the plane\'s', () => {
  for (const source of ['phone', 'gamepad', 'keyboard']) {
    const g = plane.create(pilot(source), 3);
    fly(g, () => input(.4, .2, {}, .5), 2);
    for (const motion of [{tilt: 'off', receiving: false}, {tilt: 'needs-permission', receiving: false}, {tilt: 'on', receiving: true}, {tilt: 'denied', receiving: false}]) {
      g.public.vehicle.motion = motion;
      const v = plane.view(g, 'me'), p = g.public.vehicle;
      assert.deepEqual(v.faceLabels, {'face.south': 'FIRE', 'face.east': 'BRAKE', 'face.west': 'STEADY', 'face.north': 'BOOST'});
      assert.ok(v.instruments.lcd.length <= 3 && v.instruments.lcd.every(line => line.length <= 20 && /^[\x20-\x7e]*$/.test(line)), v.instruments.lcd.join('|'));
      assert.match(v.instruments.lcd[0], /KM\/H {2}RINGS \d+/);
      assert.equal(v.instruments.attitude.roll, Math.round(p.roll * 1800 / Math.PI) / 10);
      if (source === 'phone' && motion.tilt === 'needs-permission') assert.match(v.instruments.lcd.join(' '), /TILT OFF.*TAP THE DIAL/);
      if (source !== 'phone') assert.doesNotMatch(v.instruments.lcd.join(' '), /TILT/);
      assert.match(v.hint, source === 'keyboard' ? /E sets your speed.*Enter opens the menu/ : source === 'gamepad' ? /R2 sets your speed.*START opens the menu/ : /lever sets your speed.*START opens the menu/);
      // The Flight controller names its three buttons itself, and the lever brakes.
      assert.deepEqual(v.cockpit && [v.cockpit.left, ...v.cockpit.right].map(b => b.label), source === 'phone' ? ['BOOST', 'FIRE', 'STEADY'] : undefined);
    }
  }
});

test('Plane Demo: the BRAKE key, a gamepad\'s L2 and a phone\'s lever below zero all slow the plane', () => {
  for (const source of ['phone', 'gamepad']) {
    const speed = buttons => {const g = plane.create(pilot(source), 3); return fly(g, () => input(0, 0, buttons), 3).speed;};
    const free = speed({}), key = speed({1: 1}), trigger = speed({6: 1});
    assert.ok(key < free * .85, `${source}: ${key} with the key, ${free} without`);
    assert.equal(trigger, key, source);
  }
});

test('Plane Demo: a long flight keeps a small state and a deterministic course', () => {
  const a = plane.create(pilot(), 12), b = plane.create(pilot(), 12);
  const r = random(12), control = () => input(r() * 1.6 - .8, r() * 1.2 - .6, {}, .7);
  const inputs = Array.from({length: 120 * 60}, control);
  let n = 0; fly(a, () => inputs[n++], 120); n = 0; fly(b, () => inputs[n++], 120);
  assert.deepEqual(a.public, b.public);
  assert.ok(JSON.stringify(a.public).length < 6000);
  assert.ok(a.public.vehicle.rings.list.length === 3);
});

test('Plane Demo: a host that composes the scene\'s frame gets that frame, not a second render', () => {
  const g = plane.create(pilot(), 1), calls = [];
  plane.render({canvas: {}}, g.public, {time: 0, fx: {draw: (layer, ctx) => calls.push([layer, !!ctx])}});
  assert.deepEqual(calls, [['top', true]]);
});
