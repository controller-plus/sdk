import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {withControllerTest, findChrome, waitFor} from '../testing/index.mjs';
import {startDemoHost} from '../examples/games/demo-host.mjs';
import {reviewFixture} from './demo-review-fixture.mjs';

// First play of the two flight games through a real browser phone. Set FLIGHT_GAMES_ARTIFACTS to
// a folder to keep the TV and phone pictures.
const chrome = await findChrome(), out = process.env.FLIGHT_GAMES_ARTIFACTS;
const options = {skip: !chrome && 'Chrome is required', timeout: 240000};
const shot = async (page, name) => {if (out) await page.screenshot(path.join(out, name + '.png'));};
async function sensors(phone, beta, gamma) {
  await phone.evaluate(`(() => {window.flightOrientation={alpha:0,beta:${beta},gamma:${gamma}};
    window.flightSensorTimer ||= setInterval(()=>controllerPlusTest.orientation(window.flightOrientation),100);})()`);
  await phone.orientation({alpha: 0, beta, gamma});
  await phone.deviceMotion({rotationRate: {alpha: 0, beta: 0, gamma: 0}, acceleration: {x: 0, y: 0, z: 0}, interval: 16});
}
// In landscape, turning the phone like a wheel changes beta (right is positive); tipping its top
// toward you changes gamma, further below the levelled -60 to climb.
// Every word the TV canvas draws in one frame.
const words = (page, frame = 'demo.frame()') => page.evaluate(`(async()=>{
  const c=document.querySelector('canvas').getContext('2d');
  if(!window.flightWords){window.flightWords=[];const fill=c.fillText.bind(c);c.fillText=(v,...a)=>{flightWords.push(String(v));return fill(v,...a);};}
  flightWords.length=0;await ${frame};return flightWords.join(' | ');
})()`);

