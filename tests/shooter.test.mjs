// Shooter Demo: three shots line the gun up (the middle of the screen, its top left, its bottom
// right), a countdown, then a round of cans and bottles.
import test from 'node:test';
import assert from 'node:assert/strict';
import {GAME_LIST, GAMES, createGame, restoreGame} from '../examples/games/index.mjs';
import {EventEmitter} from 'node:events';
import {definition, RULES, step, event, view, create, connect} from '../examples/games/shooter.mjs';
import {RANGE, CAN, MENU, CRATE, VIEW, project, sizeAt, sight, landing} from '../examples/games/shooter-range.mjs';
import {AIM_TARGETS, multiplyQuaternion, remoteAim} from '../src/remote.mjs';
import {validateRemoteView, validateInstruments} from '../src/protocol.mjs';
const DEG = Math.PI / 180, player = {id: 'p1', name: 'Player'};
const UPRIGHT = [Math.SQRT1_2, 0, 0, Math.SQRT1_2], about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
// A TV 1.2 m wide, 2.5 m away, its middle a little below the hand. `at(u, v)` is the pose of a
// phone held flat like a TV remote whose top edge points at that spot; `gun(u, v)` the pose of
// one held like a gun (on its long edge, screen to the left, top end forward), `upright(u, v)`
// of one held upright, screen to the player, whose back points at it.
const TV = {w: 1.2, h: .675, d: 2.5, y: -.2};
const turned = (yaw, pitch, hold = [0, 0, 0, 1]) => multiplyQuaternion(about([0, 0, 1], -yaw), multiplyQuaternion(about([1, 0, 0], pitch), hold));
const frame = orientation => ({axes: [0, 0, 0, 0], buttons: Array(16).fill(0), motion: {orientation, gyro: [0, 0, 0], accel: [0, 0, 0]}});
const towards = (u, v) => {const x = (u - .5) * TV.w, y = TV.y - (v - .5) * TV.h; return [Math.atan2(x, TV.d), Math.atan2(y, Math.hypot(TV.d, x))];};
const at = (u, v) => frame(turned(...towards(u, v)));
const upright = (u, v) => frame(turned(...towards(u, v), UPRIGHT));
const ON_EDGE = about([0, 1, 0], -Math.PI / 2), gun = (u, v) => frame(turned(...towards(u, v), ON_EDGE));
const press = (input, ...ids) => ({...input, buttons: input.buttons.map((v, i) => ids.includes(i) ? 1 : v)});
const run = (g, input, seconds, dt = 1 / 60) => {for (let t = 0; t < seconds - 1e-9; t += dt) step(g, {p1: input}, dt);};
const tap = (g, input, id = 0) => {step(g, {p1: press(input, id)}, 1 / 60); step(g, {p1: input}, 1 / 60);};
const SPOTS = [[.5, .5], ...AIM_TARGETS];
/** Shoot the three targets with the phone held `as` (at: like a TV remote; upright): a lined-up gun at the start of the countdown. */
function ready(as = at, g = create([player], 5)) {
  SPOTS.forEach(([u, v], i) => {
    assert.equal(g.public.stage, ['centre', 'corner1', 'corner2'][i]);
    run(g, as(u, v), .4); tap(g, as(u, v));
  });
  assert.equal(g.public.stage, 'countdown');
  return g;
}
const aimed = (g, t) => {const [u, v] = project([t.x, t.y, t.z]); return [u, v];};

test('the game is listed third, after Racket Demo and Gamepad Demo, and asks for the Remote with Fire and Calibrate', () => {
  assert.deepEqual(GAME_LIST.slice(0, 3).map(d => d.id), ['racket-demo', 'gamepad-demo', 'shooter-demo']);
  assert.equal(GAMES['shooter-demo'].definition, definition);
  const g = createGame('shooter-demo', [player], 1).state, v = view(g, 'p1');
  assert.equal(v.kind, 'remote'); assert.equal(v.stick, false);
  assert.deepEqual(v.buttons, [{id: 'face.south', label: 'Fire'}, {id: 'face.east', label: 'Calibrate'}]);
  assert.doesNotThrow(() => {validateRemoteView(v); validateInstruments(v.instruments);});
  for (const line of v.instruments.lcd) assert.ok(line.length <= 20 && /^[\x20-\x7e]+$/.test(line), line);
});

