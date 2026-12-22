// Run and Gun Demo: a first-person shooter on Shooter Demo's gun. The stick under the other thumb
// walks a little western town; the crosshair stays in the middle and the view follows the phone,
// turning on while it points past a side of the screen, to outlaw boards that flip up all round
// and fire if they are not shot in time.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {GAME_LIST, GAMES, createGame, restoreGame} from '../examples/games/index.mjs';
import * as runAndGun from '../examples/games/run-and-gun.mjs';
import * as shooter from '../examples/games/shooter.mjs';
import {START, EYE, FOV, ASPECT, BODY, BOUNDS, PITCH, SPOTS, BOARD, ENTRIES, TUMBLE, eyes, seeFrom, solidAlong, tumbleHeight} from '../examples/games/town.mjs';
import {boardMiddle, lookFrom} from '../examples/games/town-play.mjs';
import {remoteLayout} from '../web/remote-layout.mjs';
import {AIM_CORNERS, multiplyQuaternion, remoteAim, aimPoint, steadyAim} from '../src/remote.mjs';
import {validateRemoteView, validateInstruments} from '../src/protocol.mjs';

const {definition, RULES, create, step, view} = runAndGun, player = {id: 'p1', name: 'Player'}, Bd = RULES.board, W = RULES.weed;
const about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
// A TV 1.2 m wide, 2.5 m away. `gun(u, v)`: a phone held like a gun (on its long edge, screen to
// the left, top end forward) that points at that spot; `stick` is the stick under the other thumb.
const TV = {w: 1.2, h: .675, d: 2.5, y: -.2}, ON_EDGE = about([0, 1, 0], -Math.PI / 2);
const gun = (u, v, stick = [0, 0]) => {
  const x = (u - .5) * TV.w, y = TV.y - (v - .5) * TV.h, yaw = Math.atan2(x, TV.d), pitch = Math.atan2(y, Math.hypot(TV.d, x));
  return {axes: [...stick, 0, 0], buttons: Array(16).fill(0), motion: {orientation: multiplyQuaternion(about([0, 0, 1], -yaw), multiplyQuaternion(about([1, 0, 0], pitch), ON_EDGE)), gyro: [0, 0, 0], accel: [0, 0, 0]}};
};
const pad = (axes = [0, 0, 0, 0], ...ids) => ({axes: [...axes, 0, 0, 0, 0].slice(0, 4), buttons: Array.from({length: 16}, (_, i) => ids.includes(i) ? 1 : 0), motion: null});
const press = (input, ...ids) => ({...input, buttons: input.buttons.map((v, i) => ids.includes(i) ? 1 : v)});
const run = (g, input, seconds, dt = 1 / 60) => {for (let t = 0; t < seconds - 1e-9; t += dt) step(g, {p1: input}, dt);};
const tap = (g, input, id = 0) => {step(g, {p1: press(input, id)}, 1 / 60); step(g, {p1: input}, 1 / 60);};
const turnTo = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const bearing = (hero, [x, , z]) => Math.atan2(x - hero.x, -(z - hero.z));
/** A round in play with a gamepad (no line-up), `seconds` in. */
function playing(seconds = .5, seed = 5) {
  const g = create([player], seed, {mode: 'gamepad'});
  run(g, pad(), 3.1 + seconds); assert.equal(g.public.stage, 'play');
  return g;
}
/** Turn the player's eyes straight at a point (a gamepad's crosshair stays in the middle). */
function face(g, point) {
  const h = g.public.hero;
  h.yaw = bearing(h, point); h.pitch = Math.atan2(point[1] - EYE, Math.hypot(point[0] - h.x, point[2] - h.z));
  step(g, {p1: pad()}, 1 / 60);
}
const upBoards = s => s.boards.filter(b => b.phase === 'up');
const inView = (s, point) => {const [u, v, depth] = seeFrom(eyes(s.hero), point); return depth > .3 && u > 0 && u < 1 && v > 0 && v < 1;};

