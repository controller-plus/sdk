// Shooter Demo with a real browser phone held like a gun (on its long edge, the screen to the
// left): three shots line the gun up, a shot knocks a can off the fence, CALIBRATE pauses the
// round, and the phone's LCD and the TV say what happens.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {startShooterHost} from '../examples/games/shooter-host.mjs';
import {RULES} from '../examples/games/shooter.mjs';
import {project} from '../examples/games/shooter-range.mjs';
import {browserAngles} from './racket-hand-fixture.mjs';
import {AIM_TARGETS, multiplyQuaternion} from '../src/remote.mjs';

const captures = process.env.SHOOTER_CAPTURE_DIR;
const chrome = await findChrome();
const still = phone => phone.deviceMotion({rotationRate: {alpha: 0, beta: 0, gamma: 0}, acceleration: {x: 0, y: 0, z: 0}});
async function save(page, name) {if (captures) {await mkdir(captures, {recursive: true}); await page.screenshot(path.join(captures, name + '.png'));}}
// A TV 1.2 m wide, 2.5 m away, its middle a little below the hand: the pose that points at a spot of it.
const TV = {w: 1.2, h: .675, d: 2.5, y: -.2}, about = (axis, a) => [...axis.map(v => v * Math.sin(a / 2)), Math.cos(a / 2)];
const pointing = (u, v) => {
  const x = (u - .5) * TV.w, y = TV.y - (v - .5) * TV.h, yaw = Math.atan2(x, TV.d), pitch = Math.atan2(y, Math.hypot(TV.d, x));
  // On its long edge with its top end towards the TV and its screen to the left (80° of the
  // quarter turn, as a hand holds it), then turned and tipped to point at the spot.
  return browserAngles(multiplyQuaternion(about([0, 0, 1], -yaw), multiplyQuaternion(about([1, 0, 0], pitch), about([0, 1, 0], -80 * Math.PI / 180))));
};
const reading = phone => phone.evaluate("document.querySelector('.remote-readout').textContent");

