// Aiming a Remote at the screen: shots at the middle of the screen and its corners (four, or two
// for the quicker line-up) say which line of the phone is the barrel, however it is held, and
// line it up.
import test from 'node:test';
import assert from 'node:assert/strict';
import {AIM_TARGETS, AIM_CORNERS, remoteAim, aimAxis, aimBarrel, aimMap, aimPoint, aimCentre, steadyAim, multiplyQuaternion} from '../src/remote.mjs';
const DEG = Math.PI / 180;
const close = (a, b, tolerance = 1e-9) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);
// Upright, screen to the player, back to the TV; then turned `yaw` to the right and tipped `pitch` up.
const UPRIGHT = [Math.SQRT1_2, 0, 0, Math.SQRT1_2];
const pose = (yaw = 0, pitch = 0, roll = 0) => {
  const about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
  // World Z up: yaw turns to the right (clockwise seen from above), pitch lifts the back of the phone.
  const q = multiplyQuaternion(about([0, 0, 1], -yaw), multiplyQuaternion(about([1, 0, 0], pitch), multiplyQuaternion(about([0, 1, 0], roll), UPRIGHT)));
  return {motion: {orientation: q, gyro: [0, 0, 0], accel: [0, 0, 0]}};
};
test('the back of an upright phone is the barrel; rolling about it changes nothing', () => {
  const rest = remoteAim(pose());
  close(rest.yaw, 0); close(rest.pitch, 0);
  const turned = remoteAim(pose(12 * DEG, -7 * DEG));
  close(turned.yaw, 12 * DEG); close(turned.pitch, -7 * DEG);
  const rolled = remoteAim(pose(12 * DEG, -7 * DEG, 25 * DEG));
  close(rolled.yaw, 12 * DEG, 1e-9); close(rolled.pitch, -7 * DEG, 1e-9);
  assert.equal(remoteAim({axes: [0, 0, 0, 0]}), null, 'no pose, no aim');
  assert.equal(remoteAim({motion: {orientation: [0, 0, 0, 2]}}), null, 'not a rotation');
  assert.equal(remoteAim(pose(0, 90 * DEG)), null, 'straight up has no heading');
});
test('two corner shots map the pointing onto the screen, and the aim leaves the screen past its edges', () => {
  // A screen 1.2 m wide and 0.675 m tall, 2.4 m away, faced squarely.
  // (Lower than the player's hand, as a TV on a low table is; any height is exact.)
  const screen = {x: 0, y: -.35, w: 1.2, h: .675, d: 2.4};
  const at = (u, v) => ({yaw: Math.atan2(screen.x + (u - .5) * screen.w, screen.d), pitch: Math.atan2(screen.y - (v - .5) * screen.h, Math.hypot(screen.d, screen.x + (u - .5) * screen.w))});
  const map = aimMap(at(...AIM_TARGETS[0]), at(...AIM_TARGETS[1]));
  assert.ok(map);
  for (const [u, v] of [[.5, .5], AIM_TARGETS[0], AIM_TARGETS[1], [.25, .7], [.02, .97], [.98, .03]]) {
    const point = aimPoint(map, at(u, v));
    close(point[0], u, 1e-6); close(point[1], v, 1e-6);
  }
  // The same holds for a wide screen close by, where angles alone would bend the corners.
  const near = {x: 0, y: .25, w: 1.6, h: .9, d: .9}, from = (u, v) => ({yaw: Math.atan2(near.x + (u - .5) * near.w, near.d), pitch: Math.atan2(near.y - (v - .5) * near.h, Math.hypot(near.d, near.x + (u - .5) * near.w))});
  const wide = aimMap(from(...AIM_TARGETS[0]), from(...AIM_TARGETS[1]));
  for (const [u, v] of [[.5, .5], [0, 0], [1, 1], [0, 1], [.3, .9]]) {const point = aimPoint(wide, from(u, v)); close(point[0], u, 1e-6); close(point[1], v, 1e-6);}
  assert.equal(aimPoint(map, {yaw: 170 * DEG, pitch: 0}), null, 'pointing away from the screen is no aim');
  // A player standing 20 cm to one side of the screen's middle, 2.4 m away, loses a few hundredths
  // of the screen's size at most.
  const aside = {...screen, x: -.2}, off = (u, v) => ({yaw: Math.atan2(aside.x + (u - .5) * aside.w, aside.d), pitch: Math.atan2(aside.y - (v - .5) * aside.h, Math.hypot(aside.d, aside.x + (u - .5) * aside.w))});
  const skew = aimMap(off(...AIM_TARGETS[0]), off(...AIM_TARGETS[1]));
  for (const [u, v] of [[.5, .5], [0, 0], [1, 1], [.2, .8]]) {const point = aimPoint(skew, off(u, v)); close(point[0], u, .03); close(point[1], v, .03);}
  assert.ok(aimPoint(map, at(1.2, .5))[0] > 1.1, 'past the right edge');
  assert.ok(aimPoint(map, at(.5, -.3))[1] < -.2, 'above the top edge');
  // CENTER: wherever the phone points now is the middle; the screen keeps its size.
  const moved = aimCentre(map, at(.7, .3));
  close(aimPoint(moved, at(.7, .3))[0], .5); close(aimPoint(moved, at(.7, .3))[1], .5);
  assert.equal(moved.x, map.x); assert.equal(moved.y, map.y);
  // The phone's own CENTER turns its whole frame: the map follows, and the screen stays put.
  const turned = p => ({yaw: p.yaw - 37 * DEG, pitch: p.pitch}), after = aimCentre(map, turned(at(.5, .5)));
  for (const [u, v] of [[.5, .5], [.1, .2], [.95, .9]]) {const point = aimPoint(after, turned(at(u, v))); close(point[0], u, 1e-6); close(point[1], v, 1e-6);}
});
test('two shots that cannot be two corners give no map', () => {
  const a = {yaw: -10 * DEG, pitch: 6 * DEG};
  assert.equal(aimMap(a, {yaw: -9 * DEG, pitch: -6 * DEG}), null, 'not far enough to the right');
  assert.equal(aimMap(a, {yaw: 10 * DEG, pitch: 5 * DEG}), null, 'not far enough below');
  assert.equal(aimMap(a, {yaw: -30 * DEG, pitch: -6 * DEG}), null, 'to the left of the first');
  assert.equal(aimMap(a, null), null);
  assert.equal(aimMap({yaw: 170 * DEG, pitch: 6 * DEG}, {yaw: -170 * DEG, pitch: -6 * DEG})?.x > 0, true, 'a map across the back of the heading circle still works');
});
test('a steadied aim calms a trembling hand a little and stays with a turn', () => {
  let state = null, t = 0, seed = 7;
  const noise = () => {seed = (seed * 1664525 + 1013904223) >>> 0; return (seed / 2 ** 32 - .5) * .3 * DEG;};
  const spread = values => {const mean = values.reduce((a, b) => a + b, 0) / values.length; return Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / values.length);};
  const raw = [], steady = [];
  for (let i = 0; i < 120; i++) {const p = {yaw: 5 * DEG + noise(), pitch: noise()}; state = steadyAim(state, p, 1 / 60); if (i > 30) {raw.push(p.yaw); steady.push(state.yaw);}}
  // Light on purpose: a phone's fused orientation is clean, and a crosshair that hangs behind
  // the hand feels dead. A still hand is about 30 milliseconds ahead of its crosshair.
  assert.ok(spread(steady) < spread(raw) * .75, `a tremble of ${(spread(raw) / DEG).toFixed(3)}° (RMS) is only cut to ${(spread(steady) / DEG).toFixed(3)}°`);
  // A slow, careful move of 6° a second: within a tenth of a degree of the hand.
  let slow = 0;
  for (let i = 0; i < 40; i++) {const p = {yaw: 5 * DEG + i / 60 * 6 * DEG, pitch: 0}; state = steadyAim(state, p, 1 / 60); if (i > 12) slow = Math.max(slow, Math.abs(p.yaw - state.yaw));}
  assert.ok(slow < .1 * DEG, `a slow move is behind by ${(slow / DEG).toFixed(3)}°`);
  state = steadyAim(null, {yaw: 5 * DEG, pitch: 0}, 0);
  // A quick turn of 60° a second: within a third of a degree.
  let worst = 0;
  for (let i = 0; i < 30; i++) {t += 1 / 60; const p = {yaw: 5 * DEG + t * 60 * DEG, pitch: 0}; state = steadyAim(state, p, 1 / 60); if (i > 8) worst = Math.max(worst, Math.abs(p.yaw - state.yaw));}
  assert.ok(worst < .34 * DEG, `behind by ${(worst / DEG).toFixed(2)}°`);
  // A gap starts again from the pose itself.
  assert.equal(steadyAim(state, {yaw: 1, pitch: .2}, .4).yaw, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(state)), state, 'the state is plain data');
});