test('Plane Demo first play: tilt help, a ring in the first seconds, and tilt that visibly works', options, async () => {
  if (out) await mkdir(out, {recursive: true});
  const app = await startDemoHost({gameId: 'plane-demo', manual: true, firstPort: 49240, lastPort: 49249});
  const proof = {};
  try {
    await withControllerTest({timeoutMs: 30000}, async driver => {
      const page = await driver.openPage(app.origin, {width: 1920, height: 1080});
      await page.waitFor('demo.stats()?.triangles > 0');
      const phone = await driver.openPhone(app.joinURL, {name: 'Pilot', orientation: 'landscape', width: 844, height: 390});
      const seat = await phone.ready(), id = seat.playerId, p = () => app.game.public.vehicle;
      await waitFor(async () => (await phone.snapshot()).mode === 'flight');
      const settle = () => page.evaluate('(async()=>{let s;for(let i=0;i<300;i++){s=await demo.frame();if(!s?.pending)break;}return s;})()');
      await settle();
      // Chrome needs no permission. Tilt is on before the first reading.
      await waitFor(async () => (await phone.snapshot()).view.instruments.lcd.at(-1) === 'MOVE YOUR PHONE');
      assert.equal((await phone.motion()).tilt, 'on');
      let text = await words(page);
      assert.match(text, /TILT ON/);
      assert.match(text, /Move your phone a little/);
      const first = await phone.snapshot();
      assert.deepEqual(first.view.faceLabels, {'face.south': 'FIRE', 'face.east': 'BRAKE', 'face.west': 'STEADY', 'face.north': 'BOOST'});
      await shot(page, 'plane-01-waiting-tv-1920x1080'); if (out) await phone.screenshot(path.join(out, 'plane-01-waiting-phone-844x390.png'));
      // Tilt on and levelled: the TV says so and teaches the first thing.
      await sensors(phone, 0, -60);
      await waitFor(() => p().motion.tilt === 'on' && p().motion.receiving);
      await phone.tap('calibrate'); await sensors(phone, 0, -60);
      await waitFor(() => Math.abs(app.binding.inputs[id]?.axes[0] || 0) < .02);
      text = await words(page);
      assert.match(text, /TILT ON/); assert.match(text, /Fly through the ring/);
      await shot(page, 'plane-02-tilt-on-first-ring-tv-1920x1080');
      // Hands still: the ring in the cloud straight ahead is passed within five seconds.
      for (let i = 0; i < 300 && !p().rings.passed; i++) app.advance(1 / 60);
      proof.firstRingAt = app.game.public.time;
      assert.equal(p().rings.passed, 1); assert.ok(proof.firstRingAt < 5, `first ring at ${proof.firstRingAt}`);
      text = await words(page);
      // A first ring flown on the clean line counts as CLEAN x1 (the clean-line chain), otherwise RING 1.
      assert.match(text, /RING 1|CLEAN x1/); assert.match(text, /Tilt left or right to turn/);
      await shot(page, 'plane-03-ring-one-tv-1920x1080');
      app.binding.sync();
      await waitFor(async () => /RINGS 1/.test((await phone.snapshot()).view.instruments.lcd[0]), {message: 'the phone counts the ring'});
      // Tilt right: the plane banks and turns, the TV's phone picture turns with it, and the
      // phone's attitude dial shows the plane's real bank.
      const yaw = p().yaw;
      await sensors(phone, 18, -60); await waitFor(() => app.binding.inputs[id]?.axes[0] > .35, {message: 'a right tilt reaches the game'});
      app.advance(1);
      assert.ok(p().roll > .3 && p().yaw < yaw - .2, 'right tilt banks and turns right');
      assert.ok(p().input.x > .35, 'the TV draws what the phone sends');
      app.binding.sync();
      await waitFor(async () => (await phone.snapshot()).view.instruments.attitude.roll > 15, {message: 'the attitude dial banks'});
      await page.evaluate('demo.frame()'); await shot(page, 'plane-04-tilt-right-tv-1920x1080');
      for (const orientation of ['landscape', 'portrait']) {
        await phone.rotate(orientation); if (out) await phone.screenshot(path.join(out, `plane-04-tilt-right-phone-${orientation}.png`));
      }
      await phone.rotate('landscape');
      // Pull all the way back, high up: a named loop.
      // Level the phone a little flatter first, so a full pull stays within the sensor's range.
      await sensors(phone, 0, -50); await phone.tap('calibrate'); await sensors(phone, 0, -50);
      await waitFor(() => Math.abs(app.binding.inputs[id]?.axes[1] || 0) < .05, {message: 'levelled again'});
      p().y = 900; await sensors(phone, 0, -88); await waitFor(() => app.binding.inputs[id]?.axes[1] > .92, {message: 'a full pull reaches the game'});
      for (let i = 0; i < 300 && !p().tricks.loops; i++) app.advance(1 / 60);
      assert.equal(p().tricks.loops, 1);
      text = await words(page); assert.match(text, /LOOP!/);
      await shot(page, 'plane-05-loop-tv-1920x1080');
      assert.deepEqual(page.errors(), []); assert.deepEqual(phone.errors(), []); assert.deepEqual(app.errors, []);
      proof.state = app.game.public; proof.stats = await page.evaluate('demo.stats()');
    });
  } finally {await app.close();}
  if (out) await writeFile(path.join(out, 'plane-first-play.json'), JSON.stringify(proof, null, 1));
});