test('line-up: a shot at the middle of the screen, one at each corner, then a countdown from 3 before the round', () => {
  const g = create([player], 5), s = g.public;
  assert.equal(s.stage, 'centre'); assert.equal(s.axis, null);
  // Nothing happens by itself, however the phone is held: each step waits for FIRE.
  run(g, at(.5, .5), 2); assert.equal(s.stage, 'centre');
  for (const stage of ['centre', 'corner1', 'corner2']) {const v = view(g, 'p1'); assert.equal(v.autoCentre, undefined, stage); assert.equal(v.centre, undefined, stage);}
  assert.equal(view(g, 'p1').hold, 'point', 'the phone is told it is pointed at the screen, so it does not ask for the upright pose');
  tap(g, at(.5, .5)); assert.equal(s.stage, 'corner1'); assert.equal(s.axis, null, 'the barrel is read from all three shots');
  assert.match(s.action, /top left/);
  // The crosshair is not shown or moved until all three shots are in.
  run(g, at(...AIM_TARGETS[0]), .4); assert.equal(s.calibrated, false);
  tap(g, at(...AIM_TARGETS[0])); assert.equal(s.stage, 'corner2'); assert.match(s.action, /bottom right/);
  run(g, at(...AIM_TARGETS[1]), .4); tap(g, at(...AIM_TARGETS[1]));
  assert.equal(s.stage, 'countdown'); assert.equal(s.calibrated, true); assert.equal(Math.ceil(s.count), 3);
  assert.equal(s.axis, 'top', 'a phone held flat points with its top edge');
  // What the line-up measured: this TV looks 27° wide and 15° tall from 2.5 m.
  // The phone turned 22° to the right and tipped 11° down between the two corner targets, and
  // pointed 5° below level at the first: the TV's middle is a little below the hand.
  assert.deepEqual(Object.fromEntries(Object.entries(s.lineup).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v) : v])),
    {id: 1, axis: 'top', wide: 27, tall: 15, short: '', right: 22, down: 11, level: -5});
  // Now the crosshair is where the phone points, on the screen of this TV.
  for (const [u, v] of [[.5, .5], [.2, .3], [.85, .75]]) {
    run(g, at(u, v), .5);
    assert.ok(Math.abs(s.aim[0] - u) < .004 && Math.abs(s.aim[1] - v) < .004, `aim ${s.aim} for ${[u, v]}`);
  }
  assert.equal(s.stage, 'countdown', 'shots during the countdown do nothing');
  tap(g, at(.5, .5)); assert.equal(s.shots, 0);
  run(g, at(.5, .5), 3); assert.equal(s.stage, 'play');
  assert.deepEqual(s.effects.filter(e => e.type === 'count').map(e => e.n), [3, 2, 1]);
  assert.equal(s.effects.some(e => e.type === 'go'), true);
  assert.equal(s.targets.length, 5, 'five cans stand on the fence'); assert.ok(s.clock > RULES.round - 2.5 && s.clock < RULES.round, 'the minute has only just begun');
});

test('held like a gun (on its long edge, screen to the side) the gun lines up and aims: the top end is the barrel', () => {
  // The hold the first two versions got wrong: on its edge the phone's back points sideways,
  // and read along it the gun does not tip when it aims lower.
  const g = ready(gun), s = g.public;
  assert.equal(s.axis, 'top');
  assert.deepEqual(Object.fromEntries(Object.entries(s.lineup).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v) : v])),
    {id: 1, axis: 'top', wide: 27, tall: 15, short: '', right: 22, down: 11, level: -5});
  for (const [u, v] of [[.5, .5], [.2, .3], [.85, .75], [.5, .1]]) {
    run(g, gun(u, v), .5);
    assert.ok(Math.abs(s.aim[0] - u) < .004 && Math.abs(s.aim[1] - v) < .004, `aim ${s.aim} for ${[u, v]}`);
  }
  // The wrist may roll about the barrel while aiming: nothing moves.
  const rolled = frame(multiplyQuaternion(about([0, 0, 1], -towards(.3, .6)[0]), multiplyQuaternion(about([1, 0, 0], towards(.3, .6)[1]), multiplyQuaternion(about([0, 1, 0], 20 * DEG), ON_EDGE))));
  run(g, rolled, .5); assert.ok(Math.abs(s.aim[0] - .3) < .004 && Math.abs(s.aim[1] - .6) < .004, String(s.aim));
  // The other end forward (the phone turned round in the hand): the bottom edge is the barrel.
  const turnedRound = (u, v) => frame(turned(...towards(u, v), multiplyQuaternion(about([0, 0, 1], Math.PI), about([0, 1, 0], Math.PI / 2))));
  const other = ready(turnedRound);
  assert.equal(other.public.axis, 'bottom');
  run(other, turnedRound(.7, .25), .5); assert.ok(Math.abs(other.public.aim[0] - .7) < .004 && Math.abs(other.public.aim[1] - .25) < .004, String(other.public.aim));
});

test('a phone that turned between the corner targets but hardly tipped still gets a screen of the right shape', () => {
  // What the phone of 13 November reported, read along its back: 33° to the right, 4° down.
  const g = create([player], 5), s = g.public, D = DEG;
  for (const [yaw, pitch] of [[0, 0], [-16 * D, 2 * D], [16 * D, -2 * D]]) {run(g, frame(turned(yaw, pitch)), .4); tap(g, frame(turned(yaw, pitch)));}
  assert.equal(s.stage, 'countdown'); assert.equal(s.lineup.short, 'y');
  assert.ok(Math.abs(s.lineup.wide - 39.4) < .6, String(s.lineup.wide)); assert.ok(Math.abs(s.lineup.tall - 22.8) < .6, `16:9 of that width, not the least 9°: ${s.lineup.tall}`);
});

test('a phone held upright, screen to the player, points with its back and lines up the same way', () => {
  const g = ready(upright), s = g.public;
  assert.equal(s.axis, 'back'); assert.equal(s.lineup.short, '');
  for (const [u, v] of [[.5, .5], [.15, .2], [.9, .8]]) {
    run(g, upright(u, v), .5);
    assert.ok(Math.abs(s.aim[0] - u) < .004 && Math.abs(s.aim[1] - v) < .004, `aim ${s.aim} for ${[u, v]}`);
  }
  // Rolling the phone about the line it points with changes nothing.
  const [yaw, pitch] = towards(.3, .6), rolled = frame(turned(yaw, pitch, multiplyQuaternion(UPRIGHT, about([0, 0, 1], 25 * DEG))));
  assert.ok(Math.abs(remoteAim(rolled, 'back').yaw - yaw) < 1e-9);
  run(g, rolled, .5); assert.ok(Math.abs(s.aim[0] - .3) < .004 && Math.abs(s.aim[1] - .6) < .004, String(s.aim));
});

