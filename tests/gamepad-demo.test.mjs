import test from 'node:test';
import assert from 'node:assert/strict';
import * as demo from '../examples/games/gamepad-demo.mjs';
import {GAMES, GAME_LIST, createGame, restoreGame} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {privateView} from '../src/instruments.mjs';

const players = Array.from({length: 4}, (_, i) => ({id: `p${i}`, name: `Player ${i + 1}`}));
const pad = (buttons = [], axes = [0, 0, 0, 0]) => {const input = NEUTRAL(); input.axes = axes; for (const i of buttons) input.buttons[i] = 1; return input;};
const run = (g, input = NEUTRAL(), seconds = .1) => {for (let t = 0; t < seconds - 1e-9; t += 1 / 60) demo.step(g, {p0: input}, Math.min(1 / 60, seconds - t));};
const json = g => JSON.parse(JSON.stringify(g));

test('the four demos lead the catalogue; Gamepad supports 1–4 players and works from the first tick', () => {
  assert.deepEqual(GAME_LIST.map(d => d.id), ['racket-demo', 'gamepad-demo', 'shooter-demo', 'plane-demo', 'car-demo', 'run-and-gun-demo', 'bumper-circuit', 'sky-slalom', 'orbit-crew', 'midnight-table', 'ink-heist', 'signal-vault', 'rally-court']);
  assert.equal(GAMES['gamepad-demo'], demo);
  for (const count of [1, 2, 3, 4]) {
    const {state: g} = createGame('gamepad-demo', players.slice(0, count), 23);
    assert.equal(g.public.actors.length, count); assert.equal(g.public.phase, 'play');
    const x = g.public.actors[0].x; run(g, pad([], [1, 0, 0, 0]), 1 / 60); assert.ok(g.public.actors[0].x > x);
    assert.deepEqual(json(g), json((() => {const copy = demo.create(players.slice(0, count), 23); run(copy, pad([], [1, 0, 0, 0]), 1 / 60); return copy;})()));
  }
  assert.throws(() => createGame('gamepad-demo', [], 1)); assert.throws(() => createGame('gamepad-demo', [...players, {id: 'extra'}], 1));
});

test('all directions, both sticks and analog trigger values are visible and release to zero', () => {
  const g = demo.create(players, 3), p = g.public.actors[0];
  for (const [button, axis, sign] of [[12, 'z', -1], [13, 'z', 1], [14, 'x', -1], [15, 'x', 1]]) {
    const before = p[axis]; run(g, pad([button])); assert.ok((p[axis] - before) * sign > 0); assert.equal(p.input.buttons[button], 1); run(g);
  }
  const analog = pad([], [.35, -.6, .8, -.4]); analog.buttons[6] = .27; analog.buttons[7] = .83;
  run(g, analog); assert.deepEqual(p.input, analog); assert.equal(p.aim, Math.atan2(.8, -.4));
  const lcd = demo.view(g, p.id).instruments.lcd; assert.match(lcd[1], /L2 27% +R2 83%/);
  run(g); assert.deepEqual(p.input, NEUTRAL()); assert.equal(p.aimX, 0); assert.equal(p.aimY, 0);
  assert.ok(p.tested.slice(12).every(Boolean)); assert.ok(p.tested[6] && p.tested[7]);
});

test('jump, dash, colour, confetti, spin, bubbles, squish and wave have separate effects', () => {
  const g = demo.create(players, 3), p = g.public.actors[0];
  run(g, pad([0])); assert.ok(p.y > 0); run(g, NEUTRAL(), 1); assert.equal(p.y, 0);
  const z = p.z; run(g, pad([1])); assert.ok(p.z > z + 1); run(g, NEUTRAL(), .8);
  const colour = p.colour; run(g, pad([2]), .5); assert.equal(p.colour, (colour + 1) % demo.COLOURS.length, 'holding does not repeat'); run(g);
  run(g, pad([3])); assert.ok(g.public.effects.some(e => e.type === 'confetti' && e.count > 20 && Number.isFinite(e.dir))); run(g);
  run(g, pad([4])); assert.ok(p.spin > 0); run(g);
  run(g, pad([5])); assert.ok(g.public.effects.some(e => e.type === 'bubble')); run(g);
  run(g, pad([10])); assert.ok(p.squish > 0); run(g);
  run(g, pad([11])); assert.ok(p.wave > 0);
  assert.ok(g.secret.feedback.some(e => e.cue && e.rumble));
  assert.equal(g.public.actors[1].score, 0); assert.equal(g.public.actors[1].colour, 1);
});

