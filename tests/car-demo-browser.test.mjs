import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {withControllerTest, findChrome, waitFor} from '../testing/index.mjs';
import {startDemoHost} from '../examples/games/demo-host.mjs';
import {roadU, ROAD} from '../examples/games/car-drive.mjs';

// CAR_DEMO_ARTIFACTS=<folder> keeps the TV and phone pictures of the first play.
const artifacts = process.env.CAR_DEMO_ARTIFACTS, chrome = await findChrome();
async function sensors(phone, beta, gamma = -90) {
  // Real phones keep sampling while the TV renders. Keep that stream alive.
  await phone.evaluate(`(() => {window.demoOrientation={alpha:0,beta:${beta},gamma:${gamma}};
    window.demoSensorTimer ||= setInterval(()=>controllerPlusTest.orientation(window.demoOrientation),80);})()`);
  await phone.orientation({alpha: 0, beta, gamma});
}

test('Car Demo first play: Wheel mode turns tilt on, centres, and GAS alone brings a boost pad and a big jump within ten seconds',
  {skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 240000}, async () => {
  if (artifacts) await mkdir(artifacts, {recursive: true});
  const app = await startDemoHost({gameId: 'car-demo', manual: true}), proof = {};
  const shot = async (target, name) => {if (artifacts) await target.screenshot(path.join(artifacts, name + '.png'));};
  let phone, page;
  try {
    await withControllerTest({chromePath: chrome, timeoutMs: 30000}, async driver => {
      page = await driver.openPage(app.origin, {width: 1920, height: 1080});
      // The test can reach the drawn world through three.js's own scene hook.
      await page.evaluate(`import('/sdk/vendor/three/three.module.min.js').then(T=>{T.Scene.prototype.onBeforeRender=function(){window.world=this;};return true;})`);
      await page.waitFor('demo.stats()?.triangles > 0');
      // Keyboard first: the arrow keys drive.
      const start = structuredClone(app.game.public.vehicle);
      for (const code of ['ArrowUp', 'ArrowRight']) await page.send('Input.dispatchKeyEvent', {type: 'keyDown', code, key: code});
      await waitFor(() => app.binding.inputs.keyboard?.buttons[12] > .5 && app.binding.inputs.keyboard?.buttons[15] > .5); app.advance(1.5);
      assert.ok(app.game.public.vehicle.speed > start.speed + 10, 'up arrow drives');
      for (const code of ['ArrowUp', 'ArrowRight']) await page.send('Input.dispatchKeyEvent', {type: 'keyUp', code, key: code});
      await waitFor(() => app.binding.inputs.keyboard?.buttons[12] === 0);
      phone = await driver.openPhone(app.joinURL, {name: 'Driver', orientation: 'landscape', width: 844, height: 390, mode: 'gamepad'});
      const seat = await phone.ready(), read = () => app.binding.inputs[seat.playerId], p = () => app.game.public.vehicle;
      await waitFor(async () => (await phone.snapshot()).mode === 'wheel');
      await waitFor(async () => (await phone.snapshot()).view.instruments.lcd.at(-1) === 'MOVE YOUR PHONE');
      const first = (await phone.snapshot()).view;
      // Every phone gets the boost as a line. One with the ring leaves it out of its own display.
      assert.match(first.instruments.lcd.join(' '), /KM\/H BOOST \[#+-*\] MOVE YOUR PHONE/);
      assert.deepEqual((await phone.controls()).map(c => c.id).filter(id => /^(face|dpad|shoulder|menu)/.test(id)).sort(), ['face.south', 'face.west', 'menu.start'], 'BOOST, DRIFT and START: no arrows, nothing twice');
      assert.deepEqual(first.faceLabels, {'face.south': 'BOOST', 'face.east': 'BRAKE', 'face.west': 'DRIFT', 'face.north': 'RESET'});
      await page.evaluate('demo.frame()'); await shot(page, 'car-1-waiting-tv'); await shot(phone, 'car-1-waiting-phone');
      assert.equal((await phone.motion()).tilt, 'on'); await sensors(phone, 0);
      await waitFor(() => p().motion.tilt === 'on' && p().motion.receiving);
      await phone.tap('calibrate'); await sensors(phone, 0);
      await waitFor(() => Math.abs(read()?.axes[0] || 0) < .02);
      await waitFor(async () => /HOLD GAS/.test((await phone.snapshot()).view.instruments.lcd.join(' ')), {message: 'The LCD says what to hold'});
      // Tilt shows at once: the game's wheel turns with the phone.
      await sensors(phone, 22); await waitFor(() => read()?.axes[0] > .3); app.advance(.3);
      assert.ok(p().steer > .25 && p().input.x > .3);
      await page.evaluate('demo.frame()'); await shot(page, 'car-2-tilt-live-tv'); await shot(phone, 'car-2-tilt-live-phone');
      await sensors(phone, 0); await waitFor(() => Math.abs(read()?.axes[0] || 0) < .05);
      // GAS with a straight wheel: the first ten seconds.
      await phone.slide('trigger.right', 1); await waitFor(() => read()?.buttons[7] > .9);
      const t0 = app.game.public.time;
      let pad = null, longest = 0, padShot = false, airShot = false, worst = 0;
      for (let i = 0; i < 100; i++) {
        app.advance(.1);
        const v = p(), t = app.game.public.time - t0;
        worst = Math.max(worst, Math.abs(roadU(v.x, v.z)));
        if (v.lastPad.id && pad === null) pad = t;
        if (pad !== null && !padShot && t - pad > .25) {padShot = true; await page.evaluate('demo.frame()'); await shot(page, 'car-3-boost-pad-tv');}
        if (v.airborne && v.air > .45 && !airShot) {airShot = true; await page.evaluate('demo.frame()'); await shot(page, 'car-4-jump-tv'); await shot(phone, 'car-4-jump-phone');}
        longest = Math.max(longest, v.lastAir.air);
      }
      proof.firstTen = {pad, longestAir: longest, worstOffRoad: worst, speedKmh: Math.round(p().speed * 3.6)};
      assert.ok(pad !== null && pad < 7, `a boost pad in the first seconds (${pad})`);
      assert.ok(longest >= 1.2, `a big jump (${longest} s)`);
      assert.ok(worst < ROAD.half, 'with a straight wheel the car stays on the road');
      assert.ok(app.rumble.some(r => r.durationMs >= 150), 'the pad and the landing rumble the phone');
      await waitFor(async () => /KM\/H/.test((await phone.snapshot()).view.instruments.lcd[0]));
      // The drawn road and sand are exactly where the wheels ride.
      const stats = await page.evaluate('demo.frame()');
      proof.surface = await page.evaluate(`(async()=>{
        const T=await import('/sdk/vendor/three/three.module.min.js'),{roadX,surfaceAt}=await import('/sdk/examples/games/car-drive.mjs');
        const p=demo.state.vehicle,s=demo.stats(),ox=p.x-s.vehicle[0],oz=p.z-s.vehicle[2],meshes=[];
        world.traverse(m=>{if(m.isMesh&&!m.isInstancedMesh&&(m.material.vertexColors||m.material.map?.image?.width===512))meshes.push(m);});
        world.updateMatrixWorld(true);const ray=new T.Raycaster();let samples=0,missing=0,worst=0;
        for(let dz=-10;dz<=120;dz+=5)for(let u=-20;u<=20;u+=.8){
          const z=p.z+dz,x=roadX(z)+u;ray.set(new T.Vector3(x-ox,300,z-oz),new T.Vector3(0,-1,0));
          const hit=ray.intersectObjects(meshes,false)[0];if(!hit){missing++;continue;}
          samples++;worst=Math.max(worst,Math.abs(hit.point.y-surfaceAt(x,z,demo.state.seed)));
        }return {samples,missing,worst};})()`);
      assert.equal(proof.surface.missing, 0); assert.ok(proof.surface.samples > 1300, JSON.stringify(proof.surface));
      assert.ok(proof.surface.worst < .005, JSON.stringify(proof.surface));
      assert.ok(stats.drawCalls < 130 && stats.chunks >= 49 && stats.chunks <= 81, JSON.stringify(stats));
      // Keys do what their labels say.
      const press = async (id, index, seconds) => {await phone.press(id); await waitFor(() => read()?.buttons[index] > .5); app.advance(seconds); const held = structuredClone(p()); await phone.release(id); await waitFor(() => read()?.buttons[index] < .5); app.advance(1 / 60); return held;};
      const nitro = p().nitro, boosted = await press('face.south', 0, .8);
      assert.ok(boosted.boosting && boosted.nitro < nitro);
      await sensors(phone, 26);
      await waitFor(() => read()?.axes[0] > .3);
      const drifting = await press('face.west', 2, .7);
      assert.ok(Math.abs(drifting.drift) > .14, 'DRIFT slides the car');
      await sensors(phone, 0);
      // START opens the game's menu: the phone gets arrows, a check, a back key and the list.
      const open = async (row, label) => {
        await press('menu.start', 9, .05); assert.ok(p().paused && p().menu);
        await waitFor(async () => (await phone.snapshot()).view.menu && (await phone.controls()).some(c => c.id === 'dpad.down'));
        for (let i = 0; i < row; i++) await press('dpad.down', 13, .05);
        await waitFor(async () => {const menu = (await phone.snapshot()).view.menu; return menu.rows[menu.at].label === label;}, {message: `the phone stands on ${label}`});
      };
      await open(2, 'CHANGE VIEW'); await shot(phone, 'car-5-menu-phone');
      assert.equal(read().buttons[7], 0, 'the menu lets go of the gas');
      await press('face.south', 0, .05); assert.equal(p().camera, 1); assert.ok(p().menu, 'the menu stays for another look');
      await press('face.east', 1, .05); assert.equal(p().menu, null);
      app.advance(.5); await page.evaluate('demo.frame()'); await shot(page, 'car-5-hood-view-tv');
      await open(2, 'CHANGE VIEW'); await press('face.south', 0, .05); assert.equal(p().camera, 0); await press('face.east', 1, .05);
      await open(1, 'RESET CAR'); await press('face.south', 0, .05); assert.equal(p().menu, null);
      assert.ok(Math.abs(roadU(p().x, p().z)) <= ROAD.lane + 1e-6 && p().speed === 0, `RESET puts the car on the road (${JSON.stringify({u: roadU(p().x, p().z), lane: ROAD.lane, speed: p().speed, gas: read()?.buttons[7], brake: read()?.buttons[6], airborne: p().airborne})})`);
      assert.equal(p().gear, 1, 'stopped, the box is in first');
      await press('menu.start', 9, .05); assert.equal(p().paused, true);
      await waitFor(async () => /PAUSED/.test((await phone.snapshot()).view.instruments.lcd.join(' ')));
      // Back on the wheel, a tap on the list's first row does the same as START.
      await press('menu.start', 9, .05); assert.equal(p().paused, false);
      // After a long jump in position (a restored trip, a host moving the car), the camera finds the car.
      Object.assign(p(), {x: p().x + 400, z: p().z + 900}); app.advance(.05);
      const moved = await page.evaluate('demo.frame()');
      assert.ok(Math.hypot(...moved.camera.map((v, i) => v - moved.vehicle[i])) < 25, 'the camera reacquires the car');
      // Gamepad mode names its own keys and has no tilt words.
      await phone.setSetting('tilt', false); await phone.setSetting('mode', 'gamepad');
      assert.equal(app.binding.setMode(seat.playerId, 'gamepad'), true);
      await waitFor(async () => (await phone.snapshot()).view.hint === (await import('../examples/games/car-demo.mjs')).definition.instructions.gamepad);
      assert.doesNotMatch((await phone.snapshot()).view.instruments.lcd.join(' '), /TILT|CENTER/);
      await phone.stick(-.6, 0); await waitFor(() => read()?.axes[0] < -.4); app.advance(.3); await phone.release();
      assert.ok(p().steer < -.2);
      const gear = p().gear; await press('shoulder.right', 5, .05); assert.equal(p().gear, gear + 1); assert.ok(p().manual > 2, 'R shifts up by hand on a gamepad');
      await page.evaluate('demo.frame()'); await shot(page, 'car-6-gamepad-tv'); await shot(phone, 'car-6-gamepad-phone');
      assert.deepEqual(phone.errors(), []); assert.deepEqual(page.errors(), []); assert.deepEqual(app.errors, []);
      proof.state = app.game.public; proof.stats = stats;
    });
  } finally {await phone?.close(); await page?.close(); await app.close();}
  if (artifacts) await writeFile(path.join(artifacts, 'car-first-play.json'), JSON.stringify(proof, null, 2));
});
