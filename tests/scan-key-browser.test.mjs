// The scan screen's own key, the menu's BACK key and a game's controller choice (Kaan, 18 Dec 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {noCodeText} from '../web/pairing-language.mjs';

async function assets(t) {
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  return server;
}
const settle = p => p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
// Where the arrow on the glass and SCAN QR are, whether the ring is lit, and the words.
const scanScreen = `(()=>{const key=document.getElementById('open-camera'),k=key.getBoundingClientRect(),arrow=document.querySelector('.scan-pointer'),a=arrow.getBoundingClientRect(),ring=getComputedStyle(key,'::after'),title=document.getElementById('entry-title');
  return {title:title.textContent,detail:document.getElementById('join-message').textContent,word:key.textContent,spoken:key.getAttribute('aria-label'),first:document.querySelector('.entry-actions').firstElementChild.id,
    keyX:k.left+k.width/2,keyTop:k.top,keySize:[k.width,k.height],arrow:arrow.getClientRects().length?{x:a.left+a.width/2,bottom:a.bottom}:null,ring:ring.display!=='none'&&ring.content!=='none'?ring.animationName:null,
    titleSize:parseFloat(getComputedStyle(title).fontSize),detailSize:parseFloat(getComputedStyle(document.getElementById('join-message')).fontSize),
    fonts:[key,title,document.getElementById('enter-code-key'),document.getElementById('entry-help')].map(e=>getComputedStyle(e).fontFamily)};})()`;