test('shots that are too close together are never refused: the gun works, at the least size a hand can aim at', () => {
  // A hand that moved sideways instead of turning the phone: three shots within a degree.
  const g = create([player], 5), s = g.public, D = DEG;
  for (const [yaw, pitch] of [[0, 0], [-.4 * D, .2 * D], [.5 * D, -.3 * D]]) {run(g, frame(turned(yaw, pitch)), .4); tap(g, frame(turned(yaw, pitch)));}
  assert.equal(s.stage, 'countdown'); assert.equal(s.calibrated, true);
  // The record keeps what the phone really did (0.9° to the right, half a degree down) beside the least size.
  assert.deepEqual({...s.lineup, id: 0}, {id: 0, axis: 'top', wide: RULES.leastWide, tall: RULES.leastTall, short: 'xy', right: .9, down: .5, level: 0});
  assert.match(s.action, /turning the phone itself/i, 'and the player is told how to aim');
  // The screen is then 16° wide and 9° tall around those shots: half of that to an edge.
  run(g, frame(turned(.03 * D, -.03 * D)), .5); assert.ok(Math.abs(s.aim[0] - .5) < .02 && Math.abs(s.aim[1] - .5) < .02, String(s.aim));
  run(g, frame(turned(4 * D, 0)), .5); assert.ok(Math.abs(s.aim[0] - .75) < .02, 'four degrees to the right is a quarter of the screen: ' + s.aim);
  run(g, frame(turned(0, -2.25 * D)), .5); assert.ok(Math.abs(s.aim[1] - .75) < .02, 'and 2.25° down is a quarter too: ' + s.aim);
  // A second shot on the wrong side of the first (left of it, above it) is the same case: never a mirrored gun.
  const m = create([player], 5);
  for (const [yaw, pitch] of [[0, 0], [8 * D, -5 * D], [-8 * D, 5 * D]]) {run(m, frame(turned(yaw, pitch)), .4); tap(m, frame(turned(yaw, pitch)));}
  assert.equal(m.public.stage, 'countdown'); assert.equal(m.public.lineup.short, 'xy');
  run(m, frame(turned(4 * D, 0)), .5); assert.ok(m.public.aim[0] > .7, 'turning right still moves the crosshair right');
  // Only one axis short: the other keeps what was measured.
  const one = create([player], 5);
  for (const [yaw, pitch] of [[0, 0], [-10 * D, .2 * D], [10 * D, -.2 * D]]) {run(one, frame(turned(yaw, pitch)), .4); tap(one, frame(turned(yaw, pitch)));}
  assert.equal(one.public.lineup.short, 'y'); assert.ok(Math.abs(one.public.lineup.wide - 24.9) < .5, String(one.public.lineup.wide));
});

test('the press itself shakes the phone: each line-up shot is read just before it', () => {
  const g = create([player], 5), s = g.public;
  for (const [u, v] of SPOTS) {
    run(g, at(u, v), .4);
    // The press arrives with the phone already knocked a few degrees off, and stays so while held.
    step(g, {p1: press(at(u + .12, v + .15), 0)}, 1 / 60); step(g, {p1: at(u + .12, v + .15)}, 1 / 60);
  }
  assert.equal(s.stage, 'countdown'); assert.equal(s.lineup.short, '');
  for (const [u, v] of [[.5, .5], [.2, .3], [.85, .75]]) {run(g, at(u, v), .5); assert.ok(Math.abs(s.aim[0] - u) < .004 && Math.abs(s.aim[1] - v) < .004, `aim ${s.aim} for ${[u, v]}`);}
});

test('a shot with the phone turned away from the screen starts the three targets again', () => {
  const g = create([player], 5), s = g.public;
  run(g, at(.5, .5), .4); tap(g, at(.5, .5));
  run(g, frame(turned(-95 * DEG, 0)), .4); tap(g, frame(turned(-95 * DEG, 0)));
  run(g, at(...AIM_TARGETS[1]), .4); tap(g, at(...AIM_TARGETS[1]));
  assert.equal(s.stage, 'centre'); assert.equal(s.calibrated, false); assert.match(s.action, /Face the screen/);
  assert.equal(ready(at, g).public.calibrated, true, 'and the next three shots line it up');
});

test('the crosshair never leaves the screen', () => {
  const g = ready(), s = g.public;
  run(g, at(1.6, -.4), .5);
  assert.deepEqual(s.aim, [1 - RULES.edge, RULES.edge]);
  run(g, at(-2, 3), .5);
  assert.deepEqual(s.aim, [RULES.edge, 1 - RULES.edge]);
});

