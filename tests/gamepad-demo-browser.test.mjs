import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {withControllerTest, findChrome, waitFor} from '../testing/index.mjs';
import {startGamepadDemo} from './gamepad-demo-fixture.mjs';

const artifacts = process.env.GAMEPAD_DEMO_ARTIFACTS;
test('Gamepad spin crosses the angle wrap without reversing, then settles on release', {timeout:30000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Chrome is not installed.');
  const app = await startGamepadDemo({port:49129});
  try {await withControllerTest({chromePath:chrome}, async driver => {
    const page = await driver.openPage(app.origin+'/frame');
    const facing = await page.evaluate(`(async()=>{
      const {createRenderer}=await import('/sdk/examples/games/gamepad-scene.mjs');
      const {create}=await import('/sdk/examples/games/gamepad-demo.mjs');
      const renderer=createRenderer(),canvas=document.createElement('canvas');canvas.width=1280;canvas.height=720;
      const ctx=canvas.getContext('2d'),g=create([{id:'p',name:'Player'}],1),p=g.public.actors[0],out=[];
      p.input.buttons[4]=1;
      // The shared snapshot interpolator linearly crosses 2π -> 0. The visible spin must keep going forward.
      for(const [time,spin] of [[0,6.1],[(2*Math.PI-6)/20,3.1],[(2*Math.PI-6)/10,.1]]) {
        g.public.time=time;p.spin=spin;renderer.draw(ctx,g.public);out.push(renderer.stats().facing.p);
      }
      p.input.buttons[4]=0;p.heading=.7;g.public.time+=.3;renderer.draw(ctx,g.public);out.push(renderer.stats().facing.p);
      renderer.dispose();return out;
    })()`);
    for(let i=1;i<3;i++) {
      const delta=Math.atan2(Math.sin(facing[i]-facing[i-1]),Math.cos(facing[i]-facing[i-1]));
      assert.ok(Math.abs(delta-(2*Math.PI-6)/2)<1e-8, 'visible spin keeps its forward speed through the wrap');
    }
    assert.ok(Math.abs(facing[3]-.7)<1e-8,'release returns to movement heading');
    assert.deepEqual(page.errors(),[]);
  });} finally {await app.close();}
});
test('Gamepad Demo: real browser phones, every control, release, sensors, resume and TV renders', {timeout: 180000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Chrome is not installed.');
  if (artifacts) await mkdir(artifacts, {recursive: true});
  const app = await startGamepadDemo(), proof = {controls: [], screenshots: [], sensors: 'Gamepad uses sticks and buttons; phone motion does not move the character.'};
  const save = async (page, name) => {if (artifacts) {await page.screenshot(path.join(artifacts, name + '.png')); proof.screenshots.push(name);}};
  try {
    await withControllerTest({chromePath: chrome, timeoutMs: 20000, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP}, async driver => {
      const page = await driver.openPage(app.origin, {width: 1280, height: 720});
      const phone = await driver.openPhone(app.host.credentials().joinURL, {name: 'Mina', orientation: 'landscape', width: 844, height: 390, mode: 'wheel'});
      const seat = await phone.ready(), roster = [{id: seat.playerId, name: 'Mina'}]; app.start(roster);
      await waitFor(async () => (await phone.snapshot()).mode === 'gamepad');
      await page.waitFor('demo.scene.stats().triangles > 0'); assert.equal(await page.evaluate('navigator.webdriver'), true);
      await waitFor(async () => (await phone.controls()).some(c => c.id === 'stick.right'));
      await save(page, 'tv-solo-1280x720'); await save(phone, 'phone-landscape-844x390');
      const actor = () => app.state.public.actors[0];
      const settle = async () => {await page.waitFor(`demo.state.time >= ${app.state.public.time - .001}`);};
      const stroke = async (id, index, check) => {
        await phone.press(id); await waitFor(() => app.inputs.get(seat.playerId)?.buttons[index] > .5); app.advance(.05);
        assert.equal(actor().input.buttons[index], 1, id); if (check) check();
        await phone.release(id); await waitFor(() => app.inputs.get(seat.playerId)?.buttons[index] === 0); app.advance(.05);
        assert.equal(actor().input.buttons[index], 0, id + ' released'); proof.controls.push(id);
      };
      const x = actor().x; await phone.stick(.7, -.4); await waitFor(() => app.inputs.get(seat.playerId)?.axes[0] > .5); app.advance(.3); assert.ok(actor().x > x);
      await phone.release(); await waitFor(() => app.inputs.get(seat.playerId)?.axes.every(v => v === 0)); app.advance(.05); proof.controls.push('stick.left');
      await phone.stick(.6, -.8, 'stick.right'); await waitFor(() => app.inputs.get(seat.playerId)?.axes[3] < -.5); app.advance(.05); assert.ok(actor().aimY < -.5); await phone.release(); app.advance(.05); proof.controls.push('stick.right');
      for (const [id, i] of [['dpad.up', 12], ['dpad.down', 13], ['dpad.left', 14], ['dpad.right', 15]]) await stroke(id, i);
      await stroke('face.south', 0, () => assert.ok(actor().y > 0)); app.advance(.9);
      await stroke('face.east', 1, () => assert.ok(actor().dash > 0)); app.advance(.8);
      const colour = actor().colour; await stroke('face.west', 2, () => assert.equal(actor().colour, (colour + 1) % 6));
      await stroke('face.north', 3, () => assert.ok(app.state.public.effects.some(e => e.type === 'confetti')));
      await stroke('shoulder.left', 4, () => assert.ok(actor().spin > 0));
      // Inspect the mesh's actual forward vector, after real touch release and dashes.
      proof.facing = [];
      for (let i = 0; i < 8; i++) {
        await stroke('shoulder.left', 4);
        const angle = i * Math.PI / 4, x = Math.sin(angle), z = Math.cos(angle);
        await phone.stick(x, z);
        await waitFor(() => Math.hypot(app.inputs.get(seat.playerId)?.axes[0]-x,app.inputs.get(seat.playerId)?.axes[1]-z)<.04);
        await phone.press('face.east'); await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[1]>.5);
        app.advance(.25); await settle(); // .05 already elapsed since L was released.
        await page.waitFor(`Math.abs(Math.atan2(Math.sin(demo.scene.stats().facing[${JSON.stringify(seat.playerId)}]-${angle}),Math.cos(demo.scene.stats().facing[${JSON.stringify(seat.playerId)}]-${angle}))) < .06`);
        proof.facing.push({direction:i,expected:angle,drawn:await page.evaluate(`demo.scene.stats().facing[${JSON.stringify(seat.playerId)}]`)});
        await phone.release(); await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[1]===0); app.advance(.05);
      }
      await stroke('shoulder.right', 5, () => assert.ok(app.state.public.effects.some(e => e.type === 'bubble')));
      await stroke('trigger.left', 6); await stroke('trigger.right', 7);
      await stroke('stick.left.press', 10, () => assert.ok(actor().squish > 0));
      await stroke('stick.right.press', 11, () => assert.ok(actor().wave > 0));
      await stroke('menu.select', 8, () => {assert.equal(actor().x, -2); assert.equal(actor().z, 1.4);});
      await stroke('menu.start', 9, () => assert.equal(actor().paused, true));
      await stroke('menu.start', 9, () => assert.equal(actor().paused, false));
      assert.equal(actor().tested.filter(Boolean).length, 20); assert.equal(actor().complete, true, 'all 18 controls tried');
      await settle(); await page.waitFor('demo.scene.view.actors[0].complete === true'); await save(page, 'tv-all-controls-tried');
      const beforeSensors = {x: actor().x, z: actor().z};
      await phone.orientation({alpha: 30, beta: 20, gamma: -15});
      await phone.deviceMotion({rotationRate: {alpha: 40, beta: 60, gamma: 20}, acceleration: {x: 3, y: 2, z: 1}, interval: 16});
      app.advance(.1); assert.deepEqual({x: actor().x, z: actor().z}, beforeSensors);
      await phone.press('trigger.right'); await waitFor(() => app.inputs.get(seat.playerId)?.buttons[7] === 1); app.advance(.05);
      await settle(); await page.waitFor('demo.scene.view.actors[0].input.buttons[7] === 1'); await save(page, 'tv-trigger-held');
      const barPixel = [Math.round(452 + 210 * 376 / 290), Math.round(498 + 10 * 376 / 290)];
      const heldPixel = await page.evaluate(`Array.from(demo.canvas.getContext('2d').getImageData(${barPixel},1,1).data)`);
      await phone.release(); await waitFor(() => app.inputs.get(seat.playerId)?.buttons[7] === 0); app.advance(.05);
      await settle(); await page.waitFor('demo.scene.view.actors[0].input.buttons[7] === 0');
      const releasedPixel = await page.evaluate(`Array.from(demo.canvas.getContext('2d').getImageData(${barPixel},1,1).data)`);
      assert.notDeepEqual(heldPixel, releasedPixel, 'the TV trigger bar changes in rendered pixels');
      proof.triggerPixels = {held: heldPixel, released: releasedPixel};
      await phone.rotate('portrait'); await save(phone, 'phone-portrait-390x844');
      for (const c of await phone.controls()) assert.ok(c.center[0] >= 0 && c.center[0] <= 390 && c.center[1] >= 0 && c.center[1] <= 844, c.id + ' on screen');
      const scoreBeforeReconnect = actor().score;
      await phone.disconnect(); await waitFor(() => actor().connected === false); assert.deepEqual(actor().input.buttons, Array(16).fill(0));
      const restored = await phone.reconnect(); assert.equal(restored.playerId, seat.playerId); await waitFor(() => actor().connected === true);
      app.advance(.1); assert.equal(actor().score, scoreBeforeReconnect); assert.equal(actor().tested.filter(Boolean).length, 20);
      const phones = [phone];
      for (const name of ['Leo', 'Jules', 'Ari']) {const p = await driver.openPhone(app.host.credentials().joinURL, {name, orientation: 'landscape'}); const joined = await p.ready(); phones.push(p); roster.push({id: joined.playerId, name});}
      app.start(roster); app.advance(.05);
      await waitFor(async () => (await phones[1].snapshot()).view?.completeControls);
      await phones[1].press('face.north'); await waitFor(() => app.inputs.get(roster[1].id)?.buttons[3] === 1); app.advance(.1);
      assert.ok(app.state.public.effects.some(e => e.playerId === roster[1].id && e.type === 'confetti')); assert.equal(app.state.public.actors[0].input.buttons[3], 0);
      await phones[1].release(); await waitFor(() => app.inputs.get(roster[1].id)?.buttons[3] === 0); app.advance(.1);
      await settle(); await page.waitFor('demo.state.actors.length === 4'); await save(page, 'tv-four-1280x720');
      await page.send('Emulation.setDeviceMetricsOverride', {width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false});
      await page.waitFor("demo.scene.stats().canvas === '1920x1080'"); await save(page, 'tv-four-1920x1080');
      proof.performance = await page.evaluate(`new Promise(resolve => {const start=performance.now();let frames=0;function frame(now){frames++;if(now-start<1500)requestAnimationFrame(frame);else resolve({seconds:(now-start)/1000,frames,fps:frames/((now-start)/1000),stats:demo.scene.stats()});}requestAnimationFrame(frame);})`);
      proof.renderer = proof.performance.stats;
      if (artifacts) {
        const card = await page.evaluate(`(async () => {demo.scene.stop(); const {createRenderer}=await import('/sdk/examples/games/gamepad-scene.mjs'); const r=createRenderer(),c=document.createElement('canvas');c.width=1280;c.height=720;r.draw(c.getContext('2d'),demo.state,{gameplayOnly:true});const data=c.toDataURL('image/png').split(',')[1];r.dispose();return data;})()`);
        await writeFile(path.join(artifacts,'gamepad-demo-card.png'),Buffer.from(card,'base64'));
      }
      proof.feedback = await phone.feedback(); assert.ok(proof.feedback.some(e => e.frame.mode === 'rumble')); assert.ok(proof.feedback.some(e => e.frame.cue));
      assert.deepEqual(app.errors, []); assert.deepEqual(await page.errors(), []);
      for (const p of phones) {assert.deepEqual(await p.errors(), []); await p.close();} await page.close();
    });
  } finally {await app.close();}
  if (artifacts) await writeFile(path.join(artifacts, 'browser-proof.json'), JSON.stringify(proof, null, 2));
});