test('the scan screen says SCAN QR CODE in big letters and points at its lime key', {timeout: 60000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t);
  await withControllerTest({}, async driver => {
    for (const [width, height] of [[390, 844], [844, 390], [320, 568]]) {
      const p = await driver.openPhone(`http://127.0.0.1:${server.address().port}/sdk/web/controller.html`, {width, height, orientation: width > height ? 'landscape' : 'portrait', name: 'Ada'});
      await waitFor(() => p.evaluate("typeof controllerPlusTest==='object'"));
      await settle(p);
      const s = await p.evaluate(scanScreen), at = `${width}x${height}`;
      assert.equal(s.title, 'SCAN QR CODE', at); assert.equal(s.detail, 'ON YOUR GAME OR COMPUTER', at);
      assert.equal(await p.evaluate("document.getElementById('camera-note').textContent"), '', at + ' a game shows its own code: nothing about controller.plus');
      assert.equal(s.word, 'SCAN QR', at); assert.equal(s.spoken, 'Scan QR code', at); assert.equal(s.first, 'open-camera', at);
      assert.ok(s.keySize[0] >= 120 && s.keySize[1] >= 44, at + ' SCAN QR is the big key: ' + s.keySize);
      assert.ok(s.arrow && Math.abs(s.arrow.x - s.keyX) <= 2 && s.arrow.bottom <= s.keyTop, at + ' the arrow stands above the key: ' + JSON.stringify(s));
      assert.equal(s.ring, 'scan-breathe', at);
      assert.ok(s.titleSize >= 15 && s.detailSize >= 12, at + ' big LCD words: ' + [s.titleSize, s.detailSize]);
      assert.ok(s.fonts.every(f => /^Pixel/.test(f)), at + ' no app fonts on the handheld: ' + s.fonts);
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
    const p = await driver.openPhone(`http://127.0.0.1:${server.address().port}/sdk/web/controller.html`, {width: 390, height: 844, name: 'Ada'});
    await waitFor(() => p.evaluate("typeof controllerPlusTest==='object'"));
    // While the camera films, the key is STOP and nothing points at it.
    await p.evaluate("(()=>{const c=document.createElement('canvas');c.width=c.height=64;const x=c.getContext('2d');x.fillRect(0,0,64,64);Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>c.captureStream(5)}});document.getElementById('open-camera').click();return true})()");
    await waitFor(() => p.evaluate("!document.getElementById('camera-area').hidden"));
    let s = await p.evaluate(scanScreen);
    assert.equal(s.word, 'STOP'); assert.equal(s.spoken, 'Stop camera'); assert.equal(s.arrow, null); assert.equal(s.ring, null);
    await p.evaluate("(()=>{document.getElementById('open-camera').click();return true})()");
    await waitFor(() => p.evaluate("document.getElementById('camera-area').hidden"));
    s = await p.evaluate(scanScreen);
    assert.equal(s.word, 'SCAN QR'); assert.ok(s.arrow); assert.equal(s.ring, 'scan-breathe');
    // A status with a code takes the glass: no arrow, no ring, the code and its words.
    await p.evaluate("(()=>{Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:undefined});document.getElementById('open-camera').click();return true})()");
    await waitFor(async () => (await p.snapshot()).status?.code === 'S4');
    s = await p.evaluate(scanScreen);
    assert.equal(s.title, 'Connection'); assert.equal(s.arrow, null); assert.equal(s.ring, null);
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('scanning from MENU during a game keeps that game: its next screens leave the scan screen open, and BACK returns to it', {timeout: 60000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t);
  const host = new ControllerHost({server, origin: `http://127.0.0.1:${server.address().port}`, game: {id: 'laps', name: 'Laps', controls: {}}});
  t.after(() => host.close());
  // A game with live readouts sends its screen again many times a second.
  let lap = 0;
  const readouts = setInterval(() => { for (const p of host.players.values()) host.instruments(p.id, {lcd: ['LAP ' + ++lap]}); }, 50);
  t.after(() => clearInterval(readouts));
  const camera = "(()=>{const c=document.createElement('canvas');c.width=c.height=64;c.getContext('2d').fillRect(0,0,64,64);window.tracks=[];Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{const s=c.captureStream();window.tracks.push(...s.getTracks());return s}}});return true})()";
  const state = "(()=>{const seen=id=>document.getElementById(id).getClientRects().length>0,back=document.getElementById('entry-back').getBoundingClientRect();return {scan:!document.getElementById('entry').hidden,back:seen('entry-back'),remote:seen('entry-remote'),size:[back.width,back.height],filming:window.tracks.some(t=>t.readyState==='live')}})()";
  const openScan = async p => {
    await p.evaluate("(()=>{document.getElementById('settings-button').click();return true})()");
    await waitFor(() => p.evaluate("document.getElementById('options').open"));
    // The first press selects the row, the second opens it.
    for (let press = 0; press < 2; press++) await p.evaluate("(()=>{[...document.querySelectorAll('#console-pad .menu-spoken button')].find(b=>/Scan QR code/.test(b.textContent)).click();return true})()");
  };
  await withControllerTest({}, async driver => {
    const p = await driver.openPhone(host.credentials().joinURL, {width: 390, height: 844, name: 'Ada'});
    const seat = await p.ready();
    await p.evaluate(camera);
    await openScan(p);
    await waitFor(() => p.evaluate("!document.getElementById('camera-area').hidden"));
    const from = lap;
    await waitFor(() => lap > from + 6);
    let now = await p.evaluate(state);
    assert.deepEqual([now.scan, now.filming, now.back, now.remote], [true, true, true, false], 'the scan screen stays while the game goes on');
    assert.ok(now.size.every(v => v >= 44), 'BACK is a full key: ' + now.size);
    await p.evaluate("(()=>{document.getElementById('entry-back').click();return true})()");
    await settle(p);
    now = await p.evaluate(state);
    assert.deepEqual([now.scan, now.filming], [false, false], 'BACK closes the scan screen and the camera');
    assert.equal(host.players.size, 1);
    const pressed = new Promise(resolve => host.on('input', e => e.playerId === seat.playerId && e.input.buttons[0] === 1 && resolve(true)));
    await p.tap('face.south');
    assert.equal(await pressed, true, 'the controller plays on');
    // The game ends while the player scans: there is nothing to go back to.
    await openScan(p);
    await waitFor(async () => (await p.evaluate(state)).back);
    host.remove(seat.playerId);
    await waitFor(async () => { const s = await p.evaluate(state); return s.scan && !s.back && s.remote; });
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('before a game the menu starts with Scan QR code and Enter code, and its MENU key is BACK', {timeout: 60000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t);
  await withControllerTest({}, async driver => {
    const p = await driver.openPhone(`http://127.0.0.1:${server.address().port}/sdk/web/controller.html`, {width: 844, height: 390, orientation: 'landscape', name: 'Ada'});
    await waitFor(() => p.evaluate("typeof controllerPlusTest==='object'"));
    await p.evaluate("(()=>{document.getElementById('settings-button').click();return true})()");
    await waitFor(() => p.evaluate("document.getElementById('options').open"));
    await settle(p);
    const rows = await p.evaluate("[...document.querySelectorAll('#console-pad .menu-spoken button')].map(b=>b.textContent)");
    assert.deepEqual(rows.slice(0, 2), ['1. Scan QR code, Open', '2. Enter code, Open']);
    assert.match(rows[2], /^3\. Mode, /);
    assert.ok(!rows.some(r => /Practice|Play computer games/.test(r)));
    assert.equal(rows.filter(r => /Scan QR code/.test(r)).length, 1, 'one way to scan in the list');
    const back = "document.querySelector('#console-pad .pad-control[data-control=\"options\"]')";
    assert.equal(await p.evaluate(back + ".getAttribute('aria-label')"), 'Back');
    assert.equal(await p.evaluate(back + ".getAttribute('aria-description')"), 'Go back');
    await p.evaluate(`(()=>{${back}.click();return true})()`);
    await waitFor(async () => !(await p.evaluate("document.getElementById('options').open")), {message: 'BACK closes the menu'});
    await waitFor(() => p.evaluate("!document.querySelector('#console-pad .menu-spoken')"), {message: 'the closed menu is taken down'});
    // Enter code from the list opens the code entry on the scan screen.
    await p.evaluate("(()=>{document.getElementById('settings-button').click();return true})()");
    await waitFor(() => p.evaluate("document.getElementById('options').open"));
    await p.evaluate("(()=>{const b=document.querySelectorAll('#console-pad .menu-spoken button')[1];b.click();return true})()");
    await p.evaluate("(()=>{const b=document.querySelectorAll('#console-pad .menu-spoken button')[1];b.click();return true})()");
    await waitFor(() => p.evaluate("!document.getElementById('entry').hidden&&document.getElementById('entry').classList.contains('entering-code')&&!document.getElementById('options').open"));
    // Its BACK goes one step back: to the menu, on Enter code.
    await settle(p);
    await p.evaluate("(()=>{document.getElementById('code-back').click();return true})()");
    await waitFor(() => p.evaluate("document.getElementById('options').open&&!document.getElementById('entry').classList.contains('entering-code')"), {message: 'BACK from Enter code reopens the menu'});
    await waitFor(() => p.evaluate("document.querySelector('#console-pad .menu-spoken button[aria-pressed=\"true\"]')?.textContent==='2. Enter code, Open'"), {message: 'the menu opens on Enter code'});
    // BACK from the scan key's own Enter code stays on the scan screen.
    await p.evaluate(`(()=>{${back}.click();return true})()`);
    await waitFor(async () => !(await p.evaluate("document.getElementById('options').open")));
    await settle(p);
    await p.evaluate("(()=>{document.getElementById('enter-code-key').click();return true})()");
    await waitFor(() => p.evaluate("document.getElementById('entry').classList.contains('entering-code')"));
    await p.evaluate("(()=>{document.getElementById('code-back').click();return true})()");
    await waitFor(() => p.evaluate("!document.getElementById('entry').classList.contains('entering-code')"));
    assert.equal(await p.evaluate("document.getElementById('options').open"), false, 'the key-opened entry goes back to the scan screen');
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test("a game's controller lasts for that game; the player's own comes back after it", {timeout: 60000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t);
  const host = new ControllerHost({server, origin: `http://127.0.0.1:${server.address().port}`});
  t.after(() => host.close());
  await withControllerTest({}, async driver => {
    const p = await driver.openPhone(host.credentials().joinURL, {width: 844, height: 390, orientation: 'landscape', name: 'Ada'});
    const seat = await p.ready();
    await p.setSetting('mode', 'wheel');
    const mode = async want => { await waitFor(async () => (await p.snapshot()).mode === want, {message: 'mode ' + want}); };
    await mode('wheel');
    host.setView(seat.playerId, {kind: 'gamepad', id: 'sky', title: 'Sky Slalom', modes: ['flight']});
    await mode('flight');
    assert.equal(await p.evaluate("localStorage.getItem('controller-mode')"), 'wheel', "the game's choice is never saved");
    // The next game names no controller: the player's own comes back.
    host.setView(seat.playerId, {kind: 'gamepad', id: 'lobby', title: 'Lobby'});
    await mode('wheel');
    // Leaving ends a game's choice too.
    host.setView(seat.playerId, {kind: 'gamepad', id: 'sky-2', title: 'Sky Slalom', modes: ['flight']});
    await mode('flight');
    await p.evaluate("(()=>{document.getElementById('leave-room').click();return true})()");
    await mode('wheel');
    assert.equal(await p.evaluate("localStorage.getItem('controller-mode')"), 'wheel');
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('controller.plus itself also says where a code is, and a short screen keeps that line whole', {timeout: 60000}, async t => {
  for (const host of ['controller.plus', 'www.controller.plus']) assert.equal(noCodeText(host), 'NO CODE? OPEN CONTROLLER.PLUS ON YOUR COMPUTER');
  for (const host of ['127.0.0.1', 'notcontroller.plus', 'controller.plus.example.com', '', undefined]) assert.equal(noCodeText(host), '', String(host));
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t);
  await withControllerTest({}, async driver => {
    for (const [width, height] of [[390, 844], [360, 640], [360, 560], [320, 568], [844, 390], [800, 300], [667, 320]]) {
      const p = await driver.openPhone(`http://127.0.0.1:${server.address().port}/sdk/web/controller.html`, {width, height, orientation: width > height ? 'landscape' : 'portrait', name: 'Ada'});
      await waitFor(() => p.evaluate("typeof controllerPlusTest==='object'"));
      const at = `${width}x${height}`;
      for (const line of ['NO CODE? OPEN CONTROLLER.PLUS ON YOUR COMPUTER', '¿SIN CÓDIGO? ABRE CONTROLLER.PLUS EN TU COMPUTADORA']) {
        // The page is served by this computer here, so the line and its class are put in as controller.plus has them.
        await p.evaluate(`(()=>{document.getElementById('camera-note').textContent=${JSON.stringify(line)};document.getElementById('entry-title').textContent=${JSON.stringify(line[0] === 'N' ? 'SCAN QR CODE' : 'LEE EL CÓDIGO QR')};document.getElementById('entry').classList.add('no-code');return true})()`);
        await settle(p);
        const g = await p.evaluate("(()=>{const box=e=>{const r=document.getElementById(e).getBoundingClientRect();return {top:r.top,bottom:r.bottom}},view=box('entry-viewport'),arrow=document.querySelector('.scan-pointer').getBoundingClientRect();return {view,title:box('entry-title'),note:box('camera-note'),arrow:arrow.top}})()");
        assert.ok(g.title.top >= g.view.top - 1, `${at} ${line}: the title is whole ${JSON.stringify(g)}`);
        assert.ok(g.note.bottom <= g.arrow + 1, `${at} ${line}: the arrow stays under the words ${JSON.stringify(g)}`);
      }
      await p.close();
    }
  });
});

test('the cartridge reaches the top of the glass and slides into the slot on press', {timeout: 30000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t);
  await withControllerTest({}, async driver => {
    const p = await driver.openPhone(`http://127.0.0.1:${server.address().port}/join`, {width: 667, height: 331, orientation: 'landscape', name: 'Ada'});
    await waitFor(() => p.evaluate("typeof controllerPlusTest==='object'"));
    await p.evaluate("document.getElementById('entry-remote').click()");
    await p.setSetting('mode', 'gamepad');
    await settle(p);
    const { rect: [, top, , height] } = await p.control('practice');
    assert.ok(top === 0 && height >= 40);
    assert.ok(await p.evaluate("!!document.elementFromPoint(innerWidth/2, 1).closest('.practice-key')"));
    const position = () => p.evaluate("(()=>{const c=document.querySelector('.cartridge');return c.getBoundingClientRect().top / parseFloat(getComputedStyle(c).scale)})()");
    const before = await position();
    await p.press('practice');
    await waitFor(async () => Math.abs(await position() - before - 5) < .1);
    await p.release('practice');
    await waitFor(async () => (await p.snapshot()).practice?.phase === 0);
    await p.tap('menu.select');
    await waitFor(async () => (await p.controls()).some(c => c.id === 'practice'));
  });
});

test('Practice loads on demand and a join link takes over a running round', {timeout: 30000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = await assets(t), origin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({server, origin, game: {id: 'laps', name: 'Laps', controls: {}}});
  t.after(() => host.close());
  let requests = 0;
  server.on('request', req => { if (req.url === '/sdk/web/pocket.wasm') requests++; });
  await withControllerTest({}, async driver => {
    const p = await driver.openPhone(origin + '/join', {width: 844, height: 390, orientation: 'landscape', name: 'Ada'});
    await waitFor(() => p.evaluate("typeof controllerPlusTest==='object'"));
    assert.equal(requests, 0);
    await p.evaluate("document.getElementById('entry-practice').click()");
    const phase = n => waitFor(async () => (await p.snapshot()).practice?.phase === n);
    await phase(0);
    assert.equal(requests, 1);
    assert.equal((await p.control('menu.select')).label, 'Back');
    await p.tap('menu.start'); await phase(1);
    await settle(p);
    await p.tap('menu.start'); await phase(3);
    await p.tap('menu.select'); await phase(0);
    await p.tap('menu.start'); await phase(1);
    await p.evaluate(`location.hash=${JSON.stringify(new URL(host.credentials().joinURL).hash)}`);
    await p.ready();
    assert.equal((await p.snapshot()).practice, null);
    assert.ok(await p.evaluate("!document.querySelector('.practice-glass') && !controllerPlusTest.menuRows().some(r=>r.title==='Practice')"));
    assert.deepEqual(p.errors(), []);
  });
});