test('a can shot off the fence can be hit again in the air for more; six shots, then a reload', () => {
  const g = ready(), s = g.public;
  run(g, at(.5, .5), 3.2);
  const can = s.targets[2], [u, v] = aimed(g, can);
  run(g, at(u, v), .4); tap(g, at(u, v));
  assert.equal(can.phase, 'air'); assert.equal(s.score, 10); assert.equal(s.ammo, RULES.shots - 1);
  assert.ok(can.vy > 3, 'it jumps');
  // Follow it and hit it twice more while it is up.
  for (const expected of [30, 60]) {
    for (let i = 0; i < 20; i++) {const [cu, cv] = aimed(g, can); step(g, {p1: at(cu, cv)}, 1 / 60);}
    const [cu, cv] = aimed(g, can); tap(g, at(cu, cv));
    assert.equal(s.score, expected);
  }
  assert.equal(can.hits, 3); assert.equal(s.streak, 3);
  // The other three shots miss into the sky; the sixth empties the gun.
  run(g, at(.5, .08), .3);
  for (let i = 0; i < 3; i++) {tap(g, at(.5, .08)); run(g, at(.5, .08), RULES.between);}
  assert.equal(s.shots, 6); assert.equal(s.ammo, 0); assert.ok(s.reload > 0);
  tap(g, at(.5, .08)); assert.equal(s.shots, 6, 'an empty gun does not fire');
  assert.equal(s.effects.at(-1).type, 'dry');
  run(g, at(.5, .08), RULES.reload + .05); assert.equal(s.ammo, RULES.shots);
  // A flick of the phone upward reloads at once.
  tap(g, at(.5, .08)); assert.equal(s.ammo, RULES.shots - 1);
  assert.equal(event(g, 'p1', 'flick', {dir: 'up', power: .5, t: 10}), true);
  run(g, at(.5, .08), RULES.quickReload + .05); assert.equal(s.ammo, RULES.shots);
});

test('the shot assist forgives a near miss, only a little; with it off the same shot misses', () => {
  for (const assist of [true, false]) {
    const g = ready(), s = g.public; s.assist = assist;
    run(g, at(.5, .5), 3.2);
    const can = s.targets[1], [u, v, depth] = project([can.x, can.y, can.z]);
    const half = sizeAt(CAN.radius * 1.15, depth) / VIEW.aspect, near = u + half + RULES.assist * .7 / VIEW.aspect, far = u + half + RULES.assist * 2.5 / VIEW.aspect;
    run(g, at(far, v), .4); tap(g, at(far, v)); assert.equal(s.hits, 0, 'well outside the can is a miss either way');
    run(g, at(near, v), .4); tap(g, at(near, v)); assert.equal(s.hits, assist ? 1 : 0);
    run(g, at(u, v), .4);
    if (!assist) {tap(g, at(u, v)); assert.equal(s.hits, 1, 'on the can is a hit without help');}
  }
});

test('a can in flight gets more help than a standing one, in place and in time', () => {
  // The same near miss, one can's width beside a can: a miss at a standing can, a hit in flight.
  for (const assist of [true, false]) {
    const g = ready(), s = g.public; s.assist = assist;
    run(g, at(.5, .5), 3.2);
    const can = s.targets[2], [u0, v0] = aimed(g, can);
    run(g, at(u0, v0), .4); tap(g, at(u0, v0)); assert.equal(can.phase, 'air');
    for (let i = 0; i < 14; i++) {const [cu, cv] = aimed(g, can); step(g, {p1: at(cu, cv)}, 1 / 60);}
    // Beside it by its half width and .04 of the screen's height more.
    const [cu, cv, depth] = project([can.x, can.y, can.z]), half = sizeAt(.15, depth) / VIEW.aspect, off = cu + half + .04 / VIEW.aspect;
    assert.ok(.04 > RULES.assist * 2 && .04 < RULES.assistAir + .024, 'more than a standing can forgives, within what a flying one does');
    const before = s.hits;
    // (A shot is judged where the gun pointed 70 ms before the key: follow beside the can for longer than that.)
    for (let i = 0; i < 12; i++) {const [x, y] = aimed(g, can); const d = project([can.x, can.y, can.z])[2]; step(g, {p1: at(x + sizeAt(.15, d) / VIEW.aspect + .04 / VIEW.aspect, y)}, 1 / 60);}
    {const [x, y] = aimed(g, can), d = project([can.x, can.y, can.z])[2]; tap(g, at(x + sizeAt(.15, d) / VIEW.aspect + .04 / VIEW.aspect, y));}
    assert.equal(s.hits - before, assist ? 1 : 0, assist ? 'the assist reaches a can in flight' : 'without the assist it is a miss');
  }
});

test('the gun is heard and felt in the hand: a shot, a tick for each chamber as it reloads, a clack, and a click of its own when empty', () => {
  const g = ready(), s = g.public, entries = [], cues = () => {const list = g.secret.feedback.splice(0); entries.push(...list); return list.map(f => f.cue);};
  run(g, at(.5, .08), 3.3); cues();
  for (let i = 0; i < RULES.shots; i++) {tap(g, at(.5, .08)); run(g, at(.5, .08), RULES.between);}
  assert.equal(s.ammo, 0); assert.deepEqual(cues().filter(c => c === 'game.hit').length, RULES.shots, 'six shots');
  // Firing while it reloads: the empty click, never the shot's cue.
  tap(g, at(.5, .08)); assert.deepEqual(cues().filter(c => c !== 'game.dial'), ['ui.cancel']);
  run(g, at(.5, .08), RULES.reload + .05);
  const reload = cues();
  assert.equal(reload.at(-1), 'game.unlock', 'the cylinder closes'); assert.ok(reload.filter(c => c === 'game.dial').length >= 3, `ticks while it fills: ${reload}`);
  assert.equal(s.ammo, RULES.shots);
  // A quick reload ticks less and closes the same way.
  tap(g, at(.5, .08)); cues();
  event(g, 'p1', 'flick', {dir: 'up', power: .5, t: 10}); run(g, at(.5, .08), RULES.quickReload + .05);
  const quick = cues(); assert.equal(quick.at(-1), 'game.unlock'); assert.ok(quick.filter(c => c === 'game.dial').length <= 3, String(quick));
  // The chambers' ticks are sound only, so the phone does not buzz all through a reload; the clack is felt.
  const ticks = entries.filter(f => f.cue === 'game.dial');
  assert.ok(ticks.length > 0 && ticks.every(f => f.silent === true && f.rumble === null), 'ticks carry no vibration');
  assert.ok(entries.filter(f => f.cue === 'game.unlock').every(f => f.rumble && !f.silent), 'the clack still buzzes');
});

