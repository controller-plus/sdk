import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {EventEmitter} from 'node:events';
import {mkdir, writeFile} from 'node:fs/promises';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import * as racer from '../examples/games/racer.mjs';
import {racerTrack} from '../examples/games/render.mjs';

// BUMPER_CIRCUIT_ARTIFACTS=<folder> keeps the TV and phone pictures of the first race.
const artifacts = process.env.BUMPER_CIRCUIT_ARTIFACTS, chrome = await findChrome();
const html = `<!doctype html><meta charset="utf-8"><title>Bumper Circuit TV</title>
<style>html,body{margin:0;overflow:hidden;background:#000}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>
<script type="module">
import * as racer from '/sdk/examples/games/racer.mjs';
const canvas=document.querySelector('canvas'),ctx=canvas.getContext('2d'),fill=ctx.fillText.bind(ctx);
ctx.fillText=(text,...args)=>{window.drawnText.push(String(text));fill(text,...args);};
window.drawnText=[];
window.tv={async frame(){canvas.width=innerWidth;canvas.height=innerHeight;const s=await fetch('/frame').then(r=>r.json());window.drawnText=[];racer.render(ctx,s,{time:s.time});return window.drawnText;}};
await tv.frame();
</script>`;

async function fixture() {
  let game = null, binding = null;
  const events = new EventEmitter(), errors = [], rumble = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === '/tv') return res.writeHead(200, {'Content-Type': 'text/html'}).end(html);
    if (req.url === '/frame') return res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify(game?.public ?? null));
    if (req.url === '/favicon.ico') return res.writeHead(204).end();
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  for (let port = 49710; port < 49720 && !server.listening; port++) {
    try {await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', () => {server.off('error', reject); resolve();});});}
    catch (error) {if (error.code !== 'EADDRINUSE') throw error;}
  }
  if (!server.listening) throw new Error('No free local race-test port');
  const origin = `http://127.0.0.1:${server.address().port}`, host = new ControllerHost({server, origin, maxPlayers: 4});
  host.on('error', error => errors.push(error.message));
  for (const name of ['input', 'event', 'status', 'join', 'leave', 'removed']) host.on(name, value => events.emit(name, value));
  // The public host interface the games' connect() expects, around the real ControllerHost.
  const adapter = {
    get players() {return host.players;},
    on(name, fn) {events.on(name, fn); return () => events.off(name, fn);},
    state() {},
    setView(id, view) {if (host.players.has(id)) host.setView(id, view);},
    instruments(id, patch) {if (host.players.has(id)) return host.instruments(id, patch);},
    playFeedback(id, cue, options) {if (host.players.has(id)) host.playFeedback(id, cue, options);},
    rumble(id, options) {rumble.push(options); if (host.players.has(id)) host.rumble(id, options);},
    stopFeedback(id) {if (host.players.has(id)) host.stopFeedback(id);},
  };
  return {host, origin, errors, rumble, get game() {return game;}, get binding() {return binding;},
    start(players, seed) {binding?.close(); game = racer.create(players, seed); binding = racer.connect(adapter, game, {autoStart: false}); return game;},
    advance(seconds) {for (let left = seconds; left > 1e-8; left -= 1 / 60) binding.tick(Math.min(left, 1 / 60)); binding.sync();},
    async close() {binding?.close(); await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));}};
}
async function tilt(phone, beta) {
  await phone.evaluate(`(() => {window.racePose={alpha:0,beta:${beta},gamma:-90};
    window.raceTimer ||= setInterval(()=>controllerPlusTest.orientation(window.racePose),60);})()`);
  await phone.orientation({alpha: 0, beta, gamma: -90});
}

