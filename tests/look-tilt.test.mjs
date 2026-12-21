import test from 'node:test';
import assert from 'node:assert/strict';
import { REST_LIGHT, TILT, tiltTarget, createLightFilter, lightMoved, reactsToTilt, screenGravity, sheenShift } from '../web/look-tilt.mjs';
import { METAL_MOVE } from '../web/gamepad-paint.mjs';
import { padTheme } from '../web/finish-catalogue.mjs';

const rad = d => d * Math.PI / 180;
/** Gravity in the picture's axes for a phone leaned `lean` degrees back from upright and rolled `roll` degrees (right side down). */
const pose = (lean, roll = 0) => [Math.sin(rad(roll)), -Math.cos(rad(roll)) * Math.cos(rad(lean)), -Math.cos(rad(roll)) * Math.sin(rad(lean))];
const near = (a, b, d = 1e-9) => assert.ok(Math.abs(a - b) <= d, `${a} is not ${b}`);

test('the usual hold is the still look, and the light runs to its bounds and stops there', () => {
  const rest = tiltTarget(pose(TILT.rest));
  near(rest.x, 0); near(rest.y, 0, 1e-12);
  near(tiltTarget(pose(TILT.rest, 12.5)).x, Math.asin(Math.sin(rad(12.5))) / rad(TILT.roll));
  assert.equal(tiltTarget(pose(TILT.rest, 40)).x, 1);
  assert.equal(tiltTarget(pose(TILT.rest, -40)).x, -1);
  near(tiltTarget(pose(TILT.rest + 12.5)).y, .5, 1e-12);
  assert.equal(tiltTarget(pose(90)).y, 1, 'flat on a table');
  assert.equal(tiltTarget(pose(0)).y, -1, 'upright');
  assert.deepEqual(tiltTarget([0, 0, 0]), { x: 0, y: 0 });
});

test('the screen and the page turn the phone\'s axes into the picture\'s', () => {
  // Held level in landscape, top to the left (screen.orientation.angle 90): gravity points down the picture.
  const flatTop = screenGravity(90, 0, 0, 0); near(flatTop[1], -1, 1e-12);
  const landscape = screenGravity(0, -90, 90, 0); // gamma -90: the phone's right side up
  near(landscape[0], 0, 1e-12); near(landscape[1], -1, 1e-12);
  const turned = screenGravity(0, -90, 0, 90); // the same hold with the page turned instead of the screen
  near(turned[0], 0, 1e-12); near(turned[1], -1, 1e-12);
});

test('the light glides from the still look and the sheen\'s move settles once the phone is still', () => {
  const f = createLightFilter(), target = { x: .6, y: -.4 };
  const first = f.step(target, 1 / 60);
  assert.ok(first.x > 0 && first.x < .1, 'starts near the still look, not at the pose');
  assert.equal(first.mx, 0); assert.equal(first.my, 0);
  let light = first; for (let i = 0; i < 60; i++) light = f.step(target, 1 / 60);
  near(light.x, .6, .01); near(light.y, -.4, .01);
  // A move: the sheen follows it, then drifts back to its own sweep.
  const moved = f.step({ x: .9, y: -.4 }, 1 / 60);
  for (let i = 0; i < 20; i++) light = f.step({ x: .9, y: -.4 }, 1 / 60);
  assert.ok(light.mx > .1, 'the sheen follows a move');
  for (let i = 0; i < 600; i++) light = f.step({ x: .9, y: -.4 }, 1 / 60);
  assert.ok(Math.abs(light.mx) < TILT.step / 2 && Math.abs(light.my) < TILT.step / 2, 'still again after ten seconds');
  near(light.x, .9, 1e-6);
  assert.ok(moved.mx > 0);
});

test('only a change worth a frame redraws, and the reacting looks are the shiny ones', () => {
  assert.equal(lightMoved(REST_LIGHT, { x: TILT.step / 2, y: 0, mx: 0, my: 0 }), false);
  assert.equal(lightMoved(REST_LIGHT, { x: 0, y: TILT.step, mx: 0, my: 0 }), true);
  for (const id of ['gold', 'chrome', 'gunmetal', 'gold-camo', 'royal', 'cherry', 'crystal', 'blue-camo']) assert.ok(reactsToTilt(padTheme(id)), id);
  for (const id of ['classic', 'graphite', 'sand', 'galaxy', 'neon', 'rainbow']) assert.ok(!reactsToTilt(padTheme(id)), id);
  assert.equal(sheenShift(REST_LIGHT), 0);
  assert.equal(sheenShift({ mx: 1, my: 1 }), .6);
  assert.equal(sheenShift({ mx: -1, my: -1 }), -.6);
  // The metal's light moves a little and no further: an eighth of the height, eight degrees, six percent sideways.
  assert.deepEqual({ ...METAL_MOVE }, { lean: .08, turn: 8, slide: .06, lean2: .14 });
});