test('a shaking hand hits what the crosshair showed: a shot is judged by the aim over the 0.1 s before FIRE', () => {
  // The gun points at the can on average but twitches 4% of the screen to either side every frame.
  const shoot = shake => {
    const g = ready(), s = g.public;
    run(g, at(.5, .5), 3.2);
    const [u, v] = aimed(g, s.targets[2]);
    for (let i = 0; i < 40; i++) step(g, {p1: at(u + (i % 2 ? shake : -shake), v)}, 1 / 60);
    step(g, {p1: press(at(u + shake, v), 0)}, 1 / 60);
    return s.hits;
  };
  assert.equal(shoot(0), 1, 'a steady hand on the can');
  assert.equal(shoot(.04), 1, 'a hand twitching 4% either side, centred on the can');
  // A gun held still 4% to one side misses, so the twitches above were not forgiven by the assist.
  const g = ready(), s = g.public;
  run(g, at(.5, .5), 3.2);
  const [u, v] = aimed(g, s.targets[2]);
  run(g, at(u + .04, v), .7); tap(g, at(u + .04, v));
  assert.equal(s.hits, 0, 'still 4% to the side');
});

test('a tap that shakes the phone still hits what the gun pointed at just before', () => {
  const g = ready(), s = g.public;
  run(g, at(.5, .5), 3.2);
  const [u, v] = aimed(g, s.targets[3]);
  run(g, at(u, v), .5);
  // The press arrives with the phone already knocked a few degrees off.
  step(g, {p1: press(at(u + .08, v + .1), 0)}, 1 / 60);
  assert.equal(s.hits, 1);
});

test('CALIBRATE pauses the round for the whole line-up and counts down from 3 before it goes on', () => {
  const g = ready(), s = g.public;
  run(g, at(.5, .5), 3.2); run(g, at(.5, .5), 4);
  const clock = s.clock, score = s.score, cans = JSON.stringify(s.targets);
  tap(g, at(.5, .5), 1);
  assert.equal(s.stage, 'centre'); assert.equal(s.after, 'resume');
  // The round waits, however long the three shots take.
  run(g, at(.3, .3), 2); assert.equal(s.stage, 'centre'); assert.equal(s.clock, clock);
  ready(at, g);
  assert.equal(s.stage, 'countdown'); assert.equal(Math.ceil(s.count), 3); assert.equal(s.lineup.id, 2, 'a second line-up');
  assert.equal(s.clock, clock, 'the clock stood still'); assert.equal(JSON.stringify(s.targets), cans, 'and so did the cans'); assert.equal(s.score, score);
  run(g, at(.5, .5), 3.05); assert.equal(s.stage, 'play'); assert.ok(s.clock < clock && s.clock > clock - .2);
});

test('time up: the results, a star to shoot for the next round, and a plate that turns the assist off', () => {
  const g = ready(), s = g.public;
  run(g, at(.5, .5), 3.2);
  const [u, v] = aimed(g, s.targets[0]); run(g, at(u, v), .3); tap(g, at(u, v));
  run(g, at(.5, .1), RULES.round);
  assert.equal(s.stage, 'over'); assert.equal(s.best, 10); assert.equal(s.effects.some(e => e.type === 'over' && e.record), true);
  assert.deepEqual(view(g, 'p1').instruments.lcd, ['TIME UP', 'SCORE 10', 'BEST 10']);
  run(g, at(MENU.assist.u, MENU.assist.v), .4); tap(g, at(MENU.assist.u, MENU.assist.v));
  assert.equal(s.assist, false);
  run(g, at(MENU.star.u, MENU.star.v), .4); tap(g, at(MENU.star.u, MENU.star.v));
  assert.equal(s.stage, 'countdown'); assert.equal(s.after, 'round');
  run(g, at(.5, .5), 3.1);
  assert.equal(s.stage, 'play'); assert.equal(s.score, 0); assert.equal(s.best, 10); assert.equal(s.round, 2); assert.equal(s.assist, false);
});

