import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdir, writeFile} from 'node:fs/promises';
import path from 'node:path';
import {tmpdir} from 'node:os';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import * as tennis from '../examples/games/tennis.mjs';

const captures = process.env.RALLY_ART_CAPTURES;
const html = `<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">
<style>html,body{margin:0;background:#163c42;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style>
<canvas tabindex="0" aria-label="Rally Court"></canvas><script type="module">
import {createRenderer} from '/sdk/examples/games/tennis-scene.mjs';
window.art=createRenderer();window.canvas=document.querySelector('canvas');
window.draw=(state,opts={})=>{canvas.width=innerWidth;canvas.height=innerHeight;
 const ctx=canvas.getContext('2d'),labels=[],original=ctx.fillText;
 ctx.fillText=function(value,x,y,...rest){labels.push({value:String(value),x,y,font:ctx.font,width:ctx.measureText(value).width});return original.call(this,value,x,y,...rest)};
 art.draw(ctx,state,{time:state?.time||0,...opts});ctx.fillText=original;return {...art.stats(),labels};};
</script>`;

test('Rally Court TV words follow the active controller, help opens on request, and the racket follows a real phone', {timeout: 120000}, async t => {
  const chrome = await findChrome(); if (!chrome) return t.skip('Install Chrome or set CHROME_PATH.');
  if (captures) await mkdir(captures, {recursive: true});
  let host, binding, game;
  const server = http.createServer(async (req, res) => {
    if (req.url === '/') {res.writeHead(200, {'Content-Type': 'text/html'}).end(html); return;}
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  await new Promise(r => server.listen(49280, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`;
  host = new ControllerHost({server, origin, game: {...tennis.definition}, maxPlayers: 4});
  host.setDefaultView(tennis.lobbyView());
  const save = async (page, name) => {if (captures) await page.screenshot(path.join(captures, name + '.png'));};
  try {await withControllerTest({chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP || path.join(tmpdir(), 'rally-art-tests'), timeoutMs: 20000}, async driver => {
    const page = await driver.openPage(origin, {width: 1280, height: 720});
    await page.waitFor('window.art && window.draw');
    const s = tennis.create([{id: 'you', name: 'Kaan'}], 42).public; s.phase = 'play';
    const render = (state = s, opts = {}) => page.evaluate(`draw(${JSON.stringify(state)},${JSON.stringify(opts)})`);
    const proof = {gpu: (await driver.cdp.send('SystemInfo.getInfo')).gpu};
    await t.test('the one-line prompt names only this controller\'s keys and stays readable at 720p', async () => {
      for (const mode of ['remote', 'gamepad', 'keyboard']) {
        const state = structuredClone(s), p = state.players[0];
        p.source = mode === 'keyboard' ? 'keyboard' : mode === 'gamepad' ? 'gamepad' : 'phone'; p.controllerMode = mode;
        const stats = await render(state); proof[mode] = stats;
        const copy = stats.labels.map(v => v.value).join('\n');
        if (mode === 'remote') {assert.doesNotMatch(copy, /\bpress A\b|Space|START/); assert.match(copy, /tap Serve/);}
        if (mode === 'gamepad') {assert.doesNotMatch(copy, /MOTION|CENTER|Space/); assert.match(copy, /press A/);}
        if (mode === 'keyboard') {assert.doesNotMatch(copy, /MOTION|CENTER|press A/); assert.match(copy, /press Space/);}
        const prompts = stats.labels.filter(v => /serve|swing|press|MOTION/i.test(v.value));
        assert.ok(prompts.length); for (const prompt of prompts) assert.ok(parseFloat(prompt.font.match(/([\d.]+)px/)[1]) >= 20, JSON.stringify(prompt));
        for (const label of stats.labels) assert.ok(label.width < 1216, `No overflowing text: ${label.value}`);
        await save(page, mode + '-serve-tv-1280x720');
      }
      // Live motion: the prompt asks for a swing of the phone, never for a key.
      const live = structuredClone(s), p = live.players[0];
      p.motionOn = true; p.motionStatus = 'on'; p.racket = tennis.inputPreview({motion: {orientation: [Math.SQRT1_2, 0, 0, Math.SQRT1_2], gyro: [0, 0, 0], accel: [0, 0, 0]}}).racket;
      assert.match((await render(live)).labels.map(v => v.value).join('\n'), /Your serve: swing your phone/);
    });
    await t.test('the guide opens only through Help, and closes through the same action', async () => {
      let stats = await render(null, {lobby: {players: [{id: 'you', name: 'Kaan', controllerMode: 'remote'}]}});
      const button = stats.labels.find(v => v.value === '? Help');
      assert.ok(button, 'an optional Help key is visible'); assert.ok(!stats.labels.some(v => /First to 3/.test(v.value)), 'the guide starts closed');
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', {type, x: button.x, y: button.y, button: 'left', clickCount: 1});
      stats = await render(null, {lobby: {players: [{id: 'you', name: 'Kaan', controllerMode: 'remote'}]}});
      assert.ok(stats.labels.some(v => /First to 3/.test(v.value)), 'clicking Help opens the guide');
      await save(page, 'help-tv-1280x720');
      for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', {type, x: button.x, y: button.y, button: 'left', clickCount: 1});
      stats = await render(s); assert.ok(!stats.labels.some(v => /First to 3/.test(v.value)), 'clicking Close closes the guide');
      await page.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'h', code: 'KeyH'});
      stats = await render(s); assert.ok(stats.labels.some(v => /First to 3/.test(v.value)), 'H opens the guide');
      await page.send('Input.dispatchKeyEvent', {type: 'keyDown', key: 'Escape', code: 'Escape'});
      stats = await render(s); assert.ok(!stats.labels.some(v => /First to 3/.test(v.value)), 'Escape closes it');
      // A host that copies the scene onto its own canvas (the site's /play) forwards presses and keys.
      assert.equal(await page.evaluate(`art.pointer(${button.x},${button.y})`), true);
      stats = await render(s); assert.ok(stats.labels.some(v => /First to 3/.test(v.value)));
      assert.equal(await page.evaluate("art.key({key:'Escape'})"), true);
      assert.equal(await page.evaluate('art.pointer(20,700)'), false, 'a press elsewhere is left to the host');
      assert.equal(await page.evaluate("art.key({key:'Escape'})"), false, 'Escape with the guide closed is left to the host');
    });
    await t.test('the scene builds, draws and rebuilds without console warnings (ported from e77cdf1)', async () => {
      const warnings = await page.evaluate(`(async () => {
        const seen = [], warn = console.warn; console.warn = (...a) => {seen.push(a.join(' ')); warn(...a);};
        try {
          const {createRenderer} = await import('/sdk/examples/games/tennis-scene.mjs');
          for (let i = 0; i < 2; i++) {const r = createRenderer(); r.draw(canvas.getContext('2d'), ${JSON.stringify(s)}, {time: 0}); r.dispose();}
        } finally {console.warn = warn;}
        return seen;
      })()`);
      assert.deepEqual(warnings, []);
    });
    // A real browser phone supplies sensors and keys through the standard binding.
    const phone = await driver.openPhone(host.credentials().joinURL, {name: 'Kaan', mode: 'remote', width: 390, height: 844});
    const {playerId} = await phone.ready();
    game = tennis.create([{id: playerId, name: 'Kaan'}], 42); binding = tennis.connect(host, game, {autoStart: false});
    binding.tick(.2); binding.sync(true);
    await phone.setSetting('tilt', true);
    await phone.evaluate('(() => {window.heading=0;window.artSensors=setInterval(()=>{controllerPlusTest.orientation({alpha:window.heading,beta:90,gamma:0});controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0},interval:30});},30);})()');
    await waitFor(() => binding.inputs[playerId]?.motion);
    await phone.evaluate('window.heading=335'); await phone.evaluate('new Promise(r=>setTimeout(r,150))'); binding.tick(.1); binding.sync(true);
    assert.equal(game.public.players[0].motionOn, true);
    let right; for (let i = 0; i < 12; i++) right = await render(game.public, {time: game.public.time + i / 60});
    await save(phone, 'phone-390x844');
    await phone.evaluate('window.heading=25'); await phone.evaluate('new Promise(r=>setTimeout(r,150))'); binding.tick(.1);
    let left; for (let i = 0; i < 12; i++) left = await render(game.public, {time: game.public.time + 1 + i / 60});
    const mine = stats => stats.framing.find(p => p.id === playerId);
    assert.ok(mine(right).hand[0] - mine(left).hand[0] > .15, 'the racket follows the phone: ' + JSON.stringify({right: mine(right).hand, left: mine(left).hand}));
    for (let i = 0; i < 160; i++) binding.tick(1 / 60);
    binding.sync(true);
    await phone.evaluate('window.heading=0');
    await waitFor(async () => (await phone.snapshot()).view?.buttons?.[0]?.label === 'Serve');
    await phone.press('face.south'); await waitFor(() => binding.inputs[playerId]?.buttons[0] > .5); binding.tick(1 / 60); await phone.release();
    await waitFor(() => binding.inputs[playerId]?.buttons[0] < .5); binding.tick(1 / 60);
    assert.equal(game.public.lastShot?.type, 'serve', 'a real Serve touch serves');
    proof.phone = {right: mine(right), left: mine(left)};
    for (let i = 0; i < 40; i++) binding.tick(1 / 60);
    await render(game.public); await save(page, 'serve-tv-1280x720');
    await page.send('Emulation.setDeviceMetricsOverride', {width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false});
    await render(game.public); await save(page, 'serve-tv-1920x1080');
    await page.send('Emulation.setDeviceMetricsOverride', {width: 1280, height: 720, deviceScaleFactor: 1, mobile: false});
    await render(game.public, {gameplayOnly: true}); await save(page, 'rally-court-card');
    if (captures) {
      const times = await page.evaluate(`(async()=>{const s=${JSON.stringify(game.public)},samples=[];let previous=performance.now();for(let i=0;i<90;i++){await new Promise(requestAnimationFrame);const now=performance.now();samples.push(now-previous);previous=now;art.draw(canvas.getContext('2d'),s,{time:now/1000});}return samples;})()`);
      proof.frames = {samples: times, fps: 1000 / (times.reduce((a, b) => a + b, 0) / times.length)};
      await writeFile(path.join(captures, 'art-checks.json'), JSON.stringify(proof, null, 2));
    }
    assert.deepEqual(page.errors(), []); assert.deepEqual(phone.errors(), []);
    await phone.evaluate('clearInterval(window.artSensors)');
    await page.evaluate('art.dispose()'); await phone.close(); await page.close();
  });} finally {binding?.close(); await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r));}
});
