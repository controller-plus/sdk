import test from 'node:test';
import assert from 'node:assert/strict';
import * as car from '../examples/games/car-demo.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {revive} from '../examples/games/common.mjs';
import {ROAD, CHUNK, roadX, roadHeading, roadU, surfaceAt, driveHeight, feature, rampHeight, chunkObjects, columns, guide, PHYSICS, collisionStats} from '../examples/games/car-drive.mjs';

const me = [{id: 'me', name: 'Driver'}];
const input = (axes = {}, buttons = {}) => {const i = NEUTRAL(); Object.assign(i.axes, axes); Object.assign(i.buttons, buttons); return i;};
function drive(g, seconds, make = () => NEUTRAL(), each = () => {}) {
  for (let t = 0; t < seconds - 1e-9; t += 1 / 60) {car.step(g, {me: make(g.public.time)}, 1 / 60); each(g.public.vehicle, g.public.time);}
}
const tiltOn = g => {g.public.vehicle.motion = {tilt: 'on', receiving: true}; return g;};

test('Car Demo: the first ten seconds with a straight wheel bring a boost pad and a big jump, on the road', () => {
  const g = tiltOn(car.create(me, 7)), p = g.public.vehicle;
  let pad = null, takeoff = null, longest = 0, maxOff = 0;
  drive(g, 10, () => input({}, {7: 1}), (v, t) => {
    if (v.lastPad.id && pad === null) pad = t;
    if (v.airborne && v.air > .3 && takeoff === null) takeoff = t;
    longest = Math.max(longest, v.lastAir.air); maxOff = Math.max(maxOff, Math.abs(roadU(v.x, v.z)));
  });
  assert.ok(pad !== null && pad < 6, `a boost pad within six seconds (${pad})`);
  assert.ok(takeoff !== null && takeoff < 9, `a jump within nine seconds (${takeoff})`);
  assert.ok(longest >= 1.2, `the first jump is a big one (${longest} s)`);
  assert.ok(maxOff < ROAD.half, 'hands off, the car keeps to the road');
  assert.ok(p.speed * 3.6 > 150, 'it is fast');
  assert.equal(p.started, true);
});

test('Car Demo: the road assist follows the bends hands-off but never overrides a firm steer', () => {
  const g = tiltOn(car.create(me, 3)), p = g.public.vehicle;
  Object.assign(p, {z: 2000, x: roadX(2000), yaw: roadHeading(2000), started: true});
  p.y = driveHeight(p.x, p.z, g.public.seed);
  let worst = 0;
  drive(g, 40, () => input({}, {7: 1}), v => {worst = Math.max(worst, Math.abs(roadU(v.x, v.z)));});
  assert.ok(worst < ROAD.shoulder + 1, `forty seconds of bends and jumps without touching the wheel (${worst.toFixed(2)} m)`);
  assert.ok(p.z > 3000, 'and at speed');
  // A firm steer (past 45%) takes the car off the road: the player is in charge.
  drive(g, 3, () => input({0: .6}, {7: 1}));
  assert.ok(Math.abs(roadU(p.x, p.z)) > ROAD.shoulder, 'a firm steer leaves the road');
});

test('Car Demo: gears change by themselves; the paddles shift by hand until the box takes over again', () => {
  const g = tiltOn(car.create(me, 5)), p = g.public.vehicle, seen = new Set();
  drive(g, 6, () => input({}, {7: 1}), v => seen.add(v.gear));
  assert.deepEqual([...seen].sort(), [1, 2, 3, 4, 5]);
  assert.ok(p.shiftId >= 4);
  // Lift off and shift down by hand: allowed only when the engine would not over-rev.
  drive(g, 3, () => NEUTRAL());
  const fast = p.gear;
  drive(g, 1 / 60, () => input({}, {4: 1})); drive(g, 1 / 60);
  assert.ok(p.gear === fast || p.gear === fast - 1);
  while (p.speed > 14) drive(g, .1, () => input({}, {6: .4}));
  const slow = p.gear;
  assert.ok(slow <= 3);
  drive(g, 1 / 60, () => input({}, {5: 1})); drive(g, 1 / 60);
  assert.equal(p.gear, slow + 1, 'gear up by hand');
  assert.ok(p.manual > 2, 'and the box waits');
  drive(g, 3, () => NEUTRAL());
  assert.ok(p.manual === 0, 'the box takes over again after a moment');
  assert.ok(p.rpm >= 0 && p.rpm <= 1);
});