test('rows of cans, cans thrown from behind the fence, then bottles', () => {
  const g = ready(), s = g.public; s.assist = true;
  run(g, at(.5, .5), 3.2);
  const clear = () => {
    for (let guard = 0; guard < 40 && s.targets.some(t => ['rise', 'rest'].includes(t.phase)); guard++) {
      const t = s.targets.find(t => t.phase === 'rest'); if (!t) {run(g, at(.5, .05), .1); continue;}
      const [u, v] = aimed(g, t); run(g, at(u, v), .25); tap(g, at(u, v)); run(g, at(u, v), RULES.between);
      if (s.reload > 0) run(g, at(u, v), RULES.reload + .05);
    }
  };
  clear(); assert.equal(s.score, 50);
  run(g, at(.5, .05), 4);
  assert.ok(s.effects.some(e => e.type === 'toss'), 'cans are thrown'); assert.equal(s.wave, 2);
  run(g, at(.5, .05), 5);
  assert.deepEqual(s.targets.filter(t => t.phase === 'rest').map(t => t.type), ['bottle', 'bottle', 'can', 'bottle', 'bottle']);
  const bottle = s.targets.find(t => t.type === 'bottle'), [u, v] = aimed(g, bottle), before = s.score;
  run(g, at(u, v), .3); tap(g, at(u, v));
  assert.equal(s.score, before + 15); assert.equal(s.targets.includes(bottle), false, 'a bottle breaks at once');
  assert.equal(s.effects.some(e => e.type === 'bottle'), true);
});

test('without motion the aim glass and FIRE play the game; a gamepad needs no line-up and pauses with START', () => {
  const touch = create([player], 5), t = touch.public;
  const glass = (x, y, ...ids) => ({axes: [0, 0, x, y], buttons: Array.from({length: 16}, (_, i) => ids.includes(i) ? 1 : 0)});
  run(touch, glass(0, 0), .5); assert.equal(t.stage, 'centre');
  step(touch, {p1: glass(0, 0, 0)}, 1 / 60); assert.equal(t.stage, 'countdown');
  run(touch, glass(.5, -.5), 3.2); assert.equal(t.stage, 'play');
  assert.ok(Math.abs(t.aim[0] - .7425) < 1e-6 && Math.abs(t.aim[1] - .2575) < 1e-6);
  const pad = create([{...player, source: 'gamepad'}], 5, {mode: 'gamepad'}), s = pad.public;
  assert.equal(s.stage, 'countdown'); assert.equal(view(pad, 'p1').kind, 'gamepad'); assert.doesNotThrow(() => validateInstruments(view(pad, 'p1').instruments));
  const stick = (x, y, ...ids) => ({axes: [x, y, 0, 0], buttons: Array.from({length: 16}, (_, i) => ids.includes(i) ? 1 : 0)});
  run(pad, stick(0, 0), 3.2); assert.equal(s.stage, 'play');
  run(pad, stick(1, 0), .5); assert.ok(s.aim[0] > .75 && s.aim[1] === .5);
  step(pad, {p1: stick(0, 0, 2)}, 1 / 60); assert.deepEqual(s.aim, [.5, .5]);
  step(pad, {p1: stick(0, 0, 9)}, 1 / 60); step(pad, {p1: stick(0, 0)}, 1 / 60); assert.equal(s.stage, 'paused');
  const clock = s.clock; run(pad, stick(0, 0), 1); assert.equal(s.clock, clock);
  step(pad, {p1: stick(0, 0, 9)}, 1 / 60); assert.equal(s.stage, 'countdown'); assert.equal(s.after, 'resume');
  run(pad, stick(0, 0), 3.1); assert.equal(s.stage, 'play');
});

test('CENTER lines the gun up again from that press: the round waits, the middle is taken, two corner shots, a count from 3', () => {
  const g = ready(gun), s = g.public;
  run(g, gun(.5, .5), 3.2); assert.equal(s.stage, 'play');
  const clock = s.clock;
  // The player moved closer and to one side: the same TV is now 1.6 m away, and the phone turns
  // its whole frame by 30° with the key.
  const near = (u, v) => {
    const x = (u - .5) * TV.w, y = -.1 - (v - .5) * TV.h, yaw = Math.atan2(x, 1.6), pitch = Math.atan2(y, Math.hypot(1.6, x));
    return frame(multiplyQuaternion(about([0, 0, 1], 30 * DEG), turned(yaw, pitch, ON_EDGE)));
  };
  assert.equal(event(g, 'p1', 'remote-center', {t: 100}), true);
  assert.equal(s.stage, 'centre'); assert.equal(s.after, 'resume', 'the round waits');
  run(g, near(.5, .5), .2); assert.equal(s.stage, 'centre', 'the middle is read a moment after the key, from poses in the new frame');
  tap(g, near(.5, .5)); assert.equal(s.stage, 'centre', 'a FIRE in that moment is not a shot');
  run(g, near(.5, .5), .15); assert.equal(s.stage, 'corner1'); assert.match(s.action, /top left/);
  run(g, near(...AIM_TARGETS[0]), .4); tap(g, near(...AIM_TARGETS[0]));
  run(g, near(...AIM_TARGETS[1]), .4); tap(g, near(...AIM_TARGETS[1]));
  assert.equal(s.stage, 'countdown'); assert.equal(s.clock, clock, 'the clock stood still'); assert.equal(s.lineup.id, 2);
  // From 1.6 m the screen looks 41° wide, and the crosshair is where the gun points from there.
  assert.ok(Math.abs(s.lineup.wide - 41) < 1.5, String(s.lineup.wide)); assert.equal(s.axis, 'top');
  run(g, near(.2, .8), .5);
  assert.ok(Math.abs(s.aim[0] - .2) < .004 && Math.abs(s.aim[1] - .8) < .004, String(s.aim));
  run(g, near(.5, .5), 3.2); assert.equal(s.stage, 'play');
  // CENTER during the three targets starts them again from the new middle.
  event(g, 'p1', 'remote-center', {t: 200}); run(g, near(.5, .5), .4); assert.equal(s.stage, 'corner1');
  run(g, near(...AIM_TARGETS[0]), .4); tap(g, near(...AIM_TARGETS[0])); assert.equal(s.stage, 'corner2');
  event(g, 'p1', 'remote-center', {t: 300}); assert.equal(s.stage, 'centre');
  run(g, near(.5, .5), .4); assert.equal(s.stage, 'corner1');
  // Without motion CENTER only puts the dragged crosshair back in the middle.
  const touch = create([player], 5);
  step(touch, {p1: frame(null)}, 1 / 60);
  assert.equal(event(touch, 'p1', 'remote-center', {t: 5}), true); assert.equal(touch.public.stage, 'centre'); assert.equal(touch.secret.centreAt, null);
});