test('Bumper Circuit first race: a phone tilts on, gets a rocket start, drift-boosts and laps by tilt alone',
  {skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 240000}, async () => {
  if (artifacts) await mkdir(artifacts, {recursive: true});
  const app = await fixture(), T = racerTrack(), proof = {lcd: []};
  const shot = async (target, name) => {if (artifacts) await target.screenshot(path.join(artifacts, name + '.png'));};
  let phone, page;
  try {
    await withControllerTest({chromePath: chrome, timeoutMs: 30000}, async driver => {
      phone = await driver.openPhone(app.host.credentials().joinURL, {name: 'Driver', orientation: 'landscape', width: 844, height: 390, mode: 'gamepad'});
      const seat = await phone.ready(), id = seat.playerId, read = () => app.binding.inputs[id];
      // Like Safari: it does not know the sensors' names, so the first touch has to ask.
      await phone.evaluate("(()=>{for(const api of [DeviceMotionEvent,DeviceOrientationEvent])api.requestPermission=async()=>'granted';navigator.permissions.query=async()=>{throw new TypeError('Unknown name');};return true;})()");
      const g = app.start([{id, name: 'Driver', source: 'phone'}, ...['Nova', 'Jet', 'Comet'].map((name, i) => ({id: 'cpu' + i, name, bot: true}))], 11);
      const me = () => g.public.cars[0], lcd = async () => (await phone.snapshot()).view?.instruments?.lcd || [];
      page = await driver.openPage(app.origin + '/tv', {width: 1920, height: 1080});
      await waitFor(async () => (await phone.snapshot()).mode === 'wheel');
      await waitFor(async () => (await lcd()).at(-1) === 'TAP THE WHEEL', {message: 'The LCD asks for tilt'});
      const opening = await page.evaluate('tv.frame()');
      assert.ok(opening.includes('TAP THE WHEEL'), 'the TV marks the player whose tilt is off');
      assert.ok(opening.some(t => /Hold GAS as the lights turn green/.test(t)), 'one line of help names the wheel’s key');
      assert.ok(!opening.some(t => /\b(B boosts|A brakes|press A|Y drifts)\b/i.test(t)), 'no letters the wheel does not show');
      await shot(page, 'race-1-countdown-tilt-off-tv'); await shot(phone, 'race-1-countdown-tilt-off-phone');
      await phone.tap('wheel'); await tilt(phone, 0);
      await waitFor(() => me().motion?.tilt === 'on' && me().motion.receiving);
      await phone.tap('calibrate'); await tilt(phone, 0);
      await waitFor(() => Math.abs(read()?.axes[0] || 0) < .02);
      // This host is ticked by hand: send the phone the view that tilt has just changed.
      app.binding.sync();
      await waitFor(async () => /HOLD GAS AT GREEN/.test((await lcd()).at(-1)));
      // How far one degree of tilt turns the wheel, for the steering loop below.
      await tilt(phone, 20); await waitFor(() => read()?.axes[0] > .2);
      const gain = read().axes[0] / 20;
      await tilt(phone, 0); await waitFor(() => Math.abs(read()?.axes[0] || 0) < .05);
      await phone.slide('trigger.right', 1); await waitFor(() => read()?.buttons[7] > .9);
      app.advance(1.5); await page.evaluate('tv.frame()'); await shot(page, 'race-2-lights-tv');
      app.advance(1.6);
      assert.equal(g.public.phase, 'play');
      assert.ok(me().boost > .5, 'GAS held through green: a rocket start');
      await waitFor(async () => (await lcd()).at(-1) === 'ROCKET START!');
      await page.evaluate('tv.frame()'); await shot(page, 'race-3-rocket-start-tv'); await shot(phone, 'race-3-rocket-start-phone');
      // Steer by tilting the real phone, a tenth of a second at a time, for a whole lap.
      const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
      let drift = 'waiting', boosted = false, notices = new Set(), off = 0;
      for (let i = 0; i < 300 && me().lap < 1; i++) {
        const c = me(), k = (c.s + 24) % T.n, want = Math.max(-1, Math.min(1, wrap(Math.atan2(T.y[k] - c.y, T.x[k] - c.x) - c.angle) * 2.3));
        const degrees = Math.max(-40, Math.min(40, want / gain));
        await tilt(phone, degrees);
        // The phone eases its wheel toward a new tilt in real time, and this race only moves when the
        // test advances it: let the wheel arrive first, or every step steers with the last one's tilt.
        await waitFor(() => Math.abs((read()?.axes[0] ?? 0) - degrees * gain) < .1, {timeoutMs: 3000, message: `the wheel follows a ${degrees.toFixed(0)}° tilt`});
        if (drift === 'waiting' && c.s > 96 && c.s < 130) {drift = 'holding'; await phone.press('face.west'); await waitFor(() => read()?.buttons[2] > .5);}
        else if (drift === 'holding' && c.driftLevel >= 1) {drift = 'done'; await phone.release('face.west'); await waitFor(() => read()?.buttons[2] < .5);}
        if (!boosted && c.s > 330 && c.charge > .2) {boosted = true; await phone.press('face.south'); await waitFor(() => read()?.buttons[0] > .5); app.advance(.3); await phone.release('face.south');}
        app.advance(.1);
        if (me().notice) notices.add(me().notice.text);
        if (me().offroad) off += .1;
        if (i === 60) {await page.evaluate('tv.frame()'); await shot(page, 'race-4-racing-tv'); await shot(phone, 'race-4-racing-phone');}
      }
      proof.notices = [...notices]; proof.offTrack = off; proof.lapTime = me().lastLap;
      assert.ok(me().lap >= 1, `a lap by tilt (${JSON.stringify(proof)})`);
      assert.ok(notices.has('DRIFT BOOST!') || notices.has('BIG DRIFT BOOST!'), 'holding DRIFT through a bend earned a boost');
      assert.ok(off < 3, 'tilt steering keeps the kart on the track');
      await waitFor(async () => /^LAP 2\/3/.test((await lcd())[0]));
      proof.lcd.push(await lcd());
      assert.ok(app.rumble.length > 4, 'the phone felt the start, boosts and bumps');
      const racing = await page.evaluate('tv.frame()');
      assert.ok(racing.includes('BUMPER CIRCUIT') && racing.includes('Driver'));
      await shot(page, 'race-5-lap-two-tv');
      assert.deepEqual(phone.errors(), []); assert.deepEqual(page.errors(), []); assert.deepEqual(app.errors, []);
      proof.state = g.public;
    });
  } finally {await phone?.close(); await page?.close(); await app.close();}
  if (artifacts) await writeFile(path.join(artifacts, 'race-first-play.json'), JSON.stringify(proof, null, 2));
});