test('Car Demo: BRAKE stops the car, holding it backs up, and GAS ends the reverse', () => {
  const g = tiltOn(car.create(me, 2)), p = g.public.vehicle;
  drive(g, 3, () => input({}, {7: 1}));
  assert.ok(p.speed > 20);
  drive(g, 2, () => input({}, {6: 1}));
  assert.ok(p.speed <= 0 && p.speed > -PHYSICS.reverseTop - 1e-9);
  drive(g, 2, () => input({}, {6: 1}));
  assert.ok(p.speed < -3, 'backing up');
  p.mode = 'gamepad'; assert.match(car.view(g, 'me').instruments.lcd[0], /GEAR R$/, 'R for reverse');
  p.mode = 'wheel'; assert.match(car.view(g, 'me').instruments.lcd[0], /^\d+ KM\/H$/, 'the wheel shows the speed alone, large');
  drive(g, 1, () => input({}, {7: 1}));
  assert.ok(p.speed >= 0, 'GAS stops the reverse');
  // BRAKE always wins over GAS and BOOST.
  drive(g, 3, () => input({}, {7: 1}));
  drive(g, 2, () => input({}, {7: 1, 6: 1, 0: 1}));
  assert.ok(Math.abs(p.speed) < .5);
});

test('Car Demo: the BRAKE key backs up too while a Wheel\'s gas stays where the thumb left it', () => {
  const g = tiltOn(car.create(me, 2)), p = g.public.vehicle;
  drive(g, 3, () => input({}, {7: 1}));
  assert.ok(p.speed > 20);
  drive(g, 5, () => input({}, {7: 1, 1: 1}));
  assert.ok(p.speed < -3, `backing up (${p.speed})`);
  drive(g, 2, () => input({}, {7: 1}));
  assert.ok(p.speed > 5, 'the gas is back when the key is let go');
});

test('Car Demo: nitro drains while BOOST is held and comes back from pads, jumps and drifts', () => {
  const g = tiltOn(car.create(me, 9)), p = g.public.vehicle;
  assert.equal(p.nitro, 1, 'a full tank to start');
  drive(g, 2, () => input({}, {7: 1}));
  const before = p.speed;
  drive(g, 1.5, () => input({}, {7: 1, 0: 1}));
  assert.ok(p.boosting && p.boost);
  assert.ok(p.nitro < .5);
  assert.ok(p.speed > before + 15, 'the nitro pushes hard');
  drive(g, 1 / 60, () => input({}, {7: 1}));
  assert.equal(p.boosting, false);
  // A pad and a ramp refill it.
  const k = 1, z = 110 + k * 400 - 80;
  Object.assign(p, {nitro: 0, z, x: roadX(z) + 2.9, yaw: roadHeading(z), speed: 40, airborne: false});
  p.y = driveHeight(p.x, p.z, g.public.seed);
  const pads = p.lastPad.id, jumps = p.lastAir.id;
  drive(g, 6, () => input({}, {7: 1}));
  assert.ok(p.lastPad.id > pads && p.lastAir.id > jumps);
  assert.ok(p.nitro > .4, `refilled to ${p.nitro.toFixed(2)}`);
  // A held DRIFT in a bend slides, fills the tank and is announced when it ends.
  p.nitro = 0;
  const drifted = p.lastDrift.id;
  drive(g, 1.6, () => input({0: .8}, {7: 1, 2: 1}));
  assert.ok(Math.abs(p.drift) > .14 || p.lastDrift.id > drifted);
  drive(g, 1, () => input({}, {7: 1}));
  assert.ok(p.lastDrift.id > drifted, 'the drift is announced');
  assert.ok(p.nitro > .2);
});

