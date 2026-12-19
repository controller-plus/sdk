// A computer's controller.plus link (https://controller.plus/j#v=1&local=<host>:<port>&…) on the
// browser controller, in headless Chrome: from ENTER CODE and from the in-page scanner it joins
// exactly as the computer's local link, and one whose local is missing, repeated or not valid
// (IPv6 included) is refused. local is read only on https://controller.plus/j links, so in this
// page's own address (another site) it is never read: that link is joined as it is. The page here is
// the computer's own (plain http on its network), so the local link is joined directly; the secure
// page's relay path and the join screen's hand-over (controller.plus/j?browser) are checked end to
// end by the server's qr-link tests. Pictures go to QR_LINK_CAPTURES when it is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import QRCode from 'qrcode';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { withControllerTest, waitFor } from '../testing/index.mjs';
import { JOIN_CODE_TEXT, localLink } from '../web/join-code.mjs';

const port = Number(process.env.QR_LINK_TEST_PORT || 49720);
const captures = process.env.QR_LINK_CAPTURES || '';
const settle = (p) => p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
async function tap(p, selector) {
  const r = await p.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 733, x: r.x + r.width / 2, y: r.y + r.height / 2 }] });
  await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(p);
}
const text = (p, selector) => p.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const statusCode = (p) => p.evaluate("document.getElementById('status-code').textContent");
async function shot(p, name) { if (captures) { await settle(p); await p.screenshot(path.join(captures, 'kit-' + name + '.png')); } }