test('the top edge is the barrel however the phone is rolled about it; one pose gives a first guess', () => {
  const about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
  // Lying flat, top edge forward, screen up; then turned `yaw` to the right and its top lifted by `pitch`.
  const flat = (yaw = 0, pitch = 0, roll = 0) => ({motion: {orientation: multiplyQuaternion(about([0, 0, 1], -yaw), multiplyQuaternion(about([1, 0, 0], pitch), about([0, 1, 0], roll))), gyro: [0, 0, 0], accel: [0, 0, 0]}});
  const rest = remoteAim(flat(), 'top');
  close(rest.yaw, 0); close(rest.pitch, 0);
  const turned = remoteAim(flat(-15 * DEG, 8 * DEG), 'top');
  close(turned.yaw, -15 * DEG); close(turned.pitch, 8 * DEG);
  // On its side like a gun (rolled a quarter turn), or anywhere between: the same.
  for (const roll of [30, 90, -90, 75]) {const rolled = remoteAim(flat(-15 * DEG, 8 * DEG, roll * DEG), 'top'); close(rolled.yaw, -15 * DEG); close(rolled.pitch, 8 * DEG);}
  // The bottom edge is the same line the other way round, and an orientation works as an input does.
  const bottom = remoteAim(flat(-15 * DEG, 8 * DEG).motion.orientation, 'bottom');
  close(Math.abs(bottom.yaw), 165 * DEG); close(bottom.pitch, -8 * DEG);
  assert.deepEqual(remoteAim(flat(.2, .1), [0, 1, 0]), remoteAim(flat(.2, .1), 'top'));
  // One pose: the top edge while it is within 60° of level, flat or on its side; the back once the phone stands up.
  for (const p of [flat(), flat(20 * DEG, 30 * DEG), flat(0, -40 * DEG), flat(0, 59 * DEG), flat(0, 10 * DEG, 90 * DEG), flat(0, 10 * DEG, -85 * DEG)]) assert.equal(aimAxis(p), 'top');
  for (const p of [pose(), pose(10 * DEG, -20 * DEG), flat(0, 61 * DEG)]) assert.equal(aimAxis(p), 'back');
  assert.equal(aimAxis({axes: [0, 0, 0, 0]}), null); assert.equal(aimAxis({motion: {orientation: [0, 0, 0, 2]}}), null);
  // The default stays the back, as before.
  assert.deepEqual(remoteAim(pose(12 * DEG, -7 * DEG)), remoteAim(pose(12 * DEG, -7 * DEG), 'back'));
});

