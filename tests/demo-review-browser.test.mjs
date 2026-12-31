import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {reviewFixture} from './demo-review-fixture.mjs';
import {GAMES} from '../examples/games/index.mjs';

const artifacts = process.env.DEMO_REVIEW_ARTIFACTS;
const stage = process.env.DEMO_REVIEW_STAGE || 'after';
test('Playtest regressions: actual road triangles, per-seat help and Remote to Gamepad', {timeout: 180000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Chrome is not installed.');
  if (artifacts) await mkdir(artifacts, {recursive: true});
  const app = await reviewFixture(), proof = {};
  const shot = async (page, name) => {if (artifacts) await page.screenshot(path.join(artifacts, `${stage}-${name}.png`));};
  try {
    await withControllerTest({chromePath: chrome, timeoutMs: 40000}, async driver => {
      // Car Demo's road-on-terrain check is in car-demo-browser.test.mjs (its road is part of the terrain mesh now).
      await t.test('B6: keyboard HUD, controller diagram and pause use keyboard keys', async () => {
        app.start('gamepad-demo', [{id: 'keyboard', name: 'Keys', source: 'keyboard'}], {keyboard: 'keyboard'});
        const page = await driver.openPage(app.origin + '/tv', {width: 1280, height: 720});
        try {
          await page.waitFor('!!window.demo');
          await waitFor(async () => {await page.evaluate('demo.frame()'); return (await page.evaluate('demo.text')).some(s => s.includes('Jump'));});
          await shot(page, 'gamepad-keyboard-tv-1280x720'); proof.keyboardText = await page.evaluate('demo.text');
          assert.match(proof.keyboardText.join(' '), /Space\s+Jump/);
          assert.doesNotMatch(proof.keyboardText.join(' '), /B\s+Jump|SELECT|START/);
          const input = {axes: [0, 0, 0, 0], buttons: Array(16).fill(0)}; input.buttons[9] = 1;
          app.binding.inputs.keyboard = input; app.advance(.05); await page.evaluate('demo.frame()');
          assert.match((await page.evaluate('demo.text')).join(' '), /Enter/);
          await shot(page, 'gamepad-keyboard-paused-tv-1280x720');
        } finally {await page.close();}
      });
      await t.test('B7: the visible pad rotates and includes sticks while a Remote view is still current', async () => {
        const phone = await driver.openPhone(app.host.credentials().joinURL, {name: 'Player', orientation: 'portrait', width: 390, height: 844});
        try {
          const seat = await phone.ready(); app.start('racket-demo', [{id: seat.playerId, name: 'Player', source: 'phone'}], {[seat.playerId]: 'remote'});
          await waitFor(async () => (await phone.snapshot()).mode === 'remote');
          await phone.setSetting('mode', 'gamepad');
          proof.staleRemote = await phone.evaluate(`({turn:document.documentElement.dataset.turn,view:controllerPlusTest.snapshot().view.kind,pad:document.getElementById('pad').getBoundingClientRect().toJSON(),sticks:[...document.querySelectorAll('.pad-control[data-control^="stick."]')].map(n=>n.dataset.control)})`);
          await shot(phone, 'racket-gamepad-phone-390x844');
          assert.equal(Math.abs(Number(proof.staleRemote.turn)), 90);
          assert.ok(proof.staleRemote.sticks.includes('stick.left')); assert.ok(proof.staleRemote.sticks.includes('stick.right'));
          app.binding.setMode(seat.playerId, 'gamepad');
          await waitFor(async () => (await phone.snapshot()).view.kind === 'gamepad');
          for (const orientation of ['portrait', 'landscape']) {
            await phone.rotate(orientation); await shot(phone, `racket-gamepad-${orientation}`);
            for (const c of await phone.controls()) assert.ok(c.center[0] >= 0 && c.center[0] <= (orientation === 'portrait' ? 390 : 844) && c.center[1] >= 0 && c.center[1] <= (orientation === 'portrait' ? 844 : 390), c.id);
          }
          await phone.stick(.7, -.4); await waitFor(() => app.binding.inputs[seat.playerId]?.axes[0] > .5); app.advance(.1);
          assert.ok(app.game.public.aim[0] > 0); await phone.release();
        } finally {await phone.close();}
      });
      if (stage !== 'before') await t.test('B2: Plane and Car motion, Gamepad and keyboard help with TV and phone captures', async () => {
        proof.demos = [];
        for (const [id, mode] of [['plane-demo', 'flight'], ['car-demo', 'wheel']]) {
          const plane = mode === 'flight';
          const phone = await driver.openPhone(app.host.credentials().joinURL, {name: plane ? 'Pilot' : 'Driver', orientation: 'landscape', width: 844, height: 390});
          let page;
          try {
            const seat = await phone.ready();
            // Like Safari: it does not know the sensors' names, so the first touch has to ask.
            await phone.evaluate("(()=>{for(const api of [DeviceMotionEvent,DeviceOrientationEvent])api.requestPermission=async()=>'granted';navigator.permissions.query=async()=>{throw new TypeError('Unknown name');};return true;})()");
            app.start(id, [{id: seat.playerId, name: plane ? 'Pilot' : 'Driver', source: 'phone'}], {[seat.playerId]: mode}, 17);
            const p = app.game.public.vehicle;
            page = await driver.openPage(app.origin + '/tv', {width: 1280, height: 720});
            await page.waitFor('!!window.world');
            await waitFor(async () => (await phone.snapshot()).mode === mode);
            await waitFor(async () => (await phone.snapshot()).view.instruments.lcd.at(-1) === (plane ? 'TAP THE DIAL' : 'TAP THE WHEEL'));
            await shot(page, `${id}-motion-off-tv-1280x720`);
            await phone.tap(plane ? 'stick.left' : 'wheel');
            await phone.evaluate(`(()=>{window.pose={alpha:0,beta:0,gamma:${plane ? -60 : -90}};window.sensors=setInterval(()=>controllerPlusTest.orientation(window.pose),80);return true})()`);
            await waitFor(() => p.motion.tilt === 'on' && p.motion.receiving);
            await phone.tap('calibrate');
            await waitFor(() => Math.abs(app.binding.inputs[seat.playerId]?.axes[0] || 0) < .02);
            const before = structuredClone(p);
            await phone.evaluate(`(pose.beta=18,pose.gamma=${plane ? -72 : -90})`);
            await waitFor(() => app.binding.inputs[seat.playerId]?.axes[0] > .3);
            if (plane) {await phone.slide('throttle', .8); await phone.release('throttle');}
            else await phone.slide('trigger.right', .8);
            await waitFor(() => plane ? app.binding.inputs[seat.playerId]?.axes[3] < -.7 : app.binding.inputs[seat.playerId]?.buttons[7] > .7);
            app.advance(2);
            assert.ok(plane ? p.roll > .2 && p.y > before.y : p.steer > .3 && p.speed > 10);
            await phone.release(); await page.evaluate('demo.frame()');
            await shot(page, `${id}-motion-tv-1280x720`);
            for (const orientation of ['portrait', 'landscape']) {
              await phone.rotate(orientation); await shot(phone, `${id}-motion-phone-${orientation === 'portrait' ? '390x844' : '844x390'}`);
              const bounds = await phone.evaluate('({w:innerWidth,h:innerHeight,sw:document.documentElement.scrollWidth,sh:document.documentElement.scrollHeight})');
              assert.ok(bounds.sw <= bounds.w && bounds.sh <= bounds.h);
            }
            await page.send('Emulation.setDeviceMetricsOverride', {width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false});
            await page.evaluate('new Promise(r=>requestAnimationFrame(r))'); await page.evaluate('demo.frame()'); await shot(page, `${id}-motion-tv-1920x1080`);
            const performance = await page.evaluate(`(async()=>{
              const {GAMES}=await import('/sdk/examples/games/index.mjs'),canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d');
              let drawMs=0;const start=performance.now(),frames=45;
              for(let i=0;i<frames;i++){await new Promise(requestAnimationFrame);const before=performance.now();GAMES[demo.state.id].render(ctx,demo.state,{time:performance.now()/1000});drawMs+=performance.now()-before;}
              return {frames,elapsedMs:performance.now()-start,averageDrawMs:drawMs/frames,triangles:gpu.render.triangles,drawCalls:gpu.render.calls,geometries:gpu.memory.geometries};})()`);
            await page.send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 720, deviceScaleFactor: 1, mobile: false});
            await page.evaluate('new Promise(r=>requestAnimationFrame(r))'); await page.evaluate('demo.frame({gameplayOnly:true})');
            if (artifacts) await page.screenshot(fileURLToPath(new URL(`../tmp/${id}-card.png`, import.meta.url)));
            await phone.setSetting('tilt', false); await phone.setSetting('mode', 'gamepad');
            assert.equal(app.binding.setMode(seat.playerId, 'gamepad'), true);
            await waitFor(async () => (await phone.snapshot()).view.hint === GAMES[id].definition.instructions.gamepad);
            assert.doesNotMatch((await phone.snapshot()).view.instruments.lcd.join(' '), /TILT|MOTION|CENTER|LEVEL BY START/);
            await phone.stick(-.6, .2); await waitFor(() => app.binding.inputs[seat.playerId]?.axes[0] < -.4); app.advance(.2); await phone.release();
            await page.evaluate('demo.frame()'); assert.doesNotMatch((await page.evaluate('demo.text')).join(' '), /CHECK YOUR TILT|TAP THE (DIAL|WHEEL)|CENTER/i);
            for (const orientation of ['portrait', 'landscape']) {await phone.rotate(orientation); await shot(phone, `${id}-gamepad-phone-${orientation === 'portrait' ? '390x844' : '844x390'}`);}
            await shot(page, `${id}-gamepad-tv-1280x720`);
            app.start(id, [{id: 'keyboard', name: 'Keys', source: 'keyboard'}], {keyboard: 'keyboard'}, 17);
            await page.evaluate('demo.frame()'); const text = (await page.evaluate('demo.text')).join(' ');
            // The car words its first line ("Arrow keys drive..."); the plane gives its first tip and
            // draws the arrow keys as keycaps beside KEYBOARD, lit as they are pressed.
            assert.match(text, plane ? /↑ ↓ ← →.*KEYBOARD/ : /Arrow keys/); assert.doesNotMatch(text, /TILT|MOTION|CENTER|START|SELECT/);
            await shot(page, `${id}-keyboard-tv-1280x720`);
            proof.demos.push({id, before, moved: p, performance, keyboardText: text, errors: [...page.errors(), ...phone.errors()]});
            assert.deepEqual(page.errors(), []); assert.deepEqual(phone.errors(), []);
          } finally {await phone.close(); await page?.close();}
        }
      });
    });
  } finally {
    if (artifacts) await writeFile(path.join(artifacts, `${stage}-proof.json`), JSON.stringify(proof, null, 2));
    await app.close();
  }
});