test('the game is listed sixth, is a first-person shooter, and asks for the Remote with the stick in the corner for the other thumb', () => {
  assert.deepEqual(GAME_LIST.slice(4, 7).map(d => d.id), ['car-demo', 'run-and-gun-demo', 'bumper-circuit']);
  assert.equal(GAMES['run-and-gun-demo'].definition, definition);
  assert.equal(definition.name, 'Run and Gun Demo'); assert.equal(definition.genre, 'First-person shooter'); assert.equal(definition.renderer, 'run-and-gun-3d'); assert.deepEqual(definition.modes, ['remote', 'gamepad']);
  const g = createGame('run-and-gun-demo', [player], 1).state, v = view(g, 'p1');
  assert.equal(g.public.variant, 'run'); assert.equal(g.public.stage, 'centre'); assert.deepEqual([g.public.hero.x, g.public.hero.z, g.public.hero.yaw], [START.x, START.z, START.yaw]);
  assert.equal(validateRemoteView(v), v); validateInstruments(v.instruments);
  assert.equal(v.kind, 'remote'); assert.equal(v.stick, true); assert.equal(v.stickHand, 'other'); assert.equal(v.hold, 'point');
  assert.deepEqual(v.buttons.map(b => b.label), ['Fire', 'Calibrate']); assert.match(v.hint, /stick at its far end is for the thumb of your other hand: it walks/);
  // On a phone held sideways the stick sits in the very corner of the far end, as large as a
  // controller's, and nothing else comes within 40 pixels of it.
  for (const [w, h] of [[844, 390], [740, 360], [667, 375]]) {
    const l = remoteLayout(w, h, {hand: 'right', buttons: 2, stick: true, stickHand: 'other'}), c = l.controls.stick, r = c.size / 2;
    assert.ok(l.pad && c.x - r <= 30 && c.y - r <= 26 && c.size >= 120, `${w}x${h}: the stick is in the corner (${c.x}, ${c.y}, ${c.size})`);
    for (const box of [l.header, l.keys, l.aim, l.deck]) assert.ok(box.x >= c.x + r + 40 - 1e-9, `${w}x${h}: a box starts ${box.x - c.x - r} pixels from the stick`);
    const left = remoteLayout(w, h, {hand: 'left', buttons: 2, stick: true, stickHand: 'other'});
    assert.ok(Math.abs(left.controls.stick.x - (w - c.x)) < 1e-9, 'a left hand has it in the other corner');
  }
  // A gamepad: the left stick walks, the right stick looks about.
  const p = view(create([player], 1, {mode: 'gamepad'}), 'p1');
  assert.equal(p.captions['stick.left'], 'Walk'); assert.equal(p.captions['stick.right'], 'Look'); assert.equal(p.captions['face.south'], 'Fire');
  // Shooter Demo is as it was: no stick, no town.
  const range = shooter.create([player], 1), r = shooter.view(range, 'p1');
  assert.equal(range.public.variant, 'range'); assert.equal(range.public.hero, undefined); assert.equal(r.stick, false); assert.equal(r.title, 'Shooter Demo');
});

test('the stick walks where the player looks and strafes, never moves the crosshair, and walls and the well stop it', () => {
  const g = playing(), s = g.public, h = s.hero, aim = [...s.aim];
  // Up on the stick: forward, north at the start, up to 3.6 metres a second.
  run(g, pad([0, -1]), .5);
  assert.ok(Math.abs(h.vz + RULES.speed) < .02 && Math.abs(h.vx) < 1e-9, `speed ${h.vx}, ${h.vz}`); assert.ok(h.z < START.z - 1.3);
  assert.deepEqual(s.aim, aim, 'the crosshair stayed where it was');
  // Turned to the east, right on the stick is south: it strafes.
  h.yaw = Math.PI / 2; const z = h.z; run(g, pad([1, 0]), .4); assert.ok(h.z > z + .8 && Math.abs(h.vx) < .05, `strafe ${h.vx}, ${h.vz}`);
  // Half a push is slower; inside the dead zone it stops.
  run(g, pad([0, -.5]), .3); assert.ok(Math.abs(Math.hypot(h.vx, h.vz) - RULES.speed * (.5 - .12) / .78) < .1);
  run(g, pad([.08, -.06]), .4); assert.ok(Math.hypot(h.vx, h.vz) < .01);
  // The edge of the square: the porches are out of reach.
  h.yaw = Math.PI / 2; run(g, pad([0, -1]), 6); assert.ok(Math.abs(h.x - BOUNDS.east) < 1e-9, `x ${h.x}`);
  // The well: it walks round it, never into it.
  Object.assign(h, {x: -4.8, z: -1, yaw: Math.PI}); run(g, pad([0, 1]), 2);
  assert.ok(Math.hypot(h.x + 4.8, h.z + 3.2) >= .95 + BODY - 1e-6, `at ${h.x}, ${h.z}`);
});

