// Run and Gun Demo with a real browser phone held like a gun, in landscape: the stick sits in the
// far top corner, a controller's stick with room round it; five shots line the gun up; then one
// thumb walks with the stick while the phone points the view (the crosshair stays in the middle)
// and the other thumb fires.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {startRunAndGunHost} from '../examples/games/run-and-gun-host.mjs';
import {RULES} from '../examples/games/run-and-gun.mjs';
import {START, SPOTS, eyes, seeFrom} from '../examples/games/town.mjs';
import {boardMiddle} from '../examples/games/town-play.mjs';
import {browserAngles} from './racket-hand-fixture.mjs';
import {AIM_CORNERS, multiplyQuaternion} from '../src/remote.mjs';

const captures = process.env.RUN_AND_GUN_CAPTURE_DIR;
const chrome = await findChrome();
const still = phone => phone.deviceMotion({rotationRate: {alpha: 0, beta: 0, gamma: 0}, acceleration: {x: 0, y: 0, z: 0}});
async function save(page, name) {if (captures) {await mkdir(captures, {recursive: true}); await page.screenshot(path.join(captures, name + '.png'));}}
// A TV 1.2 m wide, 2.5 m away, its middle a little below the hand: the pose that points at a spot
// of it, on its long edge with its top end towards the TV and its screen to the left.
const TV = {w: 1.2, h: .675, d: 2.5, y: -.2}, about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
const pointing = (u, v) => {
  const x = (u - .5) * TV.w, y = TV.y - (v - .5) * TV.h, yaw = Math.atan2(x, TV.d), pitch = Math.atan2(y, Math.hypot(TV.d, x));
  return browserAngles(multiplyQuaternion(about([0, 0, 1], -yaw), multiplyQuaternion(about([1, 0, 0], pitch), about([0, 1, 0], -80 * Math.PI / 180))));
};
const reading = phone => phone.evaluate("document.querySelector('.remote-readout').textContent");

