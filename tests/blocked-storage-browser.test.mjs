// A browser can block a site's storage (strict privacy settings, some in-app browsers): reading
// localStorage or sessionStorage, or opening IndexedDB, then throws. The player still joins and plays.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {createHash} from 'node:crypto';
import {readdir, readFile} from 'node:fs/promises';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';

const BLOCKED = `(()=>{
  const no = () => { throw new DOMException('Access is denied for this document.', 'SecurityError'); };
  for (const name of ['localStorage', 'sessionStorage']) Object.defineProperty(window, name, {configurable: true, get: no});
  IDBFactory.prototype.open = no;
  window.problems = [];
  addEventListener('error', e => problems.push(e.message));
  addEventListener('unhandledrejection', e => problems.push('promise: ' + (e.reason?.message || e.reason)));
})()`;

test('a phone whose browser blocks site storage joins, plays and hears the game', {timeout: 60000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const sounds = new URL('../assets/feedback/', import.meta.url);
  const wav = await readFile(new URL((await readdir(sounds)).find(name => name.endsWith('.wav')), sounds));
  const server = http.createServer(async (req, res) => {
    if (req.url === '/horn.wav') return res.writeHead(200, {'Content-Type': 'audio/wav'}).end(wav);
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({server, origin, game: {id: 'blocked-storage', name: 'Demo game', controls: {}}});
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  host.registerFeedbackCatalog([{id: 'horn', fallback: 'ui.tap', pattern: [{atMs: 0, durationMs: 30, intensity: 1}],
    sound: {mime: 'audio/wav', url: origin + '/horn.wav', sha256: createHash('sha256').update(wav).digest('hex'), maxBytes: wav.length}}]);
  // A game that suggests the Remote: the pad tells the player so once, which it remembers per tab.
  host.setDefaultView({kind: 'gamepad', title: 'Demo game', motion: 'remote'});
  const heard = [];
  host.on('feedback-result', result => heard.push(result.status));
  await withControllerTest({}, async driver => {
    const phone = await driver.openPhone(origin + '/sdk/web/controller.html', {name: 'Ada', orientation: 'landscape'});
    await phone.send('Page.addScriptToEvaluateOnNewDocument', {source: BLOCKED});
    await phone.send('Page.navigate', {url: host.credentials().joinURL.replace('#', '?test#')});
    const problems = () => phone.evaluate('window.problems');
    await waitFor(() => phone.evaluate("!!window.problems&&(document.getElementById('name-prompt')?.open||!document.getElementById('pad')?.hidden)"));
    // Nothing remembers the name, so the page may ask for it.
    await phone.evaluate("(()=>{if(document.getElementById('name-prompt').open)document.getElementById('name-skip').click();return true})()");
    await waitFor(() => phone.evaluate("!document.getElementById('pad').hidden&&document.getElementById('entry').hidden"));
    assert.deepEqual(await problems(), [], 'joining');
    // The first touch starts the sounds. The game's own one is fetched, then kept in memory.
    for (const type of ['touchStart', 'touchEnd']) await phone.send('Input.dispatchTouchEvent', {type, touchPoints: type === 'touchStart' ? [{x: 700, y: 200}] : []});
    const seat = [...host.players.values()].find(player => player.socket);
    let sent = 0;
    await waitFor(async () => {
      host.feedback(seat.id, {mode: 'cue', cue: 'horn', id: 'horn-' + sent++});
      await new Promise(resolve => setTimeout(resolve, 200));
      return heard.includes('played');
    });
    assert.deepEqual(await problems(), [], 'playing');
    await phone.close();
  });
});