test('looking about: the crosshair stays in the middle and the view follows the phone, turning on past a side of the screen; a gamepad right stick and the keys turn too', () => {
  // Pointed at a spot of the screen the view comes round until that spot is in the middle; only
  // past the left or right edge does the heading itself turn.
  const half = Math.atan(Math.tan(FOV * Math.PI / 360) * ASPECT), at = lookFrom([.5, .5]);
  assert.ok(Math.abs(at.yaw) < 1e-12 && Math.abs(at.pitch) < 1e-12 && at.turn === 0, 'the middle of the screen: straight ahead');
  assert.ok(Math.abs(lookFrom([1, .5]).yaw - half) < 1e-9 && lookFrom([1, .5]).turn === 0, 'the right edge: half the view round, no turning yet');
  assert.equal(lookFrom([1 + RULES.turn.past, .5]).turn, RULES.turn.most); assert.equal(lookFrom([-RULES.turn.past, .5]).turn, -RULES.turn.most);
  assert.ok(lookFrom([.5, 0]).pitch > .4 && lookFrom([.5, 1]).pitch < -.4, 'the top of the screen looks up, the bottom down');
  const g = create([player], 5), s = g.public;
  // Five shots: the middle and the four corners (the phone's screen names each).
  for (const [i, [u, v]] of [[.5, .5], ...AIM_CORNERS].entries()) {
    run(g, gun(u, v), .4);
    const shown = view(g, 'p1');
    assert.match(shown.instruments.lcd.join(' '), [/IN THE MIDDLE/, /TOP LEFT/, /TOP RIGHT/, /BOTTOM RIGHT/, /BOTTOM LEFT/][i]);
    // The phone's aim glass shows a person aiming at the same spot of the screen.
    assert.deepEqual(shown.aimAt, [u, v]); validateRemoteView(shown);
    tap(g, gun(u, v));
  }
  assert.equal(s.stage, 'countdown'); assert.equal(s.lineup.short, ''); assert.ok(s.map.sides, 'each half of the screen measured on its own');
  assert.equal(view(g, 'p1').aimAt, undefined, 'no spot to aim at once the gun is lined up');
  // The phone at the middle of the screen: straight ahead. The crosshair is always in the middle.
  run(g, gun(.5, .5), .3); assert.ok(Math.abs(s.hero.yaw) < 1e-3 && Math.abs(s.hero.pitch) < 1e-3, `${s.hero.yaw}, ${s.hero.pitch}`); assert.deepEqual(s.aim, [.5, .5]);
  // At a spot up and to the right: the view looks there at once and stays there.
  run(g, gun(.8, .3), .3); const yaw = s.hero.yaw;
  assert.ok(Math.abs(yaw - Math.atan(.6 * Math.tan(half))) < .04 && s.hero.pitch > .1, `looks right and up: ${yaw}, ${s.hero.pitch}`); assert.deepEqual(s.aim, [.5, .5]);
  run(g, gun(.8, .3), .5); assert.ok(Math.abs(s.hero.yaw - yaw) < 1e-3, 'pointed at the screen, nothing turns on');
  // Past the right side the heading turns; back at the middle the view is straight ahead of it.
  run(g, gun(1.25, .5), 1); assert.ok(s.hero.base > 1, `the heading turned: ${s.hero.base}`);
  run(g, gun(.5, .5), .3); const base = s.hero.base; assert.ok(Math.abs(s.hero.yaw - base) < 1e-3);
  run(g, gun(.5, .5), .5); assert.equal(s.hero.base, base, 'and stays');
  run(g, gun(.5, -3), .3); assert.ok(Math.abs(s.hero.pitch - PITCH.up) < 1e-9, 'looking up stops at its limit');
  // While the gun is lined up again nothing turns or walks.
  tap(g, gun(.5, .5), 1); assert.equal(s.stage, 'centre'); const was = s.hero.yaw, spot = [s.hero.x, s.hero.z];
  run(g, gun(1.3, .5, [0, -1]), .5); assert.equal(s.hero.yaw, was); assert.deepEqual([s.hero.x, s.hero.z], spot);
  // A gamepad: the right stick turns, slower over a target; the crosshair stays in the middle.
  const p = playing(), ps = p.public;
  run(p, pad([0, 0, 1, 0]), .5); assert.ok(ps.hero.yaw > 1 && ps.hero.yaw < RULES.turn.pad * .5 + 1e-9); assert.deepEqual(ps.aim, [.5, .5]);
  // The keyboard: left and right turn, up and down walk; the crosshair stays in the middle.
  const k = create([player], 5, {mode: 'keyboard'}), ks = k.public; run(k, pad(), 3.6);
  const from = ks.hero.yaw; run(k, pad([0, 0], 15), .5);
  assert.ok(Math.abs(ks.hero.yaw - from - RULES.turn.keys * .5) < .05 && ks.hero.z === START.z, `turned ${ks.hero.yaw - from}`); assert.deepEqual(ks.aim, [.5, .5]);
  run(k, pad([0, 0], 15), .4); const facing = ks.hero.yaw, x0 = ks.hero.x, z0 = ks.hero.z;
  run(k, pad([0, 0], 12), .5); assert.ok((ks.hero.x - x0) * Math.sin(facing) - (ks.hero.z - z0) * Math.cos(facing) > 1, 'up walks the way it looks');
});

