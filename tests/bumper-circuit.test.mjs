import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import * as racer from '../examples/games/racer.mjs';
import {racerTrack, RACER_CIRCUIT, raceOrder} from '../examples/games/render.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';

const T = racerTrack();
const input = (axes = {}, buttons = {}) => {const i = NEUTRAL(); Object.assign(i.axes, axes); Object.assign(i.buttons, buttons); return i;};
const cpus = n => Array.from({length: n}, (_, i) => ({id: 'cpu' + i, name: 'CPU ' + i, bot: true}));
function run(g, seconds, make = () => ({})) {for (let t = 0; t < seconds - 1e-9 && g.public.phase !== 'end'; t += 1 / 60) racer.step(g, make(g.public), 1 / 60);}
const go = g => run(g, 3.05, () => ({}));
const place = (c, k, side = 0, speed = 0) => {k = (k + T.n) % T.n; Object.assign(c, {x: T.x[k] + T.nx[k] * side, y: T.y[k] + T.ny[k] * side, angle: Math.atan2(T.ty[k], T.tx[k]), s: k, speed, nextGate: Math.floor(k / (T.n / 4)) + 1});};

test('Bumper Circuit: the circuit is closed, smooth enough for karts and starts on the line', () => {
  assert.ok(T.n > 600 && Math.abs(T.length - T.n * T.step) < 1e-6);
  const tightest = 1 / Math.max(...Array.from(T.curve, Math.abs));
  assert.ok(tightest > RACER_CIRCUIT.half + 20, `no bend tighter than the track is wide (${tightest.toFixed(0)} px)`);
  assert.ok(Math.hypot(T.x[0] - RACER_CIRCUIT.points[0][0], T.y[0] - RACER_CIRCUIT.points[0][1]) < 4, 'the finish line is where the first point says');
  for (let k = 0; k < T.n; k++) {
    assert.ok(T.x[k] - T.half > 20 && T.x[k] + T.half < 1260 && T.y[k] - T.half > 20 && T.y[k] + T.half < 700, 'the whole track is on screen');
    // The infield marquee (eight rows, the finish countdown, the hint and the best lap) stays clear of the floor.
    assert.ok(!(T.x[k] > 430 - T.half && T.x[k] < 850 + T.half && T.y[k] > 156 - T.half && T.y[k] < 492 + T.half));
  }
  const g = racer.create([{id: 'me', name: 'Me'}, ...cpus(7)], 3), s = g.public;
  for (const [i, a] of s.cars.entries()) for (const b of s.cars.slice(i + 1)) assert.ok(Math.hypot(a.x - b.x, a.y - b.y) > 32, 'karts do not touch on the grid');
  assert.ok(s.cars.every(c => c.s > T.n * .9 && c.nextGate === 1 && c.lap === 0));
  assert.ok(JSON.stringify(s).length < 12000, 'the public state stays small');
});

test('Bumper Circuit: GAS held as the lights turn green gives a rocket start; no GAS, no rocket', () => {
  for (const held of [true, false]) {
    const g = racer.create([{id: 'me', name: 'Me'}], 4), c = g.public.cars[0];
    run(g, 3.05, () => ({me: held ? input({}, {7: 1}) : NEUTRAL()}));
    assert.equal(g.public.phase, 'play');
    assert.equal(c.boost > .5, held);
    if (held) {assert.equal(c.notice.text, 'ROCKET START!'); assert.equal(g.secret.feedback.at(-1).cue, 'game.boost');}
  }
});

test('Bumper Circuit: a held drift earns a boost when let go, a longer one a bigger boost', () => {
  for (const [seconds, level, boost, text] of [[.9, 1, .5, 'DRIFT BOOST!'], [1.7, 2, .95, 'BIG DRIFT BOOST!']]) {
    const g = racer.create([{id: 'me', name: 'Me'}], 5), c = g.public.cars[0];
    go(g); place(c, 120, 0, 250);
    run(g, seconds, () => ({me: input({0: .7}, {7: 1, 2: 1})}));
    assert.equal(c.drift, true); assert.equal(c.driftLevel, level);
    assert.ok(Math.abs(c.slip) > .2, 'the kart slides');
    run(g, 1 / 60, () => ({me: input({0: .7}, {7: 1})}));
    assert.equal(c.drift, false); assert.ok(c.boost >= boost - .02);
    assert.equal(c.notice.text, text);
  }
});

test('Bumper Circuit: BOOST spends the meter; slipstreams, laps and arrows fill it or boost at once', () => {
  const g = racer.create([{id: 'me', name: 'Me'}, {id: 'lead', name: 'Lead', bot: true}], 6), [c, lead] = g.public.cars;
  go(g);
  const start = c.charge; place(c, 300, 0, 200);
  run(g, .5, () => ({me: input({}, {7: 1, 0: 1})}));
  assert.ok(c.charge < start - .2 && c.boost > 0);
  // Tuck in behind another kart on a straight.
  c.charge = 0; place(c, 20, 0, 220); place(lead, 37, 0, 225);
  let filled = false;
  run(g, 1.5, s => {if (s.cars[0].notice?.text === 'SLIPSTREAM +BOOST') filled = true; return {me: input({}, {7: 1})};});
  assert.ok(filled && c.charge >= .3);
  // The arrows on the track give an instant boost.
  const pad = RACER_CIRCUIT.pads[0], k = Math.round(pad.s * T.n);
  place(c, k - 6, pad.offset, 200); c.boost = 0;
  run(g, .2, () => ({me: input({}, {7: 1})}));
  assert.ok(c.boost > .5); assert.match(c.notice.text, /BOOST ARROWS/);
});