test('Car Demo: ramps are part of the ground, and RESET puts the car back on the road', () => {
  const r = feature(0).ramp;
  assert.equal(rampHeight(r, r.x, r.z), 0);
  const [x, z] = [r.x + Math.sin(r.heading) * r.length * .99, r.z + Math.cos(r.heading) * r.length * .99];
  assert.ok(rampHeight(r, x, z) > r.height * .9, 'the lip is high');
  assert.ok(Math.abs(driveHeight(x, z, 4) - surfaceAt(x, z, 4) - rampHeight(r, x, z)) < 1e-9);
  const g = tiltOn(car.create(me, 4)), p = g.public.vehicle;
  Object.assign(p, {x: roadX(900) + 70, z: 900, yaw: 2.5, speed: 12});
  p.y = driveHeight(p.x, p.z, g.public.seed);
  drive(g, 1 / 60, () => input({}, {3: 1}));
  assert.ok(Math.abs(roadU(p.x, p.z)) <= ROAD.lane + 1e-9);
  assert.equal(p.speed, 0);
  assert.ok(Math.abs(Math.cos(p.yaw - roadHeading(p.z))) > .999, 'facing along the road');
  assert.equal(p.lastReset.id, 1);
  assert.equal(g.secret.feedback.at(-1).cue, 'ui.confirm');
});

test('Car Demo: a cactus breaks when hit fast; a rock stops the car', () => {
  const seed = 11, objects = [];
  for (let cz = 0; cz < 30 && objects.length < 2; cz++) for (const cu of [-1, 1]) for (const o of chunkObjects(cu, cz, seed)) if (!o.large && objects.every(x => x.type !== o.type)) objects.push(o);
  const cactus = objects.find(o => o.type === 'cactus'), rock = objects.find(o => o.type === 'rock');
  assert.ok(cactus && rock);
  for (const [o, breaks] of [[cactus, true], [rock, false]]) {
    const g = tiltOn(car.create(me, seed)), p = g.public.vehicle;
    Object.assign(p, {x: o.x, z: o.z - 14, yaw: 0, speed: 25, started: true});
    p.y = driveHeight(p.x, p.z, seed);
    drive(g, 1.2, () => input({}, {7: 1}));
    if (breaks) {
      assert.ok(p.smashed.some(c => c.key === o.key), 'the cactus is smashed');
      assert.ok(p.speed > 15, 'and the car keeps going');
      assert.equal(p.lastSmash.id, 1);
    } else {
      assert.ok(p.impact.id >= 1 && p.impact.kind === 'rock');
      assert.ok(Math.hypot(p.x - o.x, p.z - o.z) > 1, 'the rock is solid');
      assert.ok(g.secret.feedback.some(f => f.rumble?.low >= .5 && f.rumble.durationMs >= 120), 'a hard hit rumbles hard');
      assert.ok(p.speed < 20, 'and costs speed');
    }
    const cache = collisionStats(g);
    assert.ok(cache.chunks <= 9 && cache.objects <= 9 * 16, 'only nearby objects are checked');
  }
});

test('Car Demo: the ground mesh is exact at road edges, seamless between chunks and bounded', () => {
  for (const cu of [-2, -1, 0, 1, 2]) {
    const left = columns(cu), right = columns(cu + 1);
    assert.equal(left.at(-1), right[0], 'neighbouring chunks share their edge column');
  }
  assert.ok(columns(0).includes(ROAD.half) && columns(0).includes(-ROAD.half) && columns(0).includes(ROAD.shoulder));
  for (const z of [-5000, -12, 0, 7, 133, 2400, 1e6]) {
    const c = roadX(z);
    // The road is flat across: both edges and the centre line share one height.
    const a = surfaceAt(c - ROAD.half + .01, z, 1), b = surfaceAt(c, z, 1), d = surfaceAt(c + ROAD.half - .01, z, 1);
    assert.ok(Math.abs(a - b) < .02 && Math.abs(d - b) < .02, `flat road at ${z}`);
    assert.ok(Number.isFinite(surfaceAt(c + CHUNK * 3.5, z, 1)));
  }
  const g = car.create(me, 1), p = g.public.vehicle;
  drive(g, 120, () => input({0: .9}, {7: 1, 0: 1, 2: 1}));
  assert.ok(JSON.stringify(g.public).length < 5000, 'state stays small on long, wild drives');
  assert.ok(p.smashed.length <= 12);
});