test('Shooter: a real browser phone lines the gun up with three shots, hits a can and recalibrates', {skip: !chrome && 'Chrome is not installed', timeout: 120000}, async () => {
  const app = await startShooterHost({manual: true, port: Number(process.env.SHOOTER_TEST_PORT || 49235)});
  try {await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
    const phone = await driver.openPhone(app.host.credentials().joinURL, {name: 'Player', width: 390, height: 844, orientation: 'portrait'});
    const seat = await phone.ready(), state = () => app.game.public;
    await phone.evaluate("document.documentElement.classList.remove('welcoming')");
    assert.equal((await phone.snapshot()).mode, 'remote');
    // Game time moves only when asked, while the phone's inputs arrive when they arrive.
    const play = async (seconds, until = null) => {for (let t = 0; t < seconds && !(until && until()); t += .05) {await delay(25); app.advance(.05);}};
    const aimAt = async (u, v) => {
      const before = app.inputs.get(seat.playerId);
      await phone.orientation(pointing(u, v)); await still(phone);
      await waitFor(() => app.inputs.get(seat.playerId) !== before, {message: 'the new pose reaches the host'});
    };
    const fire = async (id = 'face.south', index = 0) => {
      await phone.press(id); await waitFor(() => app.inputs.get(seat.playerId)?.buttons[index] > .5); app.advance(.02);
      await phone.release(); await waitFor(() => app.inputs.get(seat.playerId)?.buttons[index] < .5); app.advance(.02);
    };
    app.advance(.04); app.binding.sync(true);
    await waitFor(async () => /TAP MOTION ON PHONE/.test(await reading(phone)));
    const keys = Object.fromEntries((await phone.controls()).map(c => [c.id, c]));
    assert.ok(keys['face.south'] && keys['face.east'], 'FIRE and CALIBRATE are on the phone');
    assert.equal(await phone.evaluate("[...document.querySelectorAll('.remote-key')].map(b=>b.textContent.trim()).join('|')"), 'Fire|Calibrate');
    const page = await driver.openPage(app.origin + '/sdk/examples/games/shooter.html');
    await page.waitFor("window.shooterFrame?.id==='shooter-demo'");
    await save(phone, 'phone-motion-off'); await save(page, 'tv-motion-off');

    // Sensors on, through the phone's own MOTION key.
    await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=>'granted';DeviceMotionEvent.requestPermission=async()=>'granted';})()");
    await waitFor(() => phone.evaluate("!document.getElementById('status-motion').hidden"));
    const motionKey = await phone.evaluate("(()=>{const r=document.getElementById('status-motion').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
    await phone.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{id: 711, x: motionKey[0], y: motionKey[1]}]});
    await phone.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
    await waitFor(async () => (await phone.motion())?.tilt === 'on', {message: 'The phone MOTION key did not enable sensors'});
    await phone.orientation(pointing(.5, .5)); await still(phone);
    await phone.evaluate("window.shooterSensorLoop=setInterval(()=>controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}}),30)");
    await waitFor(() => app.inputs.get(seat.playerId)?.motion?.orientation);

    // Three targets, one at a time: the phone's LCD and the TV name the one to shoot. Nothing
    // moves on by itself, and the phone is not asked to stand upright or to centre itself.
    await play(.3); app.binding.sync(true);
    await waitFor(async () => /AIM AT THE TARGET.*IN THE MIDDLE/s.test(await reading(phone)));
    const notice = await phone.evaluate("document.querySelector('.remote-notice')?.textContent || ''");
    // The calibration screen can show the separate connection badge while it is receiving input.
    assert.ok(notice === '' || /^N[1-6] · MENU FOR DETAILS$/.test(notice), 'expected no posture prompt, got ' + notice);
    // The Remote's own cues for the upright pose are gone too: this phone lies flat, and a Remote
    // without hold: 'point' would say HOLD UPRIGHT TO CENTER under the 3D phone.
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.live"), 'true');
    // The glass shows the line-up instead: a person aiming at the target, never the upright cue.
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"), 'lineup');
    assert.equal(await phone.evaluate("document.querySelector('.remote-motion-footer').textContent"), "SHOOT IT HOW YOU'LL PLAY", 'no HOLD UPRIGHT TO CENTER in the glass');
    assert.equal(await phone.evaluate("getComputedStyle(document.querySelector('.remote-centre')).visibility"), 'hidden', 'no CENTER lamp');
    await page.waitFor("window.shooterFrame?.stage==='centre'"); await save(page, 'tv-target-1'); await save(phone, 'phone-target-1');
    await play(1); assert.equal(state().stage, 'centre');
    await play(.4); await fire();   // (the phone already points at the middle)
    assert.equal(state().stage, 'corner1');
    app.binding.sync(true); await waitFor(async () => /AT THE TOP LEFT/.test(await reading(phone)));
    await page.waitFor("window.shooterFrame?.stage==='corner1'"); await save(page, 'tv-target-2');
    await aimAt(...AIM_TARGETS[0]); await play(.4); await fire();
    assert.equal(state().stage, 'corner2');
    app.binding.sync(true); await waitFor(async () => /AT THE BOTTOM RIGHT/.test(await reading(phone)));
    await page.waitFor("window.shooterFrame?.stage==='corner2'"); await save(page, 'tv-target-3');
    await aimAt(...AIM_TARGETS[1]); await play(.4); await fire();
    assert.equal(state().stage, 'countdown'); assert.equal(state().calibrated, true); assert.equal(state().lineup.short, '');
    assert.equal(state().axis, 'top', 'on its edge, the top end is the barrel (its back points sideways)');
    await page.waitFor("window.shooterFrame?.stage==='countdown'"); await save(page, 'tv-count');
    // The crosshair is where the phone points on this TV.
    await aimAt(.3, .7); await play(.5);
    assert.ok(Math.abs(state().aim[0] - .3) < .01 && Math.abs(state().aim[1] - .7) < .01, `aim ${state().aim}`);
    // The crosshair on the TV is drawn from the phone's own pose, at the same spot.
    await page.waitFor("window.shooterFrame?.stage==='countdown'&&!!window.shooterFrame?.drawPose"); await delay(120);
    const drawn = await page.evaluate('(()=>{const s=window.shooterStats;return [s.crosshair[0]/s.field.w-s.field.x/s.field.w,s.crosshair[1]/s.field.h-s.field.y/s.field.h]})()');
    assert.ok(Math.abs(drawn[0] - .3) < .012 && Math.abs(drawn[1] - .7) < .012, `the drawn crosshair is at ${drawn}`);
    await play(4, () => state().stage === 'play'); assert.equal(state().stage, 'play');

    // A can: point at it, fire, and it is in the air with 10 points.
    await play(.5);
    const can = state().targets[2], [u, v] = project([can.x, can.y, can.z]);
    await aimAt(u, v); await play(.4); await fire();
    assert.equal(state().score, 10); assert.equal(can.phase, 'air'); assert.equal(state().ammo, RULES.shots - 1);
    app.binding.sync(true);
    await waitFor(async () => (await phone.feedback()).some(e => e.frame.cue === 'game.hit'), {message: 'the shot is felt on the phone'});
    await waitFor(async () => /SCORE 10/.test(await reading(phone)), {message: 'the score reaches the LCD'});
    await page.waitFor("window.shooterFrame?.score===10"); await delay(60); await save(page, 'tv-can-in-the-air'); await save(phone, 'phone-play');
    const stats = await page.evaluate('window.shooterStats');
    assert.ok(stats.sounds.gunshot >= 1 && stats.sounds.tink >= 1, 'the shot and the can are heard: ' + JSON.stringify(stats.sounds));
    assert.equal(stats.cans, 5);

    // CALIBRATE: the round waits for the whole line-up, then a count from 3.
    await play(.3); const clock = state().clock;
    await fire('face.east', 1);
    assert.equal(state().stage, 'centre'); assert.equal(state().after, 'resume');
    for (const [u, v] of [[.5, .5], ...AIM_TARGETS]) {await aimAt(u, v); await play(.4); await fire();}
    assert.equal(state().stage, 'countdown'); assert.equal(state().clock, clock, 'the clock stood still');
    await page.waitFor("window.shooterFrame?.stage==='countdown'"); await save(page, 'tv-count-after-recalibrate');
    await play(4, () => state().stage === 'play'); assert.equal(state().stage, 'play');
    assert.deepEqual(app.errors, []);
    await page.close();
  });} finally {await app.close();}
});
