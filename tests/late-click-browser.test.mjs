// A tap ends in a click of its own. On a busy phone it comes some frames after the finger lifts, when
// DISCONNECT or MENU has already changed the screen, and lands on whatever the new screen shows there:
// DISCONNECT opened "Report a problem" or started the Remote. The rest of such a tap must press nothing.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocketServer } from 'ws';
import { serveControllerAssets } from '../adapters/node-host.mjs';
import { joinURL } from '../src/protocol.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';

const chrome = await findChrome(), browser = { skip: !chrome && 'Chrome unavailable', timeout: 120000 };
const shapes = [[320, 568], [390, 844]].flatMap(([width, height]) => ['portrait', 'landscape'].map(orientation => ({ width, height, orientation })));
const label = ({ width, height, orientation }, mode) => `${width}x${height} ${orientation} ${mode}`;

async function room(t, view, host) {
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res, {})) res.writeHead(404).end(); });
  const wss = new WebSocketServer({ server, path: '/ws' });
  wss.on('connection', socket => socket.on('message', (data, binary) => {
    if (binary || JSON.parse(data).type !== 'hello') return;
    const send = frame => socket.send(JSON.stringify({ v: 1, ...frame }));
    send({ type: 'welcome', role: 'player', room: 'LATE01', playerId: 'p1', resume: 'test-seat-placeholder' });
    send({ type: 'view', view });
    send({ type: 'state', tier: 'standard', room: { id: 'LATE01', name: 'Late', host, players: [{ id: 'p1', name: 'Ada', connected: true }] }, game: {} });
  }));
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(async () => { for (const s of wss.clients) s.terminate(); await new Promise(r => wss.close(r)); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return joinURL(`http://127.0.0.1:${server.address().port}`, 'LATE01', 'test-join-placeholder');
}

// The slow phone: whatever waits for the next frame when the finger lifts has run before the click arrives.
const slowPhone = `(()=>{
  const media=navigator.mediaDevices, frame=window.requestAnimationFrame;
  if(media)media.getUserMedia=async()=>{window.cameraAsked=(window.cameraAsked||0)+1;throw new Error('no camera');};
  let inside=false;
  addEventListener('pointerup',()=>{window.requestAnimationFrame=callback=>{if(inside)return frame(callback);inside=true;try{callback(performance.now());}finally{inside=false;}return 0;};},true);
  addEventListener('pointerup',()=>{window.requestAnimationFrame=frame;});
  window.clicks=0;addEventListener('click',()=>window.clicks++,true);
})()`;
const shown = `({entry:!document.getElementById('entry').hidden,dialogs:[...document.querySelectorAll('dialog')].filter(d=>d.open).map(d=>d.id),mode:controllerPlusTest.snapshot().mode,camera:window.cameraAsked||0,row:document.querySelector('.remote-menu-row[aria-pressed="true"]')?.getAttribute('aria-label')||''})`;
const middle = id => `(()=>{const r=document.getElementById('${id}').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`;
async function touch(p, [x, y]) {
  await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 7, radiusX: 1, radiusY: 1, force: 1 }] });
  await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
}
async function tapAndWait(p, point) {
  await touch(p, point);
  await waitFor(() => p.evaluate('window.clicks>0'), { message: 'the click of the tap arrives' });
  await new Promise(resolve => setTimeout(resolve, 60));
  return p.evaluate(shown);
}

test('DISCONNECT presses nothing on the scan screen, however late its click comes', browser, async t => {
  const url = await room(t, { id: 'ready', kind: 'gamepad', completeControls: true, instruments: { lcd: ['READY'] } }, false), wrong = [];
  await withControllerTest({ chromePath: chrome }, async driver => {
    for (const shape of shapes) for (const mode of ['gamepad', 'wheel', 'flight']) {
      const p = await driver.openPhone(url, { ...shape, mode, name: 'Ada' });
      await p.ready();
      await waitFor(async () => (await p.control('menu.select')).label === 'Disconnect');
      await p.evaluate(slowPhone);
      const now = await tapAndWait(p, (await p.control('menu.select')).center);
      if (!now.entry || now.dialogs.length || now.mode !== mode || now.camera) wrong.push([label(shape, mode), now]);
      else {
        // The next tap is the player's own and counts, also right away.
        await touch(p, await p.evaluate(middle('entry-help')));
        await waitFor(() => p.evaluate("document.getElementById('connection-sheet').open"), { message: 'a new tap right after leaving works' });
      }
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
  });
  assert.deepEqual(wrong, []);
});

test('MENU on a custom screen opens the list and presses none of its rows', browser, async t => {
  const url = await room(t, { id: 'keys', kind: 'surface', surface: { v: 1, id: 'keys', root: { type: 'column', children: [
    { type: 'lcd', id: 'screen', size: 220, title: 'Your turn', text: 'PICK ONE' },
    { type: 'keys', columns: 2, keys: [{ id: 'left', label: 'LEFT', event: 'left' }, { id: 'right', label: 'RIGHT', event: 'right' }] }] } } }, true), wrong = [];
  await withControllerTest({ chromePath: chrome }, async driver => {
    for (const shape of shapes) {
      const p = await driver.openPhone(url, { ...shape, mode: 'remote', name: 'Ada' });
      await p.ready();
      await waitFor(async () => (await p.controls()).some(c => c.id === 'left'));
      await p.evaluate(slowPhone);
      const now = await tapAndWait(p, (await p.control('options')).center);
      // The menu starts on Mode. A click on a row would have selected that row or changed the mode.
      if (now.dialogs.join() !== 'options' || now.row !== '3. Mode, Remote' || now.mode !== 'remote' || now.camera) wrong.push([label(shape, 'remote'), now]);
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
  });
  assert.deepEqual(wrong, []);
});