test('Car Demo: words name the keys of each mode; the LCD always fits', () => {
  const g = car.create(me, 6), p = g.public.vehicle, seen = new Set();
  const states = [{tilt: 'off', receiving: false}, {tilt: 'needs-permission', receiving: false}, {tilt: 'denied', receiving: false},
    {tilt: 'unavailable', receiving: false}, {tilt: 'on', receiving: false}, {tilt: 'on', receiving: true}];
  for (const mode of ['wheel', 'gamepad', 'keyboard']) {
    p.mode = mode;
    for (const motion of states) {
      p.motion = motion;
      for (const extra of [{}, {started: true}, {started: true, stuck: 2}, {connected: false}, {started: true, driven: 30, offFor: 5}]) {
        Object.assign(p, {started: false, stuck: 0, paused: false, connected: true, driven: 0, offFor: 0}, extra);
        const view = car.view(g, 'me'), help = guide(p, mode);
        validateInstruments(view.instruments);
        assert.equal(!!view.cockpit, mode === 'wheel');
        if (mode === 'wheel') assert.ok(/^BOOST \[[#-]{12}\]$/.test(view.instruments.lcd[1]) && view.instruments.charge['face.south'] >= 0, 'the ring, and a line for phones without it');
        assert.equal(view.hint, car.definition.instructions[mode]);
        if (help) {seen.add(help.tv);
          if (mode === 'keyboard') assert.doesNotMatch(help.tv, /\b(GAS|R2|START|Tap the wheel|CENTER)\b/);
          if (mode === 'gamepad') assert.doesNotMatch(help.tv, /\b(GAS|Enter|Tap the wheel|CENTER)\b/);
          if (mode === 'wheel' && motion.tilt === 'needs-permission' && p.connected && !p.paused && p.driven < 12) {
            assert.match(help.tv, /Tap the wheel/);
            assert.equal(help.lcd, 'TAP THE WHEEL');
          }
        }
      }
    }
  }
  p.mode = 'wheel'; Object.assign(p, {paused: false, connected: true, started: false, motion: {tilt: 'on', receiving: true}});
  assert.match(car.view(g, 'me').instruments.lcd.join(' '), /KM\/H BOOST \[[#-]{12}\] HOLD GAS/);
  assert.deepEqual(car.view(g, 'me').faceLabels, {'face.south': 'BOOST', 'face.east': 'BRAKE', 'face.west': 'DRIFT', 'face.north': 'RESET'});
  for (const text of Object.values(car.definition.instructions)) assert.ok(text.length < 400);
  assert.ok(seen.size > 8);
});

test('Car Demo: a saved trip resumes exactly; render() passes a host’s finished frame straight through', () => {
  const g = tiltOn(car.create(me, 21)), copy = tiltOn(car.create(me, 21)), wild = t => input({0: Math.sin(t)}, {7: 1, 0: t % 3 < 1 ? 1 : 0, 2: t % 5 < 1 ? 1 : 0});
  drive(g, 12, wild); drive(copy, 12, wild);
  assert.deepEqual(g.public, copy.public);
  const saved = revive(JSON.parse(JSON.stringify(g)));
  drive(g, 6, wild); drive(saved, 6, wild);
  assert.deepEqual(g.public, saved.public);
  let drawn = null;
  car.render({canvas: {}}, g.public, {fx: {draw: (layer, ctx) => {drawn = [layer, ctx];}}});
  assert.equal(drawn[0], 'top');
});
