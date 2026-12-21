// First play through a real browser phone: permission taps, DOM sensors, binary input and touch.
// The phone is held upright (top up, screen to you) as the TV and the phone ask.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {startTennisHost} from '../examples/games/tennis-host.mjs';

const tmpRoot = process.env.CONTROLLER_PLUS_TEST_TMP || path.join(tmpdir(), 'rally-start-tests');
const artifacts = process.env.TENNIS_ARTIFACTS || path.join(tmpRoot, 'artifacts');
const speed = input => input?.motion?.gyro ? Math.hypot(...input.motion.gyro) : 0;
async function tapDOM(phone, selector) {
  await phone.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(r)))');
  const [x, y] = await phone.evaluate(`(() => {const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2];})()`);
  await phone.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{id: 77, x, y}]});
  await phone.evaluate('new Promise(r=>setTimeout(()=>requestAnimationFrame(r),50))');
  await phone.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []});
  await phone.evaluate('new Promise(r=>requestAnimationFrame(r))');
}

test('first play: the racket follows the phone in the lobby, a swing serves, and the first rally comes within ten seconds', {timeout: 240000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Install Chrome or set CHROME_PATH.');
  await mkdir(tmpRoot, {recursive: true}); await mkdir(artifacts, {recursive: true});
  const app = await startTennisHost({manual: true}), proof = {layouts: []};
  try {
    await withControllerTest({chromePath: chrome, tmpRoot, timeoutMs: 20000}, async driver => {
      const page = await driver.openPage(app.origin, {width: 1280, height: 720});
      await page.waitFor('rallyCourt.scene.stats().triangles > 0');
      const phone = await driver.openPhone(app.joinURL, {name: 'Kaan', width: 390, height: 844});
      const {playerId: id} = await phone.ready();
      assert.equal((await phone.snapshot()).mode, 'remote');
      await waitFor(async () => (await phone.snapshot()).view?.instruments?.lcd[1] === 'TAP MOTION ON PHONE');
      assert.equal((await phone.controls()).find(c => c.id === 'face.south').label, 'Play');
      await phone.screenshot(path.join(artifacts, 'phone-lobby-motion-off-390x844.png'));
      // Safari-shaped permission stubs, invoked by a real touch on MOTION: first denied, then allowed.
      await phone.evaluate(`(() => {window.permissionCalls=[];DeviceOrientationEvent.requestPermission=()=>{permissionCalls.push('orientation');return Promise.resolve('denied');};DeviceMotionEvent.requestPermission=()=>{permissionCalls.push('motion');return Promise.resolve('denied');};})()`);
      await tapDOM(phone, '#status-motion');
      await waitFor(() => app.host.players.get(id).motion?.tilt === 'denied');
      await waitFor(async () => (await phone.snapshot()).view?.instruments?.lcd[1] === 'ALLOW BROWSER MOTION');
      await phone.evaluate(`(() => {window.permissionCalls=[];DeviceOrientationEvent.requestPermission=()=>{permissionCalls.push('orientation');return Promise.resolve('granted');};DeviceMotionEvent.requestPermission=()=>{permissionCalls.push('motion');return Promise.resolve('granted');};})()`);
      await tapDOM(phone, '#status-motion');
      await waitFor(() => phone.evaluate("document.getElementById('connection-sheet').open && document.getElementById('connection-sheet').dataset.screen==='motion'"));
      await tapDOM(phone, '#motion-retry');
      await waitFor(() => app.host.players.get(id).motion?.tilt === 'on');
      // Held upright like a racket handle; samples keep flowing as they do from a real phone.
      await phone.evaluate(`(() => {window.heading=0;window.spin=0;
        window.rally=setInterval(()=>{controllerPlusTest.orientation({alpha:window.heading,beta:90,gamma:0});
          controllerPlusTest.motion({rotationRate:{alpha:window.spin,beta:0,gamma:0},acceleration:{x:0,y:0,z:0},interval:30});},30);})()`);
      const heading = async alpha => {await phone.evaluate(`window.heading=${alpha}`); await phone.evaluate('new Promise(r=>setTimeout(r,120))');};
      await waitFor(() => !!app.inputs.get(id)?.motion);
      await waitFor(async () => (await phone.snapshot()).view?.instruments?.lcd[1] === 'REMOTE MOTION ON');
      // The lobby racket turns with the phone before any match exists.
      await heading(335); await page.waitFor('rallyCourt.scene.stats().motion.some(p => p.live)');
      await page.evaluate('new Promise(r=>setTimeout(r,200))');
      const right = await page.evaluate('rallyCourt.scene.stats()');
      await page.screenshot(path.join(artifacts, 'tv-lobby-motion-right-1280.png'));
      await heading(25); await page.evaluate('new Promise(r=>setTimeout(r,250))');
      const left = await page.evaluate('rallyCourt.scene.stats()');
      const mine = stats => stats.framing.find(p => p.id === id);
      assert.ok(mine(right).aim[0] > 1.5 && mine(left).aim[0] < -1.5, `the aim ring follows the phone: ${mine(right).aim} vs ${mine(left).aim}`);
      assert.ok(mine(right).hand[0] - mine(left).hand[0] > .15, `the racket hand follows the phone: ${mine(right).hand} vs ${mine(left).hand}`);
      assert.equal(app.game, null, 'motion works before a match exists');
      await heading(0);
      proof.lobby = {right: mine(right), left: mine(left)};
      await phone.screenshot(path.join(artifacts, 'phone-lobby-motion-on-390x844.png'));
      // Play starts the match. A practice swing during the countdown is not the serve.
      await phone.tap('face.south'); await waitFor(() => !!app.game);
      const g = app.game, s = g.public, startedAt = s.time;
      await waitFor(() => !!app.inputs.get(id)?.motion);
      app.advance(40);
      await phone.evaluate('window.spin=600'); await waitFor(() => speed(app.inputs.get(id)) >= 3); app.advance(12);
      await phone.evaluate('window.spin=0'); await waitFor(() => speed(app.inputs.get(id)) < 1);
      app.advance(90);
      assert.equal(s.phase, 'play'); assert.equal(s.rallyPhase, 'serve', 'a countdown swing did not serve');
      assert.equal(s.players[0].motionOn, true);
      await page.waitFor('rallyCourt.scene.view?.phase === "play"');
      await page.screenshot(path.join(artifacts, 'tv-your-serve-1280.png'));
      await waitFor(async () => (await phone.snapshot()).view?.buttons?.[0]?.label === 'Serve');
      assert.equal((await phone.snapshot()).view.instruments.lcd[1], 'YOUR SERVE: SWING');
      // A swing of the phone serves.
      app.advance(30);
      await phone.evaluate('window.spin=600'); await waitFor(() => speed(app.inputs.get(id)) >= 3); app.advance(14);
      await phone.evaluate('window.spin=0'); await waitFor(() => speed(app.inputs.get(id)) < 1); app.advance(1);
      assert.equal(s.lastShot?.type, 'serve'); assert.equal(s.lastShot.playerId, id);
      // The bot returns it; swing as it reaches you.
      for (let n = 0; n < 600 && !(s.meet?.playerId === id && s.meet.at - s.time < .1); n++) app.advance();
      assert.equal(s.meet?.playerId, id, 'the return comes to your player');
      await page.waitFor(`rallyCourt.scene.view && Math.abs(rallyCourt.scene.view.time - ${s.time}) < .001`);
      await page.screenshot(path.join(artifacts, 'tv-ball-coming-1280.png'));
      await phone.evaluate('window.spin=600'); await waitFor(() => speed(app.inputs.get(id)) >= 3); app.advance(12);
      await phone.evaluate('window.spin=0'); await waitFor(() => speed(app.inputs.get(id)) < 1); app.advance(1);
      const first = s.effects.find(e => e.type === 'hit' && e.playerId === id && e.shotType !== 'serve');
      assert.ok(first, 'the first return was hit with the phone');
      proof.firstReturn = {gameSecondsAfterPlay: +(2 + first.at - startedAt).toFixed(2), shot: first};
      assert.ok(proof.firstReturn.gameSecondsAfterPlay < 10, `first return ${proof.firstReturn.gameSecondsAfterPlay}s after Play`);
      await page.waitFor(`rallyCourt.scene.view && Math.abs(rallyCourt.scene.view.time - ${s.time}) < .001`);
      await page.screenshot(path.join(artifacts, 'tv-first-return-1280.png'));
      await waitFor(async () => (await phone.snapshot()).view?.buttons?.[0]?.label === 'Swing');
      await phone.screenshot(path.join(artifacts, 'phone-rally-390x844.png'));
      await page.send('Emulation.setDeviceMetricsOverride', {width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false});
      await page.waitFor('rallyCourt.scene.stats().canvas.startsWith("1920x")'); // the court sits above the page's control bar
      await page.screenshot(path.join(artifacts, 'tv-rally-1920.png'));
      await page.evaluate('rallyCourt.scene.stop()');
      // Every Remote layout keeps the words: Swing on the first key, Lob on the second.
      for (const buttons of ['one', 'two']) for (const stick of ['off', 'on']) {
        await phone.setSetting('buttons', buttons); await phone.setSetting('stick', stick);
        const controls = await phone.controls();
        assert.equal(controls.find(c => c.id === 'face.south').label, 'Swing');
        assert.equal(controls.some(c => c.id === 'face.east'), buttons === 'two');
        if (buttons === 'two') assert.equal(controls.find(c => c.id === 'face.east').label, 'Lob');
        for (const orientation of ['portrait', 'landscape']) {
          await phone.rotate(orientation);
          const file = `phone-${buttons}-stick-${stick}-${orientation}.png`;
          await phone.screenshot(path.join(artifacts, file));
          proof.layouts.push({buttons, stick, orientation, file});
        }
      }
      await phone.rotate('portrait'); await phone.setSetting('buttons', 'two'); await phone.setSetting('stick', 'off');
      // With motion off, the keys play the whole game: Serve, then Swing as the ball comes.
      await phone.evaluate('clearInterval(window.rally)');
      await phone.setSetting('tilt', false); app.start(); app.advance(130);
      const game = app.game.public;
      await waitFor(async () => (await phone.snapshot()).view?.buttons?.[0]?.label === 'Serve');
      assert.match((await phone.snapshot()).view.hint, /tap Serve/);
      app.advance(25);
      await phone.press('face.south'); await waitFor(() => app.inputs.get(id)?.buttons[0] > .5); app.advance(2);
      await phone.release('face.south'); await waitFor(() => app.inputs.get(id)?.buttons[0] < .5); app.advance(1);
      assert.equal(game.lastShot?.type, 'serve', 'Serve tapped on the glass serves');
      for (let n = 0; n < 600 && !(game.meet?.playerId === id && game.meet.at - game.time < .3); n++) app.advance();
      await phone.press('face.south'); await waitFor(() => app.inputs.get(id)?.buttons[0] > .5); app.advance(2);
      await phone.release('face.south'); await waitFor(() => app.inputs.get(id)?.buttons[0] < .5); app.advance(30);
      assert.ok(game.effects.some(e => e.type === 'hit' && e.playerId === id && e.shotType !== 'serve'), 'Swing tapped as the ball came hits it');
      proof.touchRally = true;
      // A phone switched to Gamepad shows A and B, and the TV names A.
      await phone.setSetting('labels', 'classic'); await phone.setSetting('mode', 'gamepad');
      const pad = await phone.controls();
      assert.equal(pad.find(c => c.id === 'face.south').label, 'A'); assert.equal(pad.find(c => c.id === 'face.east').label, 'B');
      await phone.screenshot(path.join(artifacts, 'phone-gamepad-390x844.png'));
      // The host keyboard: Space serves.
      app.start({keyboard: true}); app.advance(130); await page.evaluate('document.getElementById("court").focus()');
      app.advance(25);
      await page.send('Input.dispatchKeyEvent', {type: 'keyDown', key: ' ', code: 'Space', windowsVirtualKeyCode: 32});
      await waitFor(() => app.inputs.get('keyboard')?.buttons[0] === 1); app.advance();
      await page.send('Input.dispatchKeyEvent', {type: 'keyUp', key: ' ', code: 'Space', windowsVirtualKeyCode: 32});
      await waitFor(() => app.inputs.get('keyboard')?.buttons[0] === 0); app.advance();
      assert.equal(app.game.public.lastShot?.playerId, 'keyboard'); assert.equal(app.game.public.lastShot.type, 'serve');
      proof.keyboardServe = true;
      assert.deepEqual(page.errors(), []); assert.deepEqual(phone.errors(), []);
    });
  } finally {await app.close();}
  await writeFile(path.join(artifacts, 'first-play-proof.json'), JSON.stringify(proof, null, 2) + '\n');
});