test('Run and Gun: a real browser phone held sideways walks the town with its corner stick while it aims, turns and fires', {skip: !chrome && 'Chrome is not installed', timeout: 150000}, async () => {
  const app = await startRunAndGunHost({manual: true, port: Number(process.env.RUN_AND_GUN_TEST_PORT || 49237)});
  try {await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
    const phone = await driver.openPhone(app.host.credentials().joinURL, {name: 'Player', width: 844, height: 390, orientation: 'landscape'});
    const seat = await phone.ready(), state = () => app.game.public;
    await phone.evaluate("document.documentElement.classList.remove('welcoming')");
    assert.equal((await phone.snapshot()).mode, 'remote');
    const play = async (seconds, until = null) => {for (let t = 0; t < seconds && !(until && until()); t += .05) {await delay(25); app.advance(.05);}};
    const input = () => app.inputs.get(seat.playerId);
    const aimAt = async (u, v) => {
      const before = input();
      await phone.orientation(pointing(u, v)); await still(phone);
      await waitFor(() => input() !== before, {message: 'the new pose reaches the host'});
    };
    const fire = async () => {
      await phone.press('face.south'); await waitFor(() => input()?.buttons[0] > .5); app.advance(.02);
      await phone.release('face.south'); await waitFor(() => input()?.buttons[0] < .5); app.advance(.02);
    };
    app.advance(.04); app.binding.sync(true);
    await waitFor(async () => /TAP MOTION ON PHONE/.test(await reading(phone)));

    // The Remote as this game asks for it: FIRE and CALIBRATE by the hand; the stick in the very
    // corner of the other end, drawn as a controller's (a well and a ridged cap), with at least 40
    // pixels between it and the status screens and small keys.
    const keys = Object.fromEntries((await phone.controls()).map(c => [c.id, c]));
    assert.ok(keys['face.south'] && keys['face.east'] && keys['stick.left'], 'FIRE, CALIBRATE and the stick are on the phone');
    assert.equal(await phone.evaluate("[...document.querySelectorAll('.remote-key')].map(b=>b.textContent.trim()).join('|')"), 'Fire|Calibrate');
    const boxes = await phone.evaluate("(()=>{const b=s=>{const r=document.querySelector(s).getBoundingClientRect();return [r.left,r.top,r.right,r.bottom].map(Math.round)};return {stick:b('.remote-stick'),lcd:b('.remote-top'),keys:b('.remote-keys'),aim:b('.remote-aim'),body:b('.remote-shell'),ridges:getComputedStyle(document.querySelector('.remote-stick-cap'),'::before').backgroundImage,dish:getComputedStyle(document.querySelector('.remote-stick-cap'),'::after').boxShadow}})()");
    assert.ok(boxes.stick[0] - boxes.body[0] <= 32 && boxes.stick[1] - boxes.body[1] <= 28, `the stick is in the corner: ${JSON.stringify(boxes)}`);
    assert.ok(boxes.stick[2] - boxes.stick[0] >= 140, `as large as a controller's: ${boxes.stick[2] - boxes.stick[0]} pixels`);
    for (const name of ['lcd', 'keys', 'aim']) assert.ok(boxes[name][0] - boxes.stick[2] >= 39, `${name} starts ${boxes[name][0] - boxes.stick[2]} pixels from the stick`);
    assert.match(boxes.ridges, /repeating-conic-gradient/); assert.match(boxes.dish, /inset/);
    const [fx, fy] = keys['face.south'].center;
    assert.ok(fx > 844 * .7 && fy < 390 / 2, `FIRE is at the top by the hand: ${fx}, ${fy}`);
    // A thumb that lands a little outside the well still takes the stick.
    const [sx, sy] = keys['stick.left'].center, r = (boxes.stick[2] - boxes.stick[0]) / 2;
    await phone.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{id: 801, x: sx + r + 12, y: sy}]});
    await waitFor(() => input()?.axes[0] > .9, {message: 'a touch beside the well pushes the stick'});
    await phone.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await waitFor(() => Math.abs(input()?.axes[0]) < .05);
    const page = await driver.openPage(app.origin + '/sdk/examples/games/shooter.html');
    await page.waitFor("window.shooterFrame?.id==='run-and-gun-demo'");
    // The page names itself once its scene has loaded, a moment after the first frame.
    await page.waitFor("document.title.startsWith('Run and Gun Demo')");
    assert.equal(await page.evaluate('document.title'), 'Run and Gun Demo · Controller+');
    await save(phone, 'phone-sideways'); await save(page, 'tv-motion-off');

    // Sensors on, through the phone's own MOTION key.
    await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=>'granted';DeviceMotionEvent.requestPermission=async()=>'granted';})()");
    await waitFor(() => phone.evaluate("!document.getElementById('status-motion').hidden"));
    const motionKey = await phone.evaluate("(()=>{const r=document.getElementById('status-motion').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
    await phone.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{id: 711, x: motionKey[0], y: motionKey[1]}]});
    await phone.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await waitFor(async () => (await phone.motion())?.tilt === 'on', {message: 'The phone MOTION key did not enable sensors'});
    await phone.orientation(pointing(.5, .5)); await still(phone);
    await phone.evaluate("window.gunSensorLoop=setInterval(()=>controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}}),30)");
    await waitFor(() => input()?.motion?.orientation);

    // Five targets: the middle and the four corners; the TV shows how to hold the phone meanwhile.
    await play(.3); app.binding.sync(true);
    await waitFor(async () => /AIM AT THE TARGET.*IN THE MIDDLE/s.test(await reading(phone)));
    await page.waitFor("window.shooterFrame?.stage==='centre'"); await save(page, 'tv-target-1');
    // The phone's aim glass shows a person aiming at the same target.
    await waitFor(async () => (await phone.evaluate("document.querySelector('.remote-aim').dataset.page")) === 'lineup', {message: 'the aim glass shows the line-up'});
    assert.equal(await phone.evaluate("document.querySelector('.remote-motion-title').textContent"), 'AIM AT THE TV');
    assert.match(await phone.evaluate("document.querySelector('.remote-lineup').getAttribute('aria-label')"), /aiming the phone at the target on the TV/);
    await save(phone, 'phone-lineup');
    await play(.4); await fire();   // (the phone already points at the middle)
    for (const [u, v] of AIM_CORNERS) {await aimAt(u, v); await play(.4); await fire();}
    assert.equal(state().stage, 'countdown'); assert.equal(state().calibrated, true); assert.equal(state().lineup.short, '');

    // The count is the moment to try the stick: up walks forward, towards the saloon.
    await aimAt(.5, .5); await play(.2);
    await phone.stick(0, -1); await waitFor(() => input()?.axes[1] < -.9, {message: 'the stick reaches the host'});
    await play(.5);
    assert.ok(state().hero.z < START.z - 1 && Math.abs(state().hero.x - START.x) < .05, `up on the stick walks forward: ${state().hero.x}, ${state().hero.z}`);
    assert.equal(state().hero.yaw, 0, 'the crosshair in the middle turns nothing');
    await page.waitFor("window.shooterFrame?.stage==='countdown'"); await delay(80); await save(page, 'tv-count'); await save(phone, 'phone-stick-held');
    await phone.release('stick.left'); await waitFor(() => Math.hypot(input()?.axes[0], input()?.axes[1]) < .05);
    await play(4, () => state().stage === 'play'); assert.equal(state().stage, 'play');

    // The first outlaw stands in front. Both thumbs at once: the stick walks to the left while the
    // phone aims at the board; FIRE knocks it down.
    await play(2, () => state().boards.some(b => b.phase === 'up')); await play(RULES.board.rise + .1);
    const board = state().boards.find(b => b.phase === 'up'), from = state().hero.x;
    await phone.stick(-1, 0); await waitFor(() => input()?.axes[0] < -.9);
    await play(.3);
    // Where the board is in the view straight ahead (the phone at the middle of the screen): the
    // phone pointed there brings it under the crosshair.
    const ahead = () => eyes({...state().hero, yaw: state().hero.base, pitch: state().hero.tilt});
    const [u, v] = seeFrom(ahead(), boardMiddle(SPOTS[board.spot]));
    assert.ok(u > .2 && u < .8, `the board is in the middle of the view: ${u}`);
    await aimAt(u, v); await play(.1);
    const [u2, v2] = seeFrom(ahead(), boardMiddle(SPOTS[board.spot])); await aimAt(u2, v2); await play(.05);
    assert.deepEqual(state().aim, [.5, .5], 'the crosshair is in the middle');
    assert.ok(state().hero.x < from - .5, `walked while the phone aimed: ${from} to ${state().hero.x}`);
    assert.equal(state().lock, 'outlaw');
    await fire();
    assert.equal(board.phase, 'shot'); assert.ok(state().score >= RULES.board.points); assert.equal(state().ammo, RULES.shots - 1);
    assert.ok(Math.abs(input().axes[0] + 1) < .1, 'the stick is still held after the shot');
    await phone.release('stick.left');
    await page.waitFor(`window.shooterFrame?.score===${state().score}`); await delay(60); await save(page, 'tv-outlaw-shot');

    // Turning: the phone pointed past the right side of the screen turns the heading right.
    const base = state().hero.base; await aimAt(1.3, .5); await play(.6);
    assert.ok(state().hero.base > base + .5, `turned from ${base} to ${state().hero.base}`);
    await aimAt(.5, .5); await play(.3); await delay(60); await save(page, 'tv-turned');
    app.binding.sync(true);
    await waitFor(async () => /SCORE \d+/.test(await reading(phone)), {message: 'the score reaches the LCD'});
    await save(phone, 'phone-play');
    const stats = await page.evaluate('window.shooterStats');
    assert.equal(stats.renderer, 'run-and-gun-3d'); assert.equal(stats.gun, 'revolver');
    assert.ok(stats.sounds.gunshot >= 1 && stats.sounds.board >= 1, 'the shot and the board are heard: ' + JSON.stringify(stats.sounds));
    assert.deepEqual(app.errors, []); assert.deepEqual(driver.errors?.() || [], []);
    await page.close();
  });} finally {await app.close();}
});