test('pause freezes only that character while the raw controller remains live; SELECT returns home', () => {
  const g = demo.create(players, 4), p = g.public.actors[0];
  run(g, pad([], [1, 0, 0, 0]), .5); run(g, pad([8])); assert.equal(p.x, -2); assert.equal(p.z, 1.4); run(g);
  run(g, pad([9])); const x = p.x; assert.equal(p.paused, true);
  demo.step(g, {p0: pad([3, 7], [1, 0, 0, 0]), p1: pad([], [1, 0, 0, 0])}, .1);
  assert.equal(p.x, x); assert.equal(p.input.buttons[7], 1); assert.ok(g.public.actors[1].x > 2);
  run(g); run(g, pad([9])); assert.equal(p.paused, false);
});

test('island edges, connection events, validation and restored held buttons behave correctly', () => {
  const g = demo.create(players, 2), p = g.public.actors[0];
  run(g, pad([], [1, 1, 0, 0]), 8); assert.ok(Math.hypot(p.x / 8.3, p.z / 6.2) <= 1 + 1e-9);
  assert.equal(demo.event(g, 'nobody', 'connection', {connected: false}), false);
  assert.equal(demo.event(g, p.id, 'connection', {connected: false}), true); const x = p.x;
  run(g, pad([0, 1], [1, 0, 0, 0])); assert.equal(p.x, x); assert.deepEqual(p.input, NEUTRAL());
  demo.event(g, p.id, 'connection', {connected: true}); run(g, pad([2]));
  const saved = json(g), restored = restoreGame('gamepad-demo', saved).state;
  run(g, pad([2])); run(restored, pad([2])); assert.deepEqual(json(restored), json(g));
  const before = json(g); for (const dt of [0, -1, NaN, Infinity]) demo.step(g, {}, dt); assert.deepEqual(json(g), before);
  run(g, {axes: [NaN, Infinity, 3, -3], buttons: [-2, Infinity, .5]}); assert.ok(p.input.axes.every(Number.isFinite)); assert.equal(p.input.axes[2], 1);
  assert.equal(demo.event(g, p.id, 'cheat', {}), false); assert.equal(demo.event(g, p.id, 'retire'), true); run(g, pad([0])); assert.equal(p.retired, true);
});

test('every control counts once; trying all of them lights the whole controller and celebrates', () => {
  const g = demo.create(players.slice(0, 1), 8), p = g.public.actors[0];
  assert.equal(demo.controlCount(p), 18); assert.equal(demo.triedCount(p), 0);
  run(g, pad([], [.5, 0, 0, 0])); assert.equal(demo.triedCount(p), 1, 'a stick counts once it moves');
  run(g, pad([], [0, .5, 0, 0])); assert.equal(demo.triedCount(p), 1, 'the other axis is the same stick');
  for (const b of [0, 1, 2, 3, 4, 5, 6, 7, 8, 10, 11, 12, 13, 14, 15]) {run(g, pad([b])); run(g);}
  run(g, pad([], [0, 0, .7, 0])); assert.equal(demo.triedCount(p), 17); assert.equal(p.complete, false);
  run(g, pad([9])); assert.equal(demo.triedCount(p), 18); assert.equal(p.complete, true);
  assert.ok(g.public.effects.some(e => e.type === 'complete' && e.playerId === p.id));
  assert.ok(g.secret.feedback.some(e => e.cue === 'game.win' && e.playerId === p.id));
  assert.match(demo.view(g, p.id).instruments.lcd[0], /^TRIED 18\/18/);
  const keys = demo.create([{id: 'keyboard', name: 'Keys', source: 'keyboard'}], 1).public.actors[0];
  assert.equal(demo.controlCount(keys), 12);
});

test('the beach ball: running pushes it, a dash kicks it, and an arch scores for the last kicker', () => {
  const g = demo.create(players.slice(0, 2), 9), s = g.public, p = s.actors[0], b = s.ball;
  Object.assign(p, {x: b.x, z: b.z + 1.2});
  run(g, pad([], [0, -1, 0, 0]), .4); assert.ok(b.vz < -1, 'running into the ball pushes it'); assert.equal(b.touch, p.id);
  const goal = demo.GOALS[1];
  Object.assign(b, {x: goal.x, z: goal.z + 1.6, vx: 0, vz: 0, vy: 0, y: 0}); Object.assign(p, {x: goal.x, z: goal.z + 2.4, heading: Math.PI, dash: 0, dashWait: 0, y: 0, vy: 0});
  run(g, pad([1], [0, -1, 0, 0]), .02); run(g, pad([], [0, -1, 0, 0]), .6);
  assert.equal(p.score, 1, 'a dash through the arch scores'); assert.ok(s.effects.some(e => e.type === 'goal'));
  assert.ok(g.secret.feedback.some(e => e.cue === 'game.win' && e.playerId === p.id));
  assert.ok(b.resetAt > s.time); run(g, NEUTRAL(), 1.6); assert.equal(b.resetAt, 0); assert.ok(Math.hypot(b.x - demo.BALL.home[0], b.z - demo.BALL.home[1]) < 1.5, 'the ball comes back to the middle');
  Object.assign(b, {x: 0, z: 5.2, vx: 0, vz: 6, vy: 0, y: 0}); run(g, NEUTRAL(), .6); assert.ok(b.vz < 0, 'the rim bounces it back'); assert.ok(Math.hypot(b.x / 7.5, b.z / 5.4) <= 1 + 1e-6);
});

