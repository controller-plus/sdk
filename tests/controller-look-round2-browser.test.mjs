import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';

const chrome = await findChrome();
const browser = { skip: !chrome && 'Chrome unavailable', timeout: 120000 };
const captureDir = process.env.CONTROLLER_PLUS_ROUND2_CAPTURE_DIR;
const settle = phone => phone.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const view = (mode, id = mode, extra = {}) => mode === 'remote'
  ? { id, kind: 'remote', stick: false, buttons: [{ id: 'face.south', label: 'Swing' }, { id: 'face.east', label: 'Lob' }], instruments: { lcd: ['ROUND 2', 'READY', 'SCORE 0'] }, ...extra }
  : { id, kind: 'gamepad', completeControls: true, instruments: { lcd: ['ROUND 2', 'READY', 'SCORE 0'] }, ...extra };

async function fixture(t, run) {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/events') return res.writeHead(204).end();
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(r => server.listen(49633, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: 'http://127.0.0.1:49633' });
  // A public developer host supplies real welcome/view/input traffic. Only its state
  // envelope is extended to exercise the relay's optional room.host field.
  const originalState = host.state.bind(host);
  let presence, roster = [];
  host.state = () => {
    const frame = originalState();
    if (presence !== undefined) frame.room.host = presence;
    frame.room.players.push(...roster);
    return frame;
  };
  const broadcast = () => {
    const frame = JSON.stringify({ v: 1, ...host.state() });
    for (const p of host.players.values()) if (p.socket?.readyState === 1) p.socket.send(frame);
  };
  const relay = {
    host(value) { presence = value; broadcast(); },
    players(value) { roster = value; broadcast(); },
    reset() { presence = undefined; roster = []; },
  };
  const inputs = [];
  host.on('input', frame => inputs.push(frame));
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  if (captureDir) await mkdir(captureDir, { recursive: true });
  await withControllerTest({ chromePath: chrome }, driver => run({ driver, host, relay, inputs }));
}
async function shot(phone, id) {
  await settle(phone);
  if (captureDir) await phone.screenshot(path.join(captureDir, id + '.png'));
}
async function tapDOM(phone, selector, cancel = false) {
  const p = await phone.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()`);
  await phone.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 999, ...p }] });
  await phone.send('Input.dispatchTouchEvent', { type: cancel ? 'touchCancel' : 'touchEnd', touchPoints: [] });
}
const geometry = `(()=>{
  const selectors=['#turn','#play','#pad','#surface','#remote','#drawn','.remote-shell','.remote-top','.remote-lcd','.remote-deck','.remote-aim','#status-card .status-glass','#status-up','#status-down'];
  return {turn:document.documentElement.dataset.turn||'0',scroll:[scrollX,scrollY],nodes:selectors.flatMap(id=>{
    const e=document.querySelector(id);return e?.getClientRects().length?[{id,rect:e.getBoundingClientRect().toJSON()}]:[];
  }),controls:window.controllerPlusTest.controls().map(({id,rect})=>({id,rect}))};
})()`;
async function sameGeometry(phone, before, label) {
  await settle(phone);
  const after = await phone.evaluate(geometry);
  assert.deepEqual(after, before, label + ': every shell, LCD, deck, aim glass and control stays in exactly the same place');
  assert.ok(await phone.evaluate("!document.getElementById('welcome-back')&&!document.documentElement.classList.contains('welcoming')&&!document.documentElement.style.getPropertyValue('--welcome-space')"), 'no banner or reserved banner space');
  return after;
}
const watchPaint = phone => phone.evaluate(`(()=>{
  window.drawnWords=[];const original=CanvasRenderingContext2D.prototype.fillText;
  CanvasRenderingContext2D.prototype.fillText=function(word,...args){drawnWords.push(String(word));if(drawnWords.length>3000)drawnWords.splice(0,1500);return original.call(this,word,...args)};
})()`);
async function lcdSays(phone, mode, pattern) {
  if (mode === 'remote') assert.match(await phone.evaluate("document.getElementById('status-code').textContent+' '+document.getElementById('status-text').textContent+' '+document.getElementById('status-action').textContent"), new RegExp(pattern.source, 'i'));
  else {
    await waitFor(() => phone.evaluate(`new RegExp(${JSON.stringify(pattern.source)},'i').test(drawnWords.join(' '))`), { message: mode + ': notice must actually be painted on the LCD' });
    assert.equal(await phone.evaluate("getComputedStyle(document.getElementById('status-card')).display"), 'none', 'no floating notice panel over the canvas controller');
  }
}

test('notices, reconnects and game presence preserve every controller layout at phone and tablet sizes', browser, async t => {
  await fixture(t, async ({ driver, host, relay, inputs }) => {
    const measurements = [];
    for (const [width, height] of [[320,568], [390,844], [430,932], [768,1024]]) for (const orientation of ['portrait', 'landscape']) for (const mode of ['gamepad', 'remote', 'wheel', 'flight']) {
      relay.reset(); host.setDefaultView(view(mode));
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation, mode, name: 'Ada' });
      const seat = await phone.ready(), id = `${width}x${height}-${orientation}-${mode}`;
      await settle(phone); await watchPaint(phone);
      const before = await phone.evaluate(geometry);
      await shot(phone, id + '-normal');
      if (mode !== 'remote') assert.equal((await phone.control('menu.select')).label, 'Select', 'an older relay without host keeps SELECT');

      // Since 0.24.0 a pad that shows the game's own LCD lines (this view has them) keeps them:
      // who joins or leaves goes to Connection details. The Remote says it on the notice row it
      // keeps beside the game's three lines, as before.
      const shown = async text => (await phone.snapshot()).status?.text === text;
      const told = async text => mode === 'remote' ? shown(text) : (await phone.snapshot()).details.some(d => (d.text || d).includes(text));
      const where = mode === 'remote' ? 'on the Remote' : 'in Connection details';
      relay.players([{ id: 'p99', name: 'Bora', connected: true }]);
      await waitFor(() => told('Bora joined.'), { message: `${id}: the join is ${where}` });
      if (mode === 'remote') await lcdSays(phone, mode, /BORA JOINED/);
      else assert.ok(!await shown('Bora joined.'), id + ': the join does not cover the game lines');
      await sameGeometry(phone, before, id + '/join');
      await shot(phone, id + '-player-joined');
      relay.players([]);
      await waitFor(() => told('Bora left.'), { message: `${id}: the leave is ${where}` });
      if (mode !== 'remote') assert.ok(!await shown('Bora left.'), id + ': the leave does not cover the game lines');
      await sameGeometry(phone, before, id + '/leave'); await shot(phone, id + '-player-left');

      const notice = { code: 'X8', text: 'The next round starts soon.', level: 'info' };
      host.setView(seat.playerId, view(mode, 'notice', { notice }));
      await waitFor(async () => (await phone.snapshot()).status?.code === 'X8');
      await sameGeometry(phone, before, id + '/game-notice'); await shot(phone, id + '-notice');
      host.setView(seat.playerId, view(mode, 'ready'));
      await waitFor(async () => (await phone.snapshot()).view?.id === 'ready');

      await phone.disconnect();
      await waitFor(async () => (await phone.snapshot()).status?.code === 'N3');
      await sameGeometry(phone, before, id + '/reconnecting'); await lcdSays(phone, mode, /N3/);
      await shot(phone, id + '-reconnecting');
      assert.equal((await phone.reconnect()).playerId, seat.playerId, 'reconnect keeps the seat');
      await waitFor(async () => (await phone.snapshot()).status?.text === 'Welcome back, Ada');
      await sameGeometry(phone, before, id + '/welcome'); await lcdSays(phone, mode, /WELCOME BACK/);
      await shot(phone, id + '-welcome');

      // A held action is released as soon as the game vanishes, even though the relay
      // socket remains open. The replacement key must never send SELECT to the game.
      await phone.press('face.south');
      await waitFor(() => host.players.get(seat.playerId).input.buttons[0] === 1);
      relay.host(false);
      await waitFor(async () => (await phone.snapshot()).status?.code === 'G2');
      await waitFor(() => host.players.get(seat.playerId).input.buttons.every(v => v === 0));
      await phone.release();
      await sameGeometry(phone, before, id + '/host-gone'); await lcdSays(phone, mode, /GAME NOT RESPONDING/);
      const missingKey = mode === 'remote' ? null : await phone.control('menu.select');
      if (missingKey) assert.equal(missingKey.label, 'Disconnect');
      else {
        assert.notEqual(await phone.evaluate("document.getElementById('status-motion').textContent"), 'DISCONNECT');
        assert.equal((await phone.control('calibrate')).label, 'CENTER', 'Remote keeps CENTER while waiting for a game');
        const key = await phone.evaluate(`(()=>{const e=document.querySelector('[data-remote-control="calibrate"]'),r=e.getBoundingClientRect();return {w:r.width,h:r.height,fits:e.scrollWidth<=e.clientWidth,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e}})()`);
        assert.ok(key.w >= 44 && key.h >= 44 && key.fits && key.hit, 'Remote CENTER remains usable while the game is absent');
      }
      await shot(phone, id + '-host-gone');
      for (const unknown of [undefined, 'false', null]) {
        relay.host(unknown); await settle(phone);
        assert.equal((await phone.snapshot()).status?.code, 'G2', 'omitted and nonboolean host fields never invent recovery');
      }
      relay.host(true);
      await waitFor(async () => (await phone.snapshot()).status?.code !== 'G2');
      await sameGeometry(phone, before, id + '/host-returned');
      if (mode !== 'remote') assert.equal((await phone.control('menu.select')).label, 'Select');
      else assert.equal((await phone.control('calibrate')).label, 'CENTER');
      await shot(phone, id + '-host-returned');
      if (mode !== 'remote') {
        await phone.press('menu.select');
        await waitFor(() => host.players.get(seat.playerId).input.buttons[8] === 1);
        await phone.release();
        await waitFor(() => host.players.get(seat.playerId).input.buttons[8] === 0);
      }

      relay.host(false);
      await waitFor(async () => (await phone.snapshot()).status?.code === 'G2');
      const inputIndex = inputs.length;
      if (mode === 'remote') {
        await phone.tap('calibrate');
        assert.equal((await phone.snapshot()).connected, true, 'CENTER never disconnects Remote');
        await phone.tap('options');
        await phone.evaluate("document.getElementById('leave-room').click()");
      }
      else await phone.tap('menu.select');
      await waitFor(() => !host.players.get(seat.playerId).socket);
      assert.deepEqual(await phone.evaluate(`({entry:document.getElementById('entry').hidden,last:sessionStorage.getItem('tap-last-join'),seat:sessionStorage.getItem(${JSON.stringify('tap-seat:' + host.room)}),name:localStorage.getItem('tap-player-name'),turn:document.documentElement.dataset.turn||'0'})`),
        { entry: false, last: null, seat: null, name: 'Ada', turn: '0' }, 'DISCONNECT returns home, clears only session credentials and keeps the name');
      assert.equal((await phone.snapshot()).mode, mode, id + ': DISCONNECT must not click the scanner Remote button beneath the released touch');
      assert.equal((await phone.snapshot()).connected, false);
      assert.equal((await phone.snapshot()).room, null);
      assert.ok(inputs.slice(inputIndex).every(f => f.input.buttons[8] === 0), 'DISCONNECT never sends SELECT');
      await shot(phone, id + '-disconnected');
      assert.deepEqual(phone.errors(), []);
      measurements.push({ id, width, height, orientation, mode, before, notice: 'identical', reconnecting: 'identical', welcome: 'identical', hostGone: 'identical', hostReturned: 'identical', disconnect: 'closed and cleared' });
      await phone.close(); host.remove(seat.playerId);
    }
    if (captureDir) await writeFile(path.join(captureDir, 'geometry.json'), JSON.stringify(measurements, null, 2));
  });
});

test('welcome clears on the LCD without movement; game absence survives real pings and stale gestures', browser, async t => {
  await fixture(t, async ({ driver, host, relay, inputs }) => {
    host.setDefaultView(view('gamepad'));
    const phone = await driver.openPhone(host.credentials().joinURL, { width: 390, height: 844, name: 'Ada' });
    const seat = await phone.ready(); await settle(phone); const before = await phone.evaluate(geometry);
    await phone.reload();
    await waitFor(async () => (await phone.snapshot()).status?.text === 'Welcome back, Ada');
    await sameGeometry(phone, before, 'reload welcome');
    await waitFor(async () => !(await phone.snapshot()).status, { timeoutMs: 5500, message: 'welcome must expire' });
    await sameGeometry(phone, before, 'expired welcome');
    await shot(phone, '390x844-portrait-gamepad-welcome-expired');
    relay.host(false);
    await waitFor(async () => (await phone.snapshot()).status?.code === 'G2');
    const initialPing = await phone.evaluate("document.getElementById('connection-details').textContent");
    await waitFor(async () => (await phone.evaluate("document.getElementById('connection-details').textContent")) !== initialPing, { timeoutMs: 8000, message: 'a real relay ping must arrive' });
    assert.equal((await phone.snapshot()).status?.code, 'G2', 'a live relay never clears a missing game');

    const key = await phone.control('menu.select');
    await phone.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 992, x: key.center[0], y: key.center[1] }] });
    await phone.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] });
    assert.equal((await phone.snapshot()).connected, true, 'cancelling DISCONNECT leaves the session open');
    await phone.press('menu.select'); relay.host(true); await waitFor(async () => (await phone.snapshot()).status?.code !== 'G2'); await settle(phone); await phone.release();
    assert.equal((await phone.snapshot()).connected, true, 'recovery during a held DISCONNECT cannot leave the game');
    relay.host(false); await settle(phone);
    await phone.press('menu.select');
    const p = (await phone.control('face.south')).center;
    await phone.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ id: [...phone.touches.values()][0].id, x: p[0], y: p[1] }] });
    await phone.release();
    assert.equal((await phone.snapshot()).connected, true, 'sliding off DISCONNECT does not activate it');

    await phone.evaluate('document.querySelector(\'[data-control="menu.select"]\').focus()');
    const inputIndex = inputs.length;
    await phone.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await phone.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 });
    await waitFor(() => !host.players.get(seat.playerId).socket);
    assert.ok(inputs.slice(inputIndex).every(f => f.input.buttons[8] === 0), 'keyboard activation leaves without SELECT');
    await phone.send('Page.reload');
    await waitFor(() => phone.evaluate("typeof window.controllerPlusTest==='object'&&!document.getElementById('entry').hidden"));
    assert.equal((await phone.snapshot()).room, null, 'reloading after DISCONNECT never rejoins');
    assert.deepEqual(phone.errors(), []);
  });
});