test('a round in play survives a JSON round trip and goes on the same', () => {
  const g = ready(); run(g, at(.5, .5), 3.2);
  const [u, v] = aimed(g, g.public.targets[2]); run(g, at(u, v), .3); tap(g, at(u, v));
  const copy = restoreGame('shooter-demo', JSON.parse(JSON.stringify(g))).state;
  for (const game of [g, copy]) {run(game, at(.4, .3), 1.5); tap(game, at(.4, .3)); run(game, at(.6, .6), 2);}
  assert.deepEqual(JSON.parse(JSON.stringify(copy.public)), JSON.parse(JSON.stringify(g.public)));
});

test('what a shot that hits nothing lands on', () => {
  const [u, v] = project([.4, RANGE.plank.y - .03, RANGE.plank.z + RANGE.plank.depth / 2]);
  assert.equal(landing(u, v).surface, 'wood');
  assert.equal(landing(.5, .97).surface, 'ground'); assert.equal(landing(.5, .02).surface, 'sky');
  const line = sight(.5, .5); assert.ok(Math.abs(Math.hypot(...line.along) - 1) < 1e-12);
});

test('the crate at the bottom left gives a gatling gun: held down, 200 rounds that scatter, then a reload', () => {
  const g = ready(), s = g.public, G = RULES.gatling;
  run(g, at(.5, .5), 3.2); assert.equal(s.gun, 'revolver'); assert.equal(s.crate, true);
  const [cu, cv] = project([CRATE.x, CRATE.y, CRATE.z]);
  assert.ok(cu > .03 && cu < .2 && cv > .75 && cv < .9, `the crate is at the bottom left of the picture: ${cu}, ${cv}`);
  run(g, at(cu, cv), .4); tap(g, at(cu, cv));
  assert.equal(s.gun, 'gatling'); assert.equal(s.crate, false); assert.equal(s.ammo, G.shots); assert.equal(s.reload, 0);
  assert.equal(s.effects.some(e => e.type === 'gatling'), true); assert.match(s.action, /Gatling gun! Hold FIRE: 200 shots/);
  assert.equal(view(g, 'p1').instruments.lcd[1], 'GATLING 200');
  // Held down on a can: the barrels spin up, then 14 rounds a second. They scatter around the
  // crosshair and every fifth is a tracer.
  const can = s.targets[2], [u, v] = aimed(g, can), before = s.shots, hits = s.hits;
  run(g, at(u, v), .3); run(g, press(at(u, v), 0), 1);
  const fired = s.shots - before; assert.ok(fired >= 11 && fired <= 14, `${fired} rounds in the first second`);
  const marks = s.effects.filter(e => e.type === 'shot' && e.gat);
  assert.ok(new Set(marks.map(e => e.u.toFixed(4) + e.v.toFixed(4))).size >= marks.length - 1, 'no two rounds land on the same spot');
  assert.ok(marks.every(e => Math.hypot((e.u - u) * VIEW.aspect, e.v - v) <= G.spread + G.heat + G.climb + 1e-9), 'all within the scatter');
  assert.ok(marks.some(e => e.tracer) && marks.some(e => !e.tracer)); assert.ok(s.hits > hits, 'the can is hit'); assert.ok(s.heat > .7, String(s.heat));
  // Let go: it stops at once and cools.
  const stopped = s.shots; run(g, at(.5, .08), .7); assert.equal(s.shots, stopped); assert.ok(s.heat < .05, String(s.heat));
  // One can takes a round at most every tenth of a second, however many arrive.
  assert.ok(s.targets.every(t => t.hits <= 12), 'no can was hit by every round');
  // The whole belt, then a reload of 1.6 seconds, and 200 again. An empty gatling clicks.
  for (let i = 0; i < 60 * 20 && s.ammo > 0; i++) step(g, {p1: press(at(.5, .08), 0)}, 1 / 60);
  assert.equal(s.ammo, 0); assert.equal(s.reloadTime, G.reload); assert.ok(s.reload > 0); assert.equal(s.shots - before, G.shots);
  run(g, at(.5, .08), .1); tap(g, at(.5, .08)); assert.equal(s.effects.at(-1).type, 'dry');
  run(g, at(.5, .08), G.reload); assert.equal(s.ammo, G.shots); assert.equal(s.gun, 'gatling');
  // A round in play with the gatling survives a JSON round trip.
  const copy = restoreGame('shooter-demo', JSON.parse(JSON.stringify(g))).state;
  for (const game of [g, copy]) run(game, press(at(.4, .3), 0), .5);
  assert.deepEqual(copy.public, s);
  // Time up: the next round starts with the six-shooter and a new crate.
  run(g, at(.5, .08), RULES.round); assert.equal(s.stage, 'over'); assert.equal(s.gun, 'revolver'); assert.equal(s.ammo, RULES.shots);
  run(g, at(MENU.star.u, MENU.star.v), .4); tap(g, at(MENU.star.u, MENU.star.v)); run(g, at(.5, .5), 3.2);
  assert.equal(s.stage, 'play'); assert.equal(s.crate, true); assert.equal(s.gun, 'revolver');
});