test('three shots say which line of the phone is the barrel, however it is held', () => {
  const about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)], mul = multiplyQuaternion;
  // Ways to hold a phone whose barrel points straight ahead (world +Y), as device-to-world turns.
  const HOLDS = {
    'on its long edge like a gun, screen to the left, top end forward': [about([0, 1, 0], -90 * DEG), 'top'],
    'on its long edge, screen to the left, bottom end forward': [mul(about([0, 0, 1], 180 * DEG), about([0, 1, 0], 90 * DEG)), 'bottom'],
    'on its long edge, screen to the right (a left hand)': [about([0, 1, 0], 90 * DEG), 'top'],
    'flat like a TV remote': [[0, 0, 0, 1], 'top'],
    'upright, screen to the player': [UPRIGHT, 'back'],
    'sideways like a camera, screen to the player': [mul(UPRIGHT, about([0, 0, 1], 90 * DEG)), 'back'],
    'flat and sideways like a tray, right side forward': [about([0, 0, 1], 90 * DEG), 'right'],
  };
  // Aimed `yaw` to the right and `pitch` up, the wrist rolled about the barrel by `roll`.
  const aim = (hold, yaw, pitch, roll = 0) => mul(about([0, 0, 1], -yaw), mul(about([1, 0, 0], pitch), mul(about([0, 1, 0], roll), hold)));
  for (const [name, [hold, line]] of Object.entries(HOLDS)) for (const roll of [0, 8, -8]) {
    // A screen 28° wide and 16° tall, its middle 8° above level; the wrist rolls between the shots.
    const shots = [aim(hold, 0, 8 * DEG), aim(hold, -11 * DEG, 14 * DEG, roll * DEG / 2), aim(hold, 11 * DEG, 2 * DEG, -roll * DEG / 2)];
    const barrel = aimBarrel(...shots.map(orientation => ({motion: {orientation}})));
    assert.equal(barrel, line, `${name}, wrist rolled ${roll}°`);
    const [c, a, b] = shots.map(q => remoteAim(q, barrel));
    close(b.yaw - a.yaw, 22 * DEG, 1e-6); close(a.pitch - b.pitch, 12 * DEG, 1e-6); close(c.pitch, 8 * DEG, 1e-6);
  }
  // What the two reports of 13 November came from: on its edge, the back of the phone points
  // sideways. It turns left and right with the barrel but does not tip when the gun aims lower.
  const edge = HOLDS['on its long edge like a gun, screen to the left, top end forward'][0];
  const wrong = [aim(edge, -11 * DEG, 14 * DEG), aim(edge, 11 * DEG, 2 * DEG)].map(q => remoteAim(q, 'back'));
  close(wrong[1].yaw - wrong[0].yaw, 22 * DEG, 1e-6); assert.ok(Math.abs(wrong[0].pitch - wrong[1].pitch) < 3 * DEG, 'the back hardly tips');
  // A phone that did not tip between the corner shots: the guess from one pose, and of the long
  // axis the end that tipped the right way at all.
  assert.equal(aimBarrel(aim(edge, 0, 8 * DEG), aim(edge, -11 * DEG, 8.4 * DEG), aim(edge, 11 * DEG, 8 * DEG)), 'top');
  const other = HOLDS['on its long edge, screen to the left, bottom end forward'][0];
  assert.equal(aimBarrel(aim(other, 0, 8 * DEG), aim(other, -11 * DEG, 8.4 * DEG), aim(other, 11 * DEG, 8 * DEG)), 'bottom');
  assert.equal(aimBarrel(aim(UPRIGHT, 0, 0), aim(UPRIGHT, -11 * DEG, 0), aim(UPRIGHT, 11 * DEG, 0)), 'back');
  assert.equal(aimBarrel(null, aim(edge, 0, 0), aim(edge, 0, 0)), null);
});