test('the keyboard: with no turning key held the view comes round by itself to a board in sight, under the crosshair', () => {
  const k = create([player], 5, {mode: 'keyboard'}), s = k.public; run(k, pad(), 3.6);
  for (let i = 0; i < 400 && !upBoards(s).length; i++) step(k, {p1: pad()}, 1 / 60);
  const board = upBoards(s)[0]; run(k, pad(), 1.2);
  const [u, v] = seeFrom(eyes(s.hero), boardMiddle(SPOTS[board.spot]));
  assert.ok(Math.abs(u - .5) < .03 && Math.abs(v - .5) < .05, `the board is under the crosshair: ${u}, ${v}`); assert.deepEqual(s.aim, [.5, .5]);
  assert.equal(s.lock, 'outlaw');
});

test('outlaw boards: the first stands in front, one shot knocks it down with a star, one left standing fires and costs a little', () => {
  const g = playing(.1), s = g.public;
  for (let i = 0; i < 200 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  const first = upBoards(s)[0], spot = SPOTS[first.spot];
  assert.ok(Math.abs(s.clock - (RULES.round - Bd.first)) < .05, `the first stands ${Bd.first} s in`);
  assert.ok(inView(s, boardMiddle(spot)), 'the first is in front of the player');
  assert.ok(Math.hypot(spot.x - s.hero.x, spot.z - s.hero.z) >= Bd.near, 'never close');
  assert.match(s.action, /Shoot it before it shoots/);
  // Shot within its first second: a quick draw, 30 points, a star on the ground towards the player.
  run(g, pad(), Bd.rise + .1); face(g, boardMiddle(spot)); assert.equal(s.lock, 'outlaw');
  tap(g, pad()); assert.equal(first.phase, 'shot'); assert.equal(s.score, Bd.quick); assert.equal(s.outlaws, 1);
  assert.ok(s.effects.some(e => e.type === 'outlaw' && e.quick && e.points === Bd.quick));
  const star = s.stars[0]; assert.ok(star && Math.hypot(star.x - s.hero.x, star.z - s.hero.z) < Math.hypot(spot.x - s.hero.x, spot.z - s.hero.z), 'the star falls on the player\'s side');
  // The next, left standing: it aims for the last 1.3 seconds of its 5, then fires: -5.
  for (let i = 0; i < 600 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  const next = upBoards(s)[0], score = s.score, left = next.until - s.time;
  assert.ok(left > Bd.stayLast && left <= Bd.stayFirst + 1e-9, `it stands ${left} s`);
  run(g, pad(), left + .05);
  assert.equal(next.phase, 'bang'); assert.equal(s.score, score - Bd.cost); assert.equal(s.bangs, 1);
  assert.ok(s.effects.some(e => e.type === 'bang' && e.points === -Bd.cost)); assert.ok(g.secret.feedback.some(f => f.cue === 'game.warning'));
  // Shot after its first second and a bit: 20.
  for (let i = 0; i < 600 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  const late = upBoards(s)[0]; run(g, pad(), Bd.rise + Bd.quickTime + .2); face(g, boardMiddle(SPOTS[late.spot]));
  const before = s.score; tap(g, pad()); assert.equal(s.score, before + Bd.points);
  // A score never goes below nothing.
  const poor = playing(.1), ps = poor.public;
  for (let i = 0; i < 900 && !ps.bangs; i++) step(poor, {p1: pad()}, 1 / 60);
  assert.equal(ps.score, 0); assert.equal(ps.effects.find(e => e.type === 'bang').points, 0);
});

test('boards stand all round the square, so the player has to turn: some behind it, none steep or close, each facing it', () => {
  const g = playing(.1, 11), s = g.public, seen = new Set();
  let behind = 0, most = 0;
  for (let i = 0; i < 60 * 70; i++) {
    step(g, {p1: pad([0, 0, i % 600 < 300 ? .3 : -.3, 0])}, 1 / 60);
    most = Math.max(most, upBoards(s).length);
    for (const b of upBoards(s)) {
      if (seen.has(b.id)) continue;
      seen.add(b.id);
      const spot = SPOTS[b.spot], far = Math.hypot(spot.x - s.hero.x, spot.z - s.hero.z);
      assert.ok(far >= Bd.near - 1e-9 && Math.atan2(spot.y + BOARD.height / 2 - EYE, far) <= Bd.steep + 1e-9, `board ${b.spot}: ${far} m`);
      assert.ok(-(spot.x - s.hero.x) * Math.sin(spot.face) + (spot.z - s.hero.z) * Math.cos(spot.face) > 0, `board ${b.spot} faces the player`);
      if (Math.abs(turnTo(bearing(s.hero, [spot.x, 0, spot.z]), s.hero.yaw)) > 1.05) behind++;
    }
  }
  assert.ok(seen.size >= 22, `${seen.size} boards in 70 s`); assert.ok(behind >= 5, `${behind} of them out of sight`); assert.equal(most, 3);
  // A board straight behind can still be beaten: a half turn at the most speed, a second to aim,
  // and the shot is in before the shortest stand runs out, with time to spare.
  assert.ok(Math.PI / RULES.turn.most + 1 < Bd.stayLast - .5, `${Math.PI / RULES.turn.most + 1} s to turn round and aim, ${Bd.stayLast} s standing`);
});

test('the help: more than Shooter Demo, and a board at an angle or behind a wall is judged as seen', () => {
  assert.ok(RULES.assist > shooter.RULES.assist * 2 && RULES.reload < shooter.RULES.reload && RULES.round > shooter.RULES.round);
  // A shot a little beside a board still counts; further out it does not.
  const g = playing(.1), s = g.public;
  for (let i = 0; i < 200 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  run(g, pad(), Bd.rise + .1);
  const spot = SPOTS[upBoards(s)[0].spot], mid = boardMiddle(spot); face(g, mid);
  const look = eyes(s.hero), [, , depth] = seeFrom(look, mid), half = BOARD.height / 2 / (2 * depth * look.tan);
  s.hero.pitch += Math.atan((BOARD.height / 2 + RULES.assist * 2 * depth * look.tan * .8) / depth); step(g, {p1: pad()}, 1 / 60);
  assert.equal(s.lock, 'outlaw', 'just below the board\'s foot');
  s.hero.pitch += Math.atan(half * 2 * depth * look.tan / depth); step(g, {p1: pad()}, 1 / 60); assert.equal(s.lock, null);
  // Walls stop sight: from the middle of the square the saloon's front is wood at z = -11.
  const wall = solidAlong([0, EYE, 0], [0, 0, -1]); assert.equal(wall.surface, 'wood'); assert.ok(Math.abs(wall.point[2] + 11) < 1e-6);
  // Six shots, then a reload of 0.6 seconds.
  const p = playing(), ps = p.public; ps.hero.pitch = PITCH.up;
  for (let i = 0; i < 6 && ps.ammo > 0; i++) {run(p, pad(), .16); tap(p, pad());}
  assert.equal(ps.ammo, 0); assert.ok(Math.abs(ps.reloadTime - .6) < 1e-9); run(p, pad(), .65); assert.equal(ps.ammo, RULES.shots);
});

test('cans and bottles stand on the rails; a can flies when shot and can be hit again; rails refill', () => {
  const g = playing(.1), s = g.public, cans = s.targets.filter(t => t.type === 'can'), bottles = s.targets.filter(t => t.type === 'bottle');
  assert.equal(s.targets.length, 12); assert.ok(bottles.length >= 3 && cans.length >= 6, `${cans.length} cans, ${bottles.length} bottles`);
  // The practice plank is behind the player at the start.
  const can = s.targets.find(t => t.slot === 2); run(g, pad(), .5);
  face(g, [can.x, can.y, can.z]); assert.ok(['can', 'bottle'].includes(s.lock));
  const was = can.type; tap(g, pad());
  if (was === 'can') {
    assert.equal(can.phase, 'air'); assert.equal(s.score, 10); assert.equal(s.stars.length, 1);
    for (let i = 0; i < 12; i++) {run(g, pad(), 1 / 60); face(g, [can.x, can.y, can.z]);}
    tap(g, pad()); assert.equal(can.hits, 2); assert.equal(s.score, 30, 'a second hit in the air is 20');
  } else assert.equal(s.score, 15);
  // Gone from its rail, the slot fills again some seconds later.
  for (let i = 0; i < 60 * 10 && !s.targets.some(t => t.slot === 2 && t.phase !== 'air' && t.phase !== 'down' && t.id !== can.id); i++) step(g, {p1: pad()}, 1 / 60);
  assert.ok(s.targets.some(t => t.slot === 2 && t.id !== can.id), 'the plank is filled again');
});

test('a star is 10 points to the one who walks over it, and gone after 9 seconds', () => {
  const g = playing(.1), s = g.public;
  for (let i = 0; i < 200 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  run(g, pad(), Bd.rise + .1); face(g, boardMiddle(SPOTS[upBoards(s)[0].spot])); tap(g, pad());
  const star = s.stars[0], score = s.score;
  for (let i = 0; i < 600 && s.stars.includes(star); i++) {s.hero.yaw = bearing(s.hero, [star.x, 0, star.z]); step(g, {p1: pad([0, -1])}, 1 / 60);}
  assert.ok(!s.stars.includes(star)); assert.equal(s.score, score + RULES.star); assert.equal(s.grabbed, 1);
  assert.ok(g.secret.feedback.some(f => f.cue === 'game.pickup' && f.rumble.high === .6), 'the star is felt in the hand');
  // Left lying: gone after starLife.
  const f = playing(.1), fs = f.public;
  for (let i = 0; i < 200 && !upBoards(fs).length; i++) step(f, {p1: pad()}, 1 / 60);
  run(f, pad(), Bd.rise + .1); face(f, boardMiddle(SPOTS[upBoards(fs)[0].spot])); tap(f, pad());
  const lying = fs.stars[0]; run(f, pad(), RULES.starLife - .3); assert.ok(fs.stars.includes(lying)); run(f, pad(), .5); assert.ok(!fs.stars.includes(lying)); assert.equal(fs.grabbed, 0);
});

test('a tumbleweed comes in where the player looks, takes seconds to arrive, and a step aside or a shot beats it', () => {
  // Standing still: it gets there, costs 5 and knocks the player for a moment.
  const g = playing(.1), s = g.public;
  for (let i = 0; i < 300 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  run(g, pad(), Bd.rise + .1); face(g, boardMiddle(SPOTS[upBoards(s)[0].spot])); tap(g, pad());
  s.hero.yaw = 0; s.hero.pitch = 0;
  for (let i = 0; i < 60 * 20 && !s.weeds.length; i++) step(g, {p1: pad()}, 1 / 60);
  assert.ok(Math.abs(s.clock - (RULES.round - W.first)) < .05, `the first comes ${W.first} s in`);
  const w = s.weeds[0], from = ENTRIES.find(([x, z]) => Math.abs(x - w.x) < .1 && Math.abs(z - w.z) < .1);
  assert.ok(from, 'it comes in at a corner or the open end'); assert.ok(Math.abs(turnTo(bearing(s.hero, [w.x, 0, w.z]), s.hero.yaw)) < .9, 'where the player looks');
  assert.equal(tumbleHeight(0), TUMBLE.radius); assert.ok(tumbleHeight(TUMBLE.hop / 2) > 1.4, 'it hops over the edge of the square');
  const set = s.time, before = s.score, bangs = s.bangs;
  for (let i = 0; i < 60 * 12 && s.weeds.includes(w); i++) step(g, {p1: pad()}, 1 / 60);
  // (Boards left standing meanwhile fire and cost their 5 too.)
  assert.ok(s.time - set > 3, `${s.time - set} s to see it coming`); assert.equal(s.score, before - W.cost - Bd.cost * (s.bangs - bangs));
  assert.ok(s.effects.some(e => e.type === 'ouch' && e.points === -W.cost)); assert.ok(g.secret.feedback.some(f => f.cue === 'game.warning'));
  const x = s.hero.x; s.hero.yaw = Math.PI / 2; run(g, pad([0, -1]), .1); assert.ok(Math.abs(s.hero.x - x) < .3, 'dazed for a moment');
  // A step of a metre to the side when it is still far: it rolls past.
  const d = playing(.1), ds = d.public; ds.hero.yaw = 0;
  for (let i = 0; i < 60 * 20 && !ds.weeds.length; i++) step(d, {p1: pad()}, 1 / 60);
  const passing = ds.weeds[0]; run(d, pad([1, 0]), .45);
  for (let i = 0; i < 60 * 12 && ds.weeds.includes(passing); i++) step(d, {p1: pad()}, 1 / 60);
  assert.ok(!ds.effects.some(e => e.type === 'ouch'), 'stepped aside');
  // A shot: 5 points and it is gone.
  const h = playing(.1), hs = h.public; hs.hero.yaw = 0;
  for (let i = 0; i < 60 * 20 && !hs.weeds.length; i++) step(h, {p1: pad()}, 1 / 60);
  const weed = hs.weeds[0];
  for (let i = 0; i < 300 && weed.rolled < TUMBLE.hop + 1; i++) step(h, {p1: pad()}, 1 / 60);
  face(h, [weed.x, tumbleHeight(weed.rolled), weed.z]); assert.equal(hs.lock, 'weed');
  const score = hs.score; tap(h, pad()); assert.ok(!hs.weeds.includes(weed)); assert.equal(hs.score, score + W.points);
});

test('on a keyboard the crosshair finds what is in view by itself, and Space hits it', () => {
  const g = create([player], 5, {mode: 'keyboard'}), s = g.public;
  run(g, pad(), 3.1 + Bd.first + Bd.rise + .8); assert.equal(s.stage, 'play');
  const b = upBoards(s)[0], [u, v] = seeFrom(eyes(s.hero), boardMiddle(SPOTS[b.spot]));
  assert.ok(Math.abs(s.aim[0] - u) < .02 && Math.abs(s.aim[1] - v) < .02, `aim ${s.aim}, board ${[u, v]}`);
  assert.equal(s.lock, 'outlaw'); tap(g, pad()); assert.equal(b.phase, 'shot');
  assert.equal(view(g, 'p1').hint, definition.instructions.keyboard);
});

test('time up: boards go down, the results count the outlaws and the stars, and the star starts a new round', () => {
  const g = playing(.1), s = g.public;
  for (let i = 0; i < 200 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  run(g, pad(), Bd.rise + .1); face(g, boardMiddle(SPOTS[upBoards(s)[0].spot])); tap(g, pad());
  for (let i = 0; i < 300 && !upBoards(s).length; i++) step(g, {p1: pad()}, 1 / 60);
  s.clock = .05; run(g, pad(), .2);
  assert.equal(s.stage, 'over'); assert.equal(upBoards(s).length, 0); assert.ok(s.boards.every(b => b.phase !== 'up'));
  assert.deepEqual([s.stars, s.weeds], [[], []]); assert.equal(s.outlaws, 1); assert.equal(s.best, s.score);
  // A gamepad's right stick moves the crosshair on the results, to the star.
  for (let i = 0; i < 120 && Math.hypot(s.aim[0] - .5, s.aim[1] - .66) > .03; i++) step(g, {p1: pad([0, 0, 0, s.aim[1] < .66 ? 1 : -1])}, 1 / 60);
  tap(g, pad()); assert.equal(s.stage, 'countdown');
  run(g, pad(), 3.1); assert.equal(s.stage, 'play'); assert.equal(s.outlaws, 0); assert.ok(s.clock > RULES.round - .2);
});

test('a round in play survives a JSON round trip and goes on the same', () => {
  const g = playing(.1), s = g.public;
  run(g, pad([.4, -.6, .2, 0]), 14.6);
  assert.ok(s.boards.length && s.weeds.length, 'boards and a tumbleweed in play');
  const copy = restoreGame('run-and-gun-demo', JSON.parse(JSON.stringify(g))).state;
  for (const game of [g, copy]) run(game, pad([-1, .2, -.3, .1]), 2);
  assert.deepEqual(JSON.parse(JSON.stringify(copy.public)), JSON.parse(JSON.stringify(s)));
});

// Kaan (13 Nov): "Run and gun demo was jittery - for some reason didn't pan immediately to gyro
// movements". Phones on Wi-Fi deliver their samples late and in bursts; the view drawn from the
// newest sample as it came stood still and then jumped. This plays the hand of a player through a
// host that passes each sample on with its own time (as relay-host.mjs does), samples every 10 ms
// arriving `base` seconds late, in bursts every `burst`, and draws each 60 Hz frame as the TV does.
function followed({burst = 0, base = .02, hand = 'sweep'}) {
  const emitter = new EventEmitter(), host = {players: new Map([['p1', {id: 'p1', connected: true}]]), on(type, fn) {emitter.on(type, fn); return () => emitter.off(type, fn);}, view() {}, state() {}, stopFeedback() {}};
  const g = create([player], 5), s = g.public, binding = runAndGun.connect(host, g, {autoStart: false});
  // The phone's clock runs as the game's does: three samples for each 1/30 s step of the line-up.
  let ms = 1000;
  const send = (input, key = 0) => {emitter.emit('input', {playerId: 'p1', time: ms, input: {...input, buttons: input.buttons.map((v, i) => i === 0 ? key : v)}}); ms += 1000 / 90;};
  for (const [u, v] of [[.5, .5], ...AIM_CORNERS]) {for (let i = 0; i < 12; i++) {send(gun(u, v)); send(gun(u, v)); send(gun(u, v)); binding.tick(1 / 30);} send(gun(u, v), 1); send(gun(u, v), 0); send(gun(u, v)); binding.tick(1 / 30);}
  assert.equal(s.stage, 'countdown');
  // The hand: across the TV and back with a slower up and down, or a quick pan that stops (eased,
  // as a hand stops) and holds, every two seconds. The truth is where it points.
  const ease = k => {k = Math.min(1, Math.max(0, k)); return k * k * (3 - 2 * k);};
  const at = hand === 'sweep' ? t => [.5 + .3 * Math.sin(2 * Math.PI * .45 * t), .5 + .1 * Math.sin(2 * Math.PI * .3 * t)] : t => [.3 + .4 * ease(((t % 2) - .5) / .35), .5];
  const truth = t => {const q = gun(...at(t)).motion.orientation, spot = aimPoint(s.map, remoteAim(q, s.axis)), l = lookFrom(spot); return {yaw: s.hero.base + l.yaw, pitch: l.pitch};};
  const start = ms / 1000, packets = [];
  for (let t = 0; t < 6; t += .01) {let arrive = t + base; if (burst) arrive = Math.ceil(arrive / burst) * burst; packets.push({t, arrive});}
  const frames = [];
  let k = 0, steady = null;
  for (let frame = 0; frame < 360; frame++) {
    const now = frame / 60;
    while (k < packets.length && packets[k].arrive <= now + 1e-9) {const {t} = packets[k++]; emitter.emit('input', {playerId: 'p1', time: (start + t + base) * 1000, input: gun(...at(t))});}
    binding.tick(1 / 60);
    // The TV, on the frame the state is made: the game's pose, steadied, as a view.
    if (!s.drawPose) continue;
    steady = steadyAim(steady, remoteAim(s.drawPose.q, s.axis), 1 / 60);
    const spot = steady && aimPoint(s.map, steady); if (!spot) continue;
    const l = lookFrom(spot);
    if (frame > 30) frames.push({now, yaw: s.hero.base + l.yaw, pitch: l.pitch});
  }
  binding.close();
  let best = null;
  for (let lag = 0; lag <= .2; lag += .002) {
    const rms = Math.sqrt(frames.reduce((n, f) => {const r = truth(f.now - lag); return n + (f.yaw - r.yaw) ** 2 + (f.pitch - r.pitch) ** 2;}, 0) / frames.length);
    if (!best || rms < best.rms) best = {lag, rms};
  }
  const second = list => Math.sqrt(list.slice(2).reduce((n, v, i) => n + (v - 2 * list[i + 1] + list[i]) ** 2, 0) / (list.length - 2));
  // How far past the stop the view goes (the pan ends 0.85 s into each two seconds).
  let over = 0;
  if (hand === 'stop') for (const cycle of [1, 2]) {
    const settled = frames.filter(f => f.now > cycle * 2 + 1.5 && f.now < cycle * 2 + 1.9), end = settled.reduce((n, f) => n + f.yaw, 0) / settled.length;
    for (const f of frames) if (f.now > cycle * 2 + .85 && f.now < cycle * 2 + 1.4) over = Math.max(over, (f.yaw - end) * 180 / Math.PI);
  }
  return {lag: best.lag, rough: second(frames.map(f => f.yaw)) / second(frames.map(f => truth(f.now).yaw)), over};
}
test('the view follows the phone smoothly, even when its samples come late and in bursts, and stops where the hand stops', () => {
  // Steady Wi-Fi: about 40 ms behind the hand (20 of them the network; it was 48).
  const steady = followed({});
  assert.ok(steady.lag < .05 && steady.rough < 3.2, `steady: ${JSON.stringify(steady)}`);
  // Bursts every 60 ms, and a relay's every 100 ms: the view drawn 25 ms back from whatever had
  // come stood still and jumped, 29 and 49 times as rough here; now about 4.
  const bursts = followed({burst: .06}), relay = followed({burst: .1, base: .07});
  assert.ok(bursts.lag < .085 && bursts.rough < 6, `bursts: ${JSON.stringify(bursts)}`);
  assert.ok(relay.lag < .13 && relay.rough < 6, `relay: ${JSON.stringify(relay)}`);
  // A quick pan that stops: the view stops there too, not beyond it.
  for (const route of [{}, {burst: .06}, {burst: .1, base: .07}]) {const stop = followed({...route, hand: 'stop'}); assert.ok(stop.over < 1.5, `stop ${JSON.stringify(route)}: ${JSON.stringify(stop)}`);}
});
test('after a quick move the phone falls silent: the view rests where the phone is, not carried beyond it', () => {
  const emitter = new EventEmitter(), host = {players: new Map([['p1', {id: 'p1', connected: true}]]), on(type, fn) {emitter.on(type, fn); return () => emitter.off(type, fn);}, view() {}, state() {}, stopFeedback() {}};
  const g = create([player], 5), s = g.public, binding = runAndGun.connect(host, g, {autoStart: false});
  let ms = 1000;
  const send = (input, key = 0) => {emitter.emit('input', {playerId: 'p1', time: ms, input: {...input, buttons: input.buttons.map((v, i) => i === 0 ? key : v)}}); ms += 1000 / 90;};
  for (const [u, v] of [[.52, .48], ...AIM_CORNERS]) {for (let i = 0; i < 12; i++) {send(gun(u, v)); send(gun(u, v)); send(gun(u, v)); binding.tick(1 / 30);} send(gun(u, v), 1); send(gun(u, v), 0); send(gun(u, v)); binding.tick(1 / 30);}
  for (let i = 0; i < 10; i++) {send(gun(.5, .5)); binding.tick(1 / 60);}
  // A jump between two samples 3 ms apart, then nothing more from the phone for 0.4 s.
  ms += 100; send(gun(.5, .5)); ms -= 1000 / 90 - 3; send(gun(.3, .7));
  for (let i = 0; i < 12; i++) binding.tick(1 / 30);
  const want = lookFrom(aimPoint(s.map, remoteAim(gun(.3, .7).motion.orientation, s.axis)));
  assert.ok(Math.abs(s.hero.yaw - want.yaw) < .005 && Math.abs(s.hero.pitch - want.pitch) < .005, `rests at ${s.hero.yaw}, ${s.hero.pitch}; the phone points at ${want.yaw}, ${want.pitch}`);
  binding.close();
});