test('every sample the phone sends moves the crosshair, and a shot is judged at the moment its key went down', () => {
  // A host that passes every phone sample on with its time, as the real one does: 100 samples a
  // second from the phone, 30 steps a second of the game, started at four different offsets.
  const outcomes = [];
  for (const offset of [0, 9, 18, 27]) {
    const emitter = new EventEmitter(), host = {players: new Map([['p1', {id: 'p1', connected: true}]]), on(type, fn) {emitter.on(type, fn); return () => emitter.off(type, fn);}, view() {}, state() {}, stopFeedback() {}};
    const g = create([player], 5), s = g.public, binding = connect(host, g, {autoStart: false});
    let ms = 1000 + offset, nextStep = 1000, pose = gun(.5, .5), key = 0;
    const send = () => emitter.emit('input', {playerId: 'p1', time: ms, input: {...pose, buttons: pose.buttons.map((v, i) => i === 0 ? key : v)}});
    // Time passes: a sample every 10 ms, a step of the game every 33.3 ms.
    const pass = (millis, each = () => {}) => {for (const end = ms + millis; ms < end; ms += 10) {each(ms); send(); while (nextStep <= ms) {binding.tick(1 / 30); nextStep += 1000 / 30;}}};
    const shoot = (u, v) => {pose = gun(u, v); pass(300); key = 1; pass(60); key = 0; pass(60);};
    shoot(.5, .5); shoot(...AIM_TARGETS[0]); shoot(...AIM_TARGETS[1]);
    assert.equal(s.stage, 'countdown', `offset ${offset}`); assert.equal(s.axis, 'top'); assert.equal(s.lineup.short, '');
    pose = gun(.5, .3); pass(3600); assert.equal(s.stage, 'play');
    // The picture gets the phone's pose and its turning: sweeping right at 30° a second.
    const sweep = start => t => {const yaw = (-6 + (t - start) * .03) * DEG; pose = frame(turned(yaw, towards(.5, .42)[1], ON_EDGE));};
    let began = ms; pass(200, sweep(began));
    assert.ok(Math.abs(s.drawPose.omega[2] + 30 * DEG) < 2 * DEG, `turning ${(s.drawPose.omega[2] / DEG).toFixed(1)}° a second about the upright axis`);
    assert.ok(Math.hypot(s.drawPose.omega[0], s.drawPose.omega[1]) < 2 * DEG);
    // Sweep across the middle can and press FIRE: the key goes down 70 ms after the gun crossed
    // the can's middle, as a player presses when they see the crosshair on it.
    const can = s.targets[2], [cu, cv] = project([can.x, can.y, can.z]);
    const canYaw = towards(cu, cv)[0], aimed = t0 => t => {pose = frame(turned(canYaw + (t - t0) * .03 * DEG, towards(cu, cv)[1], ON_EDGE));};
    began = ms + 200; pass(200 + 70, aimed(began)); key = 1; pass(60, aimed(began)); key = 0; pass(100, aimed(began));
    outcomes.push([s.shots, s.score, can.phase]);
    binding.close();
  }
  // Whenever the game happened to step, the same shot hit the same can.
  assert.deepEqual(outcomes, Array(4).fill([1, 10, 'air']));
});

test('a quick tap that begins and ends between two steps of the game still fires', () => {
  const emitter = new EventEmitter(), host = {players: new Map([['p1', {id: 'p1', connected: true}]]), on(type, fn) {emitter.on(type, fn); return () => emitter.off(type, fn);}, view() {}, state() {}, stopFeedback() {}};
  const g = create([player], 5), s = g.public, binding = connect(host, g, {autoStart: false});
  let ms = 1000;
  const send = (pose, key = 0) => {emitter.emit('input', {playerId: 'p1', time: ms, input: {...pose, buttons: pose.buttons.map((v, i) => i === 0 ? key : v)}}); ms += 10;};
  const hold = (pose, steps) => {for (let i = 0; i < steps; i++) {send(pose); send(pose); send(pose); binding.tick(1 / 30);}};
  // The page was busy: the whole tap (down, down, up) arrives before the game steps again.
  const quick = pose => {send(pose, 1); send(pose, 1); send(pose, 0); binding.tick(1 / 30);};
  hold(gun(.5, .5), 12); quick(gun(.5, .5)); assert.equal(s.stage, 'corner1', 'the first shot counts');
  hold(gun(...AIM_TARGETS[0]), 12); quick(gun(...AIM_TARGETS[0])); assert.equal(s.stage, 'corner2');
  hold(gun(...AIM_TARGETS[1]), 12); quick(gun(...AIM_TARGETS[1])); assert.equal(s.stage, 'countdown'); assert.equal(s.axis, 'top');
  binding.close();
});