test('a side the phone hardly moved along is taken from the other side and the shape of the picture', () => {
  const least = {width: 16 * DEG, height: 9 * DEG}, centre = {yaw: 0, pitch: 0};
  const wide = size => 2 * Math.atan(1 / size / 2) / DEG;
  // Turned 24° between the corner targets but tipped only 2°: a 16:9 picture as wide as that turn says.
  const flatShots = aimMap({yaw: -12 * DEG, pitch: 1 * DEG}, {yaw: 12 * DEG, pitch: -1 * DEG}, {centre, least, aspect: 16 / 9});
  assert.deepEqual(flatShots.short, {x: false, y: true});
  close(wide(flatShots.x), 29.8, .1); close(wide(flatShots.y), 17, .15);
  // Without the shape it would have been the least height, far too small for that width.
  close(wide(aimMap({yaw: -12 * DEG, pitch: 1 * DEG}, {yaw: 12 * DEG, pitch: -1 * DEG}, {centre, least}).y), 9, .01);
  // Tipped but hardly turned: the width follows the height.
  const tallShots = aimMap({yaw: -1 * DEG, pitch: 7 * DEG}, {yaw: 1 * DEG, pitch: -7 * DEG}, {centre, least, aspect: 16 / 9});
  assert.deepEqual(tallShots.short, {x: true, y: false});
  close(wide(tallShots.x) / wide(tallShots.y), 16 / 9, .06);
  // Two good sides are left as measured.
  assert.equal(aimMap({yaw: -12 * DEG, pitch: 6 * DEG}, {yaw: 12 * DEG, pitch: -6 * DEG}, {centre, least, aspect: 16 / 9}).short, undefined);
});

