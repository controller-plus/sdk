// The waiting room in a real browser: the chosen game plays itself behind its title, silently, until the first
// state of a real round; with reduced motion it stands still.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {findChrome, waitFor, withControllerTest} from '../testing/index.mjs';
import {serveControllerAssets} from '../adapters/node-host.mjs';

const chrome = await findChrome();
const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;overflow:hidden}canvas{display:block;width:100vw;height:100vh}</style><canvas></canvas>
<script type="module">
window.sounds = 0;
for (const name of ['createOscillator', 'createBufferSource']) {
  const make = BaseAudioContext.prototype[name];
  BaseAudioContext.prototype[name] = function () {window.sounds++; return make.call(this);};
}
const {createScene} = await import('/sdk/examples/games/scene.mjs'), {GAMES} = await import('/sdk/examples/games/index.mjs');
const canvas = document.querySelector('canvas'), ctx = canvas.getContext('2d'), fill = ctx.fillText.bind(ctx);
window.words = new Set(); ctx.fillText = (text, ...rest) => {words.add(String(text)); fill(text, ...rest);};
const small = document.createElement('canvas'); small.width = 64; small.height = 36;
const pixels = small.getContext('2d', {willReadFrequently: true});
window.picture = () => {pixels.drawImage(canvas, 0, 0, 64, 36); return Array.from(pixels.getImageData(0, 0, 64, 36).data);};
window.open = (gameId, options) => {
  window.scene?.destroy(); words.clear();
  window.scene = createScene(canvas, options);
  lobby(gameId, []); scene.start();
};
window.lobby = (gameId, players) => {const d = GAMES[gameId].definition; scene.setLobby({gameId, title: d.name, genre: d.genre, description: d.description, players, minPlayers: 1});};
// A real round, stepped and sent as a game's server does it.
window.round = id => {
  const game = GAMES[id].create([{id: 'p1', name: 'Ada'}, {id: 'p2', name: 'Ben'}], 7), send = () => {GAMES[id].step(game, {}, .05); scene.push(JSON.parse(JSON.stringify(game.public)));};
  send(); window.server = setInterval(send, 50);
};
addEventListener('pointerdown', () => scene.enableAudio());   // a browser allows sound after a real click
window.ready = true;
</script>`;

test('A waiting room plays its game silently, gives way to a real round, and respects reduced motion', {skip: !chrome && 'Install Chrome or set CHROME_PATH.', timeout: 90000}, async () => {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/') return res.writeHead(200, {'Content-Type': 'text/html'}).end(html);
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}/`, differ = (a, b) => a.filter((v, i) => Math.abs(v - b[i]) > 12).length;
  try {
    await withControllerTest({chromePath: chrome, timeoutMs: 20000}, async driver => {
      const page = await driver.openPage(origin, {width: 1280, height: 720});
      await page.waitFor('window.ready');
      for (const id of ['bumper-circuit', 'orbit-crew']) {
        await page.evaluate(`open('${id}')`);
        for (const type of ['mousePressed', 'mouseReleased']) await page.send('Input.dispatchMouseEvent', {type, x: 640, y: 300, button: 'left', clickCount: 1});
        await page.waitFor('scene.audioEnabled');
        await page.waitFor(`scene.attract?.id==='${id}'`);
        assert.equal(await page.evaluate('scene.view'), null, 'nobody is playing');
        // The first second is the same dark title; the game fades in and moves behind it.
        await waitFor(async () => {const first = await page.evaluate('picture()'); await new Promise(r => setTimeout(r, 400)); return differ(first, await page.evaluate('picture()')) > 40;}, {message: `${id} moves in its lobby`});
        assert.ok(await page.evaluate(`[...words].some(w => w.toUpperCase().includes(${JSON.stringify(id.split('-')[0].toUpperCase())}))`), 'its title is in the picture');
        assert.equal(await page.evaluate('sounds'), 0, 'the waiting room is silent');
        // Read in the same moment as the first state comes in: never the players of the waiting picture.
        assert.equal(await page.evaluate(`(round('${id}'),scene.view)`), null, 'nobody of the lobby is taken for a player');
        await page.waitFor('scene.view!==null');
        assert.equal(await page.evaluate('scene.attract'), null, 'a real round takes the screen');
        // The same counter does count: the countdown of the round is heard.
        await page.waitFor('sounds>0');
        await page.evaluate('(clearInterval(server),scene.push(null),true)');
        await page.waitFor(`scene.attract?.id==='${id}'&&scene.view===null`);
        await page.evaluate('(window.sounds=0,true)');
      }
      await page.evaluate("open('bumper-circuit',{attract:false})"); await page.waitFor('scene.stats().fps>0', 5000).catch(() => {});
      assert.equal(await page.evaluate('scene.attract'), null, 'attract: false keeps the still picture');
      await page.send('Emulation.setEmulatedMedia', {features: [{name: 'prefers-reduced-motion', value: 'reduce'}]});
      await page.evaluate("open('bumper-circuit')"); await page.waitFor("scene.attract?.id==='bumper-circuit'");
      const time = await page.evaluate('scene.attract.state.public.time'); await new Promise(r => setTimeout(r, 600));
      assert.equal(await page.evaluate('scene.attract.state.public.time'), time, 'with reduced motion the game stands still');
      // Nothing else moves either: no fade, no pulse in the card. And it is a picture of the game, not a dark one.
      const calm = await page.evaluate('picture()'); await new Promise(r => setTimeout(r, 1500));
      assert.equal(await page.evaluate(`picture().filter((v, i) => v !== ${JSON.stringify(calm)}[i]).length`), 0, 'the picture stands still');
      assert.ok(calm.slice(0, 64 * 18 * 4).filter((v, i) => i % 4 < 3 && v > 90).length > 400, 'the track is seen');
      // Somebody who joins is still shown at once.
      await page.evaluate("(lobby('bumper-circuit',[{id:'p1',name:'Ada',color:'#22c7b8'}]),true)");
      await waitFor(async () => differ(calm, await page.evaluate('picture()')) > 10, {timeoutMs: 2000, message: 'a new player appears in the still picture'});
      await page.evaluate('(scene.destroy(),true)');
      assert.deepEqual(page.errors(), []);
    });
  } finally {server.closeAllConnections(); await new Promise(resolve => server.close(resolve));}
});