test('double jump, jets that float higher the harder both triggers are pressed, and dash bumps', () => {
  const g = demo.create(players.slice(0, 2), 10), [p, q] = g.public.actors;
  run(g, pad([0]), .1); run(g, NEUTRAL(), .1); const single = p.vy; run(g, pad([0]), .05);
  assert.equal(p.jumps, 2); assert.ok(p.vy > single, 'the second press jumps again in the air'); run(g, NEUTRAL(), 1.5); assert.equal(p.y, 0); assert.equal(p.jumps, 0);
  const half = pad(); half.buttons[6] = half.buttons[7] = .5; run(g, half, 1.5); const low = p.y;
  run(g, pad([6, 7]), 1.5); const high = p.y;
  assert.ok(low > .6 && high > low + .6, `${low} then ${high}`); run(g, NEUTRAL(), 1.5); assert.equal(p.y, 0);
  Object.assign(p, {x: 0, z: 0}); Object.assign(q, {x: 0, z: -.9});
  demo.step(g, {p0: pad([1], [0, -1, 0, 0])}, 1 / 60); run(g, pad([], [0, -1, 0, 0]), .1);
  assert.ok(q.dizzy > 0 || q.kz < -1 || q.z < -1.4, 'a dash bonks the other player'); assert.ok(g.secret.feedback.some(e => e.playerId === 'p1' && e.cue === 'game.hit'));
});

test('phone view uses valid full controls, exact classic labels and bounded readable LCD lines', () => {
  const g = demo.create(players, 5), view = privateView(demo.view(g, 'p0'));
  assert.equal(view.completeControls, true); assert.deepEqual(view.modes, ['gamepad']);
  assert.equal(view.faceLabels['face.south'], 'B'); assert.equal(view.captions['face.south'], 'Jump');
  assert.ok(view.instruments.lcd.every(s => s.length <= 20 && /^[ -~]*$/.test(s)));
  assert.equal(demo.view(g, 'late').kind, 'waiting');
});

test('release L settles spin to the movement heading in eight directions, including after dashes', () => {
  const error = p => Math.abs(Math.atan2(Math.sin(p.spin), Math.cos(p.spin)));
  for (let i = 0; i < 8; i++) {
    const g = demo.create(players.slice(0, 1), 6), p = g.public.actors[0];
    run(g, pad([4]), 2.9);
    assert.ok(Math.abs(p.spin) < Math.PI * 2, 'spin stays within one turn');
    const direction = i * Math.PI / 4, x = Math.sin(direction), z = Math.cos(direction);
    run(g, pad([1], [x, z, 0, 0]), .3);
    assert.ok(error(p) < 3 * Math.PI / 180, `direction ${i} faces its movement after release`);
    assert.ok(Math.abs(Math.atan2(Math.sin(p.heading - direction), Math.cos(p.heading - direction))) < 1e-8);
    run(g, pad([], [x, z, 0, 0]), .1);
    assert.ok(error(p) < 3 * Math.PI / 180, `direction ${i} stays aligned after the dash`);
  }
});

test('the shared scene rolls the beach ball between snapshots and snaps it on a goal reset', () => {
  const ball = (x, z, extra = {}) => ({x, y: .55, z, vx: 0, vy: 0, vz: 0, resetAt: 0, ...extra});
  const A = {id: 'gamepad-demo', ball: ball(0, 0)}, B = {id: 'gamepad-demo', ball: ball(1, -2)};
  const v = demo.interpolate({...A}, A, B, .25);
  assert.ok(Math.abs(v.ball.x - .25) < 1e-12 && Math.abs(v.ball.z + .5) < 1e-12, 'a quarter of the way');
  assert.equal(A.ball.x, 0, 'the older snapshot is left as it was');
  // A goal starts the reset clock, and a jump of 3 m or more is a reset too: both snap.
  assert.equal(demo.interpolate({...A}, A, {...B, ball: ball(1, -2, {resetAt: 9})}, .5).ball.x, 0);
  assert.equal(demo.interpolate({...A}, A, {...B, ball: ball(3, 0)}, .5).ball.x, 0);
  assert.equal(demo.interpolate({...A}, A, {id: 'gamepad-demo'}, .5).ball, A.ball, 'no ball, nothing to blend');
});