test('a shot at the middle of the screen says where straight ahead is and steadies the map', () => {
  const screen = {y: -.2, w: 1.2, h: .675, d: 2.5};
  const at = (u, v) => ({yaw: Math.atan2((u - .5) * screen.w, screen.d), pitch: Math.atan2(screen.y - (v - .5) * screen.h, Math.hypot(screen.d, (u - .5) * screen.w))});
  // Three exact shots: the same map as the two corners alone give.
  const two = aimMap(at(...AIM_TARGETS[0]), at(...AIM_TARGETS[1])), three = aimMap(at(...AIM_TARGETS[0]), at(...AIM_TARGETS[1]), {centre: at(.5, .5)});
  for (const key of ['yaw', 'x', 'y', 'right', 'up']) close(three[key], two[key], 1e-9);
  assert.equal(three.short, undefined);
  // A corner shot that is a degree off moves the middle of the map by a third of that, not by half.
  const off = {yaw: at(...AIM_TARGETS[1]).yaw + 1.5 * DEG, pitch: at(...AIM_TARGETS[1]).pitch};
  const pair = aimPoint(aimMap(at(...AIM_TARGETS[0]), off), at(.5, .5)), trio = aimPoint(aimMap(at(...AIM_TARGETS[0]), off, {centre: at(.5, .5)}), at(.5, .5));
  assert.ok(Math.abs(trio[0] - .5) < Math.abs(pair[0] - .5) * .75, `${trio[0]} against ${pair[0]}`);
  // A player who stands off to one side and shoots the middle first: straight ahead is that shot.
  assert.equal(aimMap(at(...AIM_TARGETS[0]), at(...AIM_TARGETS[1]), {centre: {yaw: NaN, pitch: 0}}), null);
});

test('with a least screen size the map is never refused for shots that are too close together', () => {
  const least = {width: 16 * DEG, height: 9 * DEG}, same = {yaw: 0, pitch: 0};
  // No turn at all between the shots: the screen is the least size around them.
  const none = aimMap(same, same, {centre: same, least});
  assert.deepEqual(none.short, {x: true, y: true});
  for (const [turn, tip, u, v] of [[0, 0, .5, .5], [8 * DEG, 0, 1, .5], [-8 * DEG, 0, 0, .5], [0, 4.5 * DEG, .5, 0], [0, -4.5 * DEG, .5, 1]]) {
    const point = aimPoint(none, {yaw: turn, pitch: tip}); close(point[0], u, 1e-3); close(point[1], v, 1e-3);
  }
  // A second shot to the left of the first, and above it: the same, never a mirrored map.
  const wrong = aimMap({yaw: 5 * DEG, pitch: -3 * DEG}, {yaw: -5 * DEG, pitch: 3 * DEG}, {centre: same, least});
  assert.deepEqual(wrong.short, {x: true, y: true}); assert.ok(wrong.x > 0 && wrong.y > 0);
  assert.ok(aimPoint(wrong, {yaw: 4 * DEG, pitch: 0})[0] > .7);
  // Shots further apart than the least size are taken as they are, on each axis by itself.
  const wide = aimMap({yaw: -12 * DEG, pitch: .2 * DEG}, {yaw: 12 * DEG, pitch: -.2 * DEG}, {centre: same, least});
  assert.deepEqual(wide.short, {x: false, y: true});
  close(aimPoint(wide, {yaw: 12 * DEG, pitch: 0})[0], AIM_TARGETS[1][0], 1e-6);
  const exact = aimMap({yaw: -12 * DEG, pitch: 7 * DEG}, {yaw: 12 * DEG, pitch: -7 * DEG}, {centre: same, least});
  assert.equal(exact.short, undefined);
  // Without it the two shots must be the two corners, as before.
  assert.equal(aimMap(same, same), null); assert.equal(aimMap({yaw: 5 * DEG, pitch: -3 * DEG}, {yaw: -5 * DEG, pitch: 3 * DEG}), null);
  // A shot more than 80° to one side of straight ahead is no shot at this screen, with or without it.
  assert.equal(aimMap({yaw: -85 * DEG, pitch: 0}, {yaw: 10 * DEG, pitch: -5 * DEG}, {centre: same, least}), null);
});