test('Sky Slalom first play: countdown, worded keys, tilt help, and a ring through in seconds', options, async () => {
  if (out) await mkdir(out, {recursive: true});
  const fx = await reviewFixture(), proof = {};
  try {
    await withControllerTest({timeoutMs: 30000}, async driver => {
      const phone = await driver.openPhone(fx.host.credentials().joinURL, {name: 'Pilot', orientation: 'landscape', width: 844, height: 390});
      const seat = await phone.ready(), id = seat.playerId;
      // Like Safari: it does not know the sensors' names, so the first touch has to ask.
      await phone.evaluate("(()=>{for(const api of [DeviceMotionEvent,DeviceOrientationEvent])api.requestPermission=async()=>'granted';navigator.permissions.query=async()=>{throw new TypeError('Unknown name');};return true;})()");
      fx.start('sky-slalom', [{id, name: 'Pilot', source: 'phone'}, {id: 'cpu1', name: 'Nova', bot: true}, {id: 'cpu2', name: 'Jet', bot: true}], {[id]: 'flight'}, 7);
      // The TV page draws a frame as it opens, so it opens once the race exists.
      const tv = await driver.openPage(fx.origin + '/tv', {width: 1920, height: 1080});
      await tv.waitFor('!!window.demo?.state');
      const s = () => fx.game.public, me = () => s().pilots.find(p => p.id === id);
      await waitFor(async () => (await phone.snapshot()).view?.title === 'Sky Slalom' && (await phone.snapshot()).mode === 'flight');
      const view = (await phone.snapshot()).view;
      assert.deepEqual(view.faceLabels, {'face.south': 'FIRE', 'face.east': 'BRAKE', 'face.west': 'STEADY', 'face.north': 'BOOST'});
      assert.match(view.instruments.lcd[0], /^RING 1\/24/); assert.equal(view.instruments.lcd[2], 'READY 3');
      assert.doesNotMatch(view.hint, /\bA slows|\bY levels|\bX gives/);
      let text = await words(tv);
      assert.match(text, /Fly through the yellow ring/); assert.match(text, /\b3\b/);
      await shot(tv, 'slalom-01-countdown-tv-1920x1080'); if (out) await phone.screenshot(path.join(out, 'slalom-01-countdown-phone-844x390.png'));
      fx.advance(3.05);
      assert.equal(s().phase, 'play');
      // Tilt off at the start of the race: the TV says plainly what to tap.
      await waitFor(() => me().motion?.tilt === 'needs-permission');
      text = await words(tv); assert.match(text, /GO!/); assert.match(text, /Tap the dial to allow tilt/);
      await shot(tv, 'slalom-02-go-tilt-off-tv-1920x1080');
      await phone.tap('stick.left'); await sensors(phone, 0, -60);
      await waitFor(() => me().motion?.tilt === 'on' && me().motion.receiving);
      await phone.tap('calibrate'); await sensors(phone, 0, -60);
      // Steer with the phone toward the first ring: a rough aim is enough.
      for (let n = 0; n < 60 && !me().passed; n++) {
        const p = me(), g = s().gates[p.next], err = Math.atan2(Math.sin(Math.atan2(g.x - p.x, g.z - p.z) - p.yaw), Math.cos(Math.atan2(g.x - p.x, g.z - p.z) - p.yaw));
        // A right tilt (positive beta) turns toward higher yaw in Sky Slalom.
        const was = fx.binding.inputs[id]?.axes[0];
        await sensors(phone, Math.max(-30, Math.min(30, err * 60)), -60); await waitFor(() => fx.binding.inputs[id]);
        // Fly the next fifth of a second on this tilt, not on the one before it: a tilt left stale
        // for a second of flight over-steers, which a phone sending all the time never does.
        await waitFor(() => fx.binding.inputs[id]?.axes[0] !== was, {timeoutMs: 600}).catch(() => {});
        fx.advance(.2);
      }
      proof.firstRingAt = s().time;
      assert.ok(me().passed >= 1, 'a ring through'); assert.ok(s().time < 10, `first ring by ${s().time.toFixed(1)} s`);
      text = await words(tv); assert.match(text, /THROUGH!|2\/24/);
      await shot(tv, 'slalom-03-first-ring-tv-1920x1080');
      fx.binding.sync();
      // The phone counts rings as the game does: a rough aim can miss the first ring and thread the next.
      const ring = `RING ${Math.min(me().next + 1, s().gates.length)}/${s().gates.length}`;
      await waitFor(async () => (await phone.snapshot()).view.instruments.lcd[0].startsWith(ring), {message: `the phone counts the ring (${ring})`});
      if (out) await phone.screenshot(path.join(out, 'slalom-03-first-ring-phone-844x390.png'));
      assert.deepEqual(tv.errors(), []); assert.deepEqual(phone.errors(), []); assert.deepEqual(fx.errors, []);
      proof.state = s();
    });
  } finally {await fx.close();}
  if (out) await writeFile(path.join(out, 'slalom-first-play.json'), JSON.stringify(proof, null, 1));
});