test('Bumper Circuit: the assist keeps a hands-off kart on the track but never overrules a firm steer', () => {
  const g = racer.create([{id: 'me', name: 'Me'}], 7), c = g.public.cars[0];
  go(g);
  let off = 0;
  run(g, 19, s => {if (s.cars[0].offroad) off += 1 / 60; return {me: input({}, {7: .75})};});
  assert.ok(c.lap >= 1, 'a lap with a straight wheel at three-quarter gas');
  assert.ok(off < 1.5, `rarely off the track (${off.toFixed(1)} s)`);
  place(c, 40, 0, 250);
  run(g, 1.2, () => ({me: input({0: 1}, {7: 1})}));
  assert.ok(c.offroad, 'full lock leaves the track: the player is in charge');
});

test('Bumper Circuit: whoever is behind gets help; RESET puts a kart back on the track for 2 s', () => {
  const g = racer.create([{id: 'a', name: 'A'}, {id: 'b', name: 'B'}], 8), [a, b] = g.public.cars;
  go(g); place(a, 300, 0, 0); place(b, 100, 0, 0);
  run(g, 3, () => ({a: input({}, {7: 1}), b: input({}, {7: 1})}));
  assert.equal(raceOrder(g.public)[0].id, 'a');
  assert.ok(b.charge > a.charge, 'the kart behind gains boost');
  const before = b.penalty; place(b, 200, 90, 50);
  run(g, 1 / 60, () => ({b: input({}, {3: 1})}));
  assert.equal(b.penalty, before + 2); assert.equal(b.speed, 0);
  assert.ok(Math.hypot(b.x - T.x[b.s], b.y - T.y[b.s]) < 1, 'on the centre line');
  assert.equal(b.notice.text, 'BACK ON TRACK +2S');
});

test('Bumper Circuit: CPU drivers race close and pass one another', () => {
  const g = racer.create(cpus(4), 9, {laps: 2}), s = g.public;
  run(g, 60);
  assert.equal(s.phase, 'end');
  const times = s.cars.map(c => c.finished).filter(t => t !== null);
  assert.equal(times.length, 4, 'every CPU finishes');
  assert.ok(Math.max(...times) - Math.min(...times) < 6, 'a close race');
  assert.ok(s.cars.every(c => c.bestLap > 8 && c.bestLap < 16));
});

test('Bumper Circuit: the phone LCD names its own keys and says how to turn tilt on; the BOOST button shows the stored boost', () => {
  const host = new EventEmitter();
  host.players = new Map([['me', {id: 'me', name: 'Me', connected: true, input: NEUTRAL(), source: 'phone'}]]);
  const views = []; host.setView = (id, v) => views.push(v); host.state = () => {}; host.instruments = () => true;
  const g = racer.create([{id: 'me', name: 'Me'}, ...cpus(3)], 10), c = g.public.cars[0], binding = racer.connect(host, g, {autoStart: false});
  try {
    const message = () => racer.view(g, 'me').instruments.lcd.at(-1);
    assert.match(message(), /HOLD GAS AT GREEN/);
    host.emit('status', {playerId: 'me', motion: {tilt: 'off', receiving: false}});
    assert.equal(message(), 'DRAG THE WHEEL');
    host.emit('status', {playerId: 'me', motion: {tilt: 'needs-permission', receiving: false}});
    assert.equal(message(), 'TAP THE WHEEL');
    assert.equal(binding.setMode('me', 'gamepad'), true);
    assert.match(message(), /HOLD R2 AT GREEN/);
    const pad = racer.view(g, 'me');
    assert.equal(pad.hint, racer.definition.instructions.gamepad);
    assert.equal(pad.cockpit, undefined, 'a gamepad has its own keys');
    assert.match(pad.instruments.lcd[1], /^BOOST \[[#-]{12}\]$/);
    c.mode = 'keyboard'; assert.match(message(), /HOLD UP AT GREEN/);
    assert.equal(binding.setMode('cpu0', 'wheel'), false);
    c.mode = 'wheel'; host.emit('status', {playerId: 'me', motion: {tilt: 'on', receiving: true}});
    go(g);
    const v = racer.view(g, 'me');
    validateInstruments(v.instruments);
    assert.match(v.instruments.lcd[0], /^LAP 1\/3 +\d(ST|ND|RD|TH) OF 4$/);
    assert.match(v.instruments.lcd[1], /^BOOST \[[#-]{12}\]$/, 'for phones without the ring; one with the ring leaves this line out');
    assert.deepEqual([v.cockpit.left.label, v.cockpit.right.label], ['DRIFT', 'BOOST']);
    assert.equal(v.instruments.charge['face.south'], Math.round(c.charge * 100) / 100);
    assert.deepEqual(v.faceLabels, {'face.south': 'BOOST', 'face.east': 'BRAKE', 'face.west': 'DRIFT', 'face.north': 'RESET'});
    for (const text of Object.values(racer.definition.instructions)) assert.doesNotMatch(text, /\b[ABXY] (boosts|drifts|brakes)/);
  } finally {binding.close();}
  let drawn = null;
  racer.render({canvas: {}}, g.public, {fx: {draw: layer => {drawn = layer;}}});
  assert.equal(drawn, 'top');
});