test('four corner shots and the middle: exact for a screen faced squarely, closer than two corners from one side of the room', () => {
  assert.deepEqual(AIM_TARGETS, [AIM_CORNERS[0], AIM_CORNERS[2]], 'the quick line-up is the top left and bottom right of the four');
  const view = screen => (u, v) => {
    // A screen in the plane z = d (turned by `turn` about its own middle), seen from x = 0.
    const t = screen.turn || 0, px = (u - .5) * screen.w, x = screen.x + px * Math.cos(t), z = screen.d + px * Math.sin(t), y = screen.y - (v - .5) * screen.h;
    return {yaw: Math.atan2(x, z), pitch: Math.atan2(y, Math.hypot(z, x))};
  };
  const square = view({x: 0, y: -.35, w: 1.2, h: .675, d: 2.4});
  const map = aimMap(AIM_CORNERS.map(c => square(...c)), {centre: square(.5, .5)});
  assert.ok(map.sides, 'each half has its own size');
  for (const [u, v] of [[.5, .5], ...AIM_CORNERS, [.25, .7], [.02, .97], [.98, .03]]) {const p = aimPoint(map, square(u, v)); close(p[0], u, 1e-6); close(p[1], v, 1e-6);}
  // The list form with two shots is the two-corner map.
  assert.deepEqual(aimMap(AIM_TARGETS.map(c => square(...c)), {centre: square(.5, .5)}), aimMap(square(...AIM_TARGETS[0]), square(...AIM_TARGETS[1]), {centre: square(.5, .5)}));
  // Sitting well to one side: the screen 1 m to the right of straight ahead, so its near half
  // looks larger than its far half. Two corners give the whole screen one size; four give each
  // half its own, and the aim between the targets is closer.
  const aside = view({x: 1, y: -.35, w: 1.2, h: .675, d: 2.4, turn: 0});
  const two = aimMap(aside(...AIM_TARGETS[0]), aside(...AIM_TARGETS[1]), {centre: aside(.5, .5)}), four = aimMap(AIM_CORNERS.map(c => aside(...c)), {centre: aside(.5, .5)});
  const worst = m => Math.max(...[[.25, .5], [.75, .5], [.3, .3], [.7, .7], [.25, .8], [.8, .2]].map(([u, v]) => {const p = aimPoint(m, aside(u, v)); return Math.hypot(p[0] - u, p[1] - v);}));
  assert.ok(worst(four) < worst(two) * .75, `four corners ${worst(four).toFixed(4)}, two ${worst(two).toFixed(4)}`);
  // A shaky hand: every shot half a degree off at random. Over many line-ups, four corners miss by less.
  let seed = 7;
  const rnd = () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296 - .5;};
  const shake = a => ({yaw: a.yaw + rnd() * DEG, pitch: a.pitch + rnd() * DEG});
  let twoErr = 0, fourErr = 0;
  for (let i = 0; i < 300; i++) {
    const centre = shake(square(.5, .5)), shots = AIM_CORNERS.map(c => shake(square(...c)));
    const m2 = aimMap(shots[0], shots[2], {centre}), m4 = aimMap(shots, {centre});
    for (const [u, v] of [[.2, .25], [.8, .25], [.8, .75], [.2, .75]]) {const a = aimPoint(m2, square(u, v)), b = aimPoint(m4, square(u, v)); twoErr += Math.hypot(a[0] - u, a[1] - v); fourErr += Math.hypot(b[0] - u, b[1] - v);}
  }
  assert.ok(fourErr < twoErr * .9, `shaky shots: four corners ${(fourErr / 1200).toFixed(4)}, two ${(twoErr / 1200).toFixed(4)} of the screen`);
});

test('four corners: a half measured the wrong way is taken from the other half; the middle shot is needed', () => {
  const at = (u, v) => ({yaw: (u - .5) * 30 * DEG, pitch: -(v - .5) * 17 * DEG});
  const shots = AIM_CORNERS.map(c => at(...c)), centre = at(.5, .5);
  // The top right shot taken far to the left of the middle: the right half comes from the right
  // corner below it; with nothing right of the middle at all, it is taken from the left half.
  const odd = aimMap([shots[0], at(.2, .14), shots[2], shots[3]], {centre});
  assert.ok(odd.sides.right > 0 && !odd.short, 'one good corner on a side is enough');
  const none = aimMap([shots[0], at(.2, .14), at(.3, .86), shots[3]], {centre, least: {width: 16 * DEG, height: 9 * DEG}});
  assert.equal(none.sides.right, none.sides.left); assert.deepEqual(none.short, {x: true, y: false});
  // Shots too close together are never refused with `least`; the screen is taken that size.
  const tiny = AIM_CORNERS.map(([u, v]) => ({yaw: (u - .5) * 4 * DEG, pitch: -(v - .5) * 2 * DEG}));
  const small = aimMap(tiny, {centre, least: {width: 16 * DEG, height: 9 * DEG}, aspect: 16 / 9});
  close(2 * Math.atan((.5 / small.sides.left + .5 / small.sides.right) / 2) / DEG, 16, .01); assert.equal(small.short.x, true);
  assert.equal(aimMap(shots, {}), null, 'four corners need the middle shot');
  assert.equal(aimMap(shots.slice(0, 3), {centre}), null, 'three corners are neither line-up');
  assert.equal(aimMap([...shots.slice(0, 3), null], {centre}), null);
});