async function fixture(t) {
  const server = http.createServer(async (req, res) => {
    if (req.url === '/api/events' && req.method === 'POST') { for await (const chunk of req) void chunk; return res.writeHead(204).end(); }
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}`, game: { id: 'studio', name: 'STUDIO' } });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  const fields = new URLSearchParams(new URL(host.credentials().joinURL).hash.slice(1));
  // What the computer's QR code says: its address here, its room and token, its name.
  const qr = (local = `127.0.0.1:${port}`) => 'https://controller.plus/j#' + new URLSearchParams({ v: '1', local, room: fields.get('room'), token: fields.get('token'), name: 'Studio Mac' });
  return { host, qr, room: fields.get('room') };
}

// controller.plus's answers for typed codes, through DevTools.
async function stubLookups(driver, p, answers) {
  await p.send('Fetch.enable', { patterns: [{ urlPattern: 'https://controller.plus/api/join-codes/*', requestStage: 'Request' }] });
  driver.cdp.on('event', (frame) => {
    if (frame.sessionId !== p.sessionId || frame.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = frame.params, [status, body] = answers[request.url.split('/').pop()] || [404, { error: 'not_found' }];
    p.send('Fetch.fulfillRequest', { requestId, responseCode: status, body: Buffer.from(JSON.stringify(body)).toString('base64'),
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }] }).catch(() => {});
  });
}

// A real QR code in front of the page's camera: a canvas stream the page's own decoder reads.
async function showQR(p, link) {
  const code = QRCode.create(link, { errorCorrectionLevel: 'M' }), qr = { size: code.modules.size, data: Array.from(code.modules.data) };
  await p.evaluate(`(()=>{const qr=${JSON.stringify(qr)},c=document.createElement('canvas');c.width=c.height=(qr.size+8)*6;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.fillStyle='#000';for(let y=0;y<qr.size;y++)for(let i=0;i<qr.size;i++)if(qr.data[y*qr.size+i])x.fillRect((i+4)*6,(y+4)*6,6,6);
    Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{const stream=window.scannerStream=c.captureStream(10),timer=setInterval(()=>{if(stream.getTracks().every(t=>t.readyState==='ended'))return clearInterval(timer);x.fillRect(0,0,1,1)},50);return stream}}});return true})()`);
}

test('a computer\'s controller.plus link joins as its local link from ENTER CODE and the scanner; local is read on no other link', { timeout: 180000 }, async (t) => {
  const { host, qr, room } = await fixture(t);
  if (captures) await mkdir(captures, { recursive: true });
  const local = localLink(qr());
  assert.equal(local, `http://127.0.0.1:${port}/join#v=1&room=${room}&token=${new URLSearchParams(new URL(qr()).hash.slice(1)).get('token')}&name=Studio+Mac`);
  const clearCode = (p) => p.evaluate("(()=>{const i=document.getElementById('code-input');i.value='';i.dispatchEvent(new Event('input'));i.focus();return true})()");
  await withControllerTest({ tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    // 1. This page's own address is not https://controller.plus/j, so its local is never read, valid
    // or not: the link is joined as it is (here the room on this page's own computer).
    for (const value of ['evil.example/x:80', '[::1]:80', `10.9.9.9:${port}`]) {
      const before = host.players.size, own = `http://127.0.0.1:${port}/join` + new URL(qr(value)).hash;
      const p = await driver.openPhone(own, { width: 390, height: 844, orientation: 'portrait', name: 'Address' });
      const seat = await p.ready();
      assert.ok(seat.playerId, value);
      assert.equal((await p.snapshot()).room, room);
      assert.equal(host.players.size, before + 1, value + ': joined this page\'s own room');
      const saved = new URL(JSON.parse(await p.evaluate("sessionStorage.getItem('tap-last-join')")).url);
      assert.equal(saved.origin + saved.pathname, `http://127.0.0.1:${port}/join`, value + ': the link as it is');
      assert.equal(new URLSearchParams(saved.hash.slice(1)).get('local'), value, 'local left alone');
      assert.equal(await p.evaluate('location.hash'), '', 'the invitation left the address');
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
    // 2. ENTER CODE: controller.plus answers with the computer's controller.plus link.
    {
      const p = await driver.openPhone(`http://127.0.0.1:${port}/join`, { width: 390, height: 844, orientation: 'portrait', name: 'Typed' });
      const missing = 'https://controller.plus/j' + new URL(qr()).hash.replace(/local=[^&]*&/, '');
      await stubLookups(driver, p, { K7MQ2X: [200, { link: qr() }], BADK23: [200, { link: qr('evil.example/x:80') }], HXQA26: [200, { link: qr(`[::1]:${port}`) }], NQAA23: [200, { link: missing }], TWCE23: [200, { link: qr() + '&local=' + encodeURIComponent(`127.0.0.1:${port}`) }] });
      await waitFor(() => p.evaluate('!!window.controllerPlusTest'));
      await p.setSetting('button-sound', 'off');
      await tap(p, '#enter-code-key');
      // Not valid, IPv6, missing or twice: no link a scan would accept.
      const seats = host.players.size;
      for (const code of ['BADK23', 'HXQA26', 'NQAA23', 'TWCE23']) {
        await clearCode(p);
        await p.send('Input.insertText', { text: code });
        await tap(p, '#code-join');
        await waitFor(async () => (await text(p, '#code-message')) === JOIN_CODE_TEXT.error, { message: code + ': a link no scan accepts' });
        if (code === 'BADK23') await shot(p, 'code-not-valid-link');
      }
      assert.equal(host.players.size, seats, 'none of them joined');
      await clearCode(p);
      await p.send('Input.insertText', { text: 'K7MQ2X' });
      await tap(p, '#code-join');
      const seat = await p.ready();
      assert.ok(seat.playerId);
      assert.equal((await p.snapshot()).room, room);
      assert.equal(JSON.parse(await p.evaluate("sessionStorage.getItem('tap-last-join')")).url, local);
      assert.match(await text(p, '#connection-details'), /Typed code/);
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
    // 3. The in-page scanner reads the computer's QR code: its name on the LCD, then the join.
    {
      const p = await driver.openPhone(`http://127.0.0.1:${port}/join`, { width: 390, height: 844, orientation: 'portrait', name: 'Scanned' });
      await waitFor(() => p.evaluate('!!window.controllerPlusTest'));
      await p.setSetting('button-sound', 'off');
      // First one that is not valid: no Controller+ code, nothing joined.
      await showQR(p, qr('0x7f.1:80'));
      await tap(p, '#open-camera');
      await waitFor(async () => (await statusCode(p)) === 'S2', { message: 'the scanner refused the code' });
      await shot(p, 'scan-not-valid-link');
      await tap(p, '#open-camera');
      await showQR(p, qr());
      await tap(p, '#open-camera');
      await waitFor(async () => (await text(p, '#entry-title')) === 'Studio Mac', { message: 'the computer\'s name on the LCD' });
      assert.notEqual(await statusCode(p), 'S2', 'the earlier refusal does not stand under the computer\'s name');
      await shot(p, 'scan-computer-qr');
      const seat = await p.ready();
      assert.ok(seat.playerId);
      assert.equal((await p.snapshot()).room, room);
      assert.equal(JSON.parse(await p.evaluate("sessionStorage.getItem('tap-last-join')")).url, local);
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
  });
});
