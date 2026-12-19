// ENTER CODE on the browser controller's scan screen, in headless Chrome: the key takes the paste
// key's place, the LCD takes six cells, typing is normalized, each answer from controller.plus
// (stubbed here through DevTools) shows its LCD words, and a found code joins exactly as the QR it
// names. Pictures go to JOIN_CODE_CAPTURES when it is set.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { withControllerTest, waitFor } from '../testing/index.mjs';
import { JOIN_CODE_TEXT } from '../web/join-code.mjs';

const port = Number(process.env.JOIN_CODE_TEST_PORT || 49052);
const captures = process.env.JOIN_CODE_CAPTURES || '';
const settle = (p) => p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
async function tap(p, selector) {
  const r = await p.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  await p.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ id: 731, x: r.x + r.width / 2, y: r.y + r.height / 2 }] });
  await p.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await settle(p);
}
const visible = (p, selector) => p.evaluate(`(()=>{const e=document.querySelector(${JSON.stringify(selector)});if(!e||!e.getClientRects().length)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'})()`);
const text = (p, selector) => p.evaluate(`document.querySelector(${JSON.stringify(selector)}).textContent`);
const cells = (p) => p.evaluate("[...document.querySelectorAll('.code-cell')].map(c=>c.textContent).join('')");
async function clearCode(p) { await p.evaluate("(()=>{const i=document.getElementById('code-input');i.value='';i.dispatchEvent(new Event('input'));i.focus();return true})()"); }
async function type(p, value) { await p.send('Input.insertText', { text: value }); await settle(p); }
async function shot(p, name) { if (captures) { await settle(p); await p.screenshot(path.join(captures, name + '.png')); } }

async function fixture(t) {
  const events = [];
  const server = http.createServer(async (req, res) => {
    // The page's own usage batches: recorded to check what a typed code sends.
    if (req.url === '/api/events' && req.method === 'POST') {
      let body = '';
      for await (const chunk of req) body += chunk;
      events.push(body);
      return res.writeHead(204).end();
    }
    if (!(await serveControllerAssets(req, res))) res.writeHead(404).end();
  });
  await new Promise((r) => server.listen(port, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}`, game: { id: 'typed-code', name: 'TYPED CODE', controls: {} } });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise((r) => server.close(r)); });
  return { host, events };
}

// controller.plus's answers, by code, through DevTools: the page's real request goes out and is
// answered here. NNET23 fails like a phone without internet.
async function stubLookups(driver, p, answers) {
  const lookups = [];
  await p.send('Fetch.enable', { patterns: [{ urlPattern: 'https://controller.plus/api/join-codes/*', requestStage: 'Request' }] });
  driver.cdp.on('event', (frame) => {
    if (frame.sessionId !== p.sessionId || frame.method !== 'Fetch.requestPaused') return;
    const { requestId, request } = frame.params, code = request.url.split('/').pop();
    lookups.push({ url: request.url, method: request.method, headers: request.headers });
    if (code === 'NNET23') return void p.send('Fetch.failRequest', { requestId, errorReason: 'InternetDisconnected' }).catch(() => {});
    const [status, body] = answers[code] || [404, { error: 'not_found' }];
    p.send('Fetch.fulfillRequest', { requestId, responseCode: status, body: Buffer.from(JSON.stringify(body)).toString('base64'),
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Cache-Control', value: 'no-store' }, { name: 'Access-Control-Allow-Origin', value: '*' }] }).catch(() => {});
  });
  return lookups;
}

test('ENTER CODE: six cells on the LCD, each answer in plain words, and a found code joins like its QR', { timeout: 180000 }, async (t) => {
  const { host, events } = await fixture(t);
  if (captures) await mkdir(captures, { recursive: true });
  const link = host.credentials().joinURL;
  await withControllerTest({ tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const p = await driver.openPhone(`http://127.0.0.1:${port}/sdk/web/controller.html`, { width: 390, height: 844, orientation: 'portrait', name: 'QA' });
    const lookups = await stubLookups(driver, p, { K7MQ2X: [200, { link }], TMNY23: [429, { error: 'rate_limited' }], ERRR23: [503, { error: 'unavailable' }], JUNK23: [200, { link: 'https://example.com/' }] });
    await waitFor(() => p.evaluate('!!window.controllerPlusTest'));
    await p.setSetting('button-sound', 'off');

    // The paste key and the link field are gone; ENTER CODE stands beside SCAN QR.
    assert.equal(await p.evaluate("document.querySelector('.entry-actions').firstElementChild.id"), 'open-camera');
    assert.equal(await p.evaluate("document.querySelector('.entry-actions').lastElementChild.id"), 'enter-code-key');
    assert.equal(await text(p, '#enter-code-key'), 'ENTER CODE');
    assert.ok(await p.evaluate("(()=>{const r=document.getElementById('enter-code-key').getBoundingClientRect();return r.width>=44&&r.height>=44&&r.bottom<=innerHeight})()"));
    assert.doesNotMatch(await p.evaluate("document.getElementById('entry').innerText"), /paste/i);
    assert.equal(await p.evaluate("document.getElementById('join-link').type"), 'hidden');
    assert.equal(await visible(p, '#code-entry'), false);
    await shot(p, 'scan-screen-portrait');

    await tap(p, '#enter-code-key');
    assert.equal(await p.evaluate("document.getElementById('entry').classList.contains('entering-code')"), true);
    assert.equal(await text(p, '#code-title'), JOIN_CODE_TEXT.title);
    assert.equal(await p.evaluate("[...document.querySelectorAll('.code-cell')].filter(c=>c.getClientRects().length).length"), 6);
    assert.equal(await p.evaluate('document.activeElement.id'), 'code-input', "the phone's keyboard opens");
    assert.deepEqual(await p.evaluate("(()=>{const i=document.getElementById('code-input');return [i.getAttribute('autocapitalize'),i.getAttribute('autocorrect'),i.getAttribute('spellcheck'),i.getAttribute('autocomplete'),i.getAttribute('enterkeyhint')]})()"), ['characters', 'off', 'false', 'off', 'go']);
    for (const [selector, shown] of [['#code-join', true], ['#code-back', true], ['#open-camera', false], ['#entry-remote', false], ['#entry-viewport', false]])
      assert.equal(await visible(p, selector), shown, selector);
    assert.equal(await p.evaluate("document.getElementById('code-join').disabled"), true, 'JOIN waits for six characters');
    assert.equal(await p.evaluate("getComputedStyle(document.querySelector('.code-cell')).fontWeight"), '400', "the pixel font's regular weight: bold blurs 4 and W, 2 and Z");
    // An on-screen keyboard covers about the lower 336 points of an 844-point phone: the cells,
    // JOIN and BACK stay above it.
    const keyboardTop = 844 - 336;
    for (const selector of ['.code-cells', '#code-join', '#code-back', '#code-message'])
      assert.ok(await p.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().bottom`) <= keyboardTop, selector + ' above the keyboard');

    // Typing: capitals, six at most; dashes and spaces are ignored; S shows as 5 and Z as 2.
    await type(p, 'k7m-q2');
    assert.equal(await cells(p), 'K7MQ2');
    assert.equal(await p.evaluate("document.getElementById('code-join').disabled"), true);
    await shot(p, 'code-typing-portrait');
    await type(p, 'x');
    assert.equal(await cells(p), 'K7MQ2X');
    assert.equal(await p.evaluate("document.getElementById('code-join').disabled"), false);
    await type(p, 'yz');
    assert.equal(await cells(p), 'K7MQ2X', 'six at most');
    await clearCode(p);
    await type(p, 's7mq2z');
    assert.equal(await cells(p), '57MQ22', 'the characters a code really has');
    // 0, O, 1, I or L: no computer has such a code, so CODE NOT FOUND comes without asking.
    await clearCode(p);
    await type(p, 'k7mq2o');
    assert.equal(await cells(p), 'K7MQ2O');
    await tap(p, '#code-join');
    await waitFor(async () => (await text(p, '#code-message')) === JOIN_CODE_TEXT.miss, { message: 'not found at once' });
    assert.equal(lookups.length, 0, 'nobody was asked');

    // Each answer, in the contract's words.
    for (const [code, message, picture] of [['nape23', JOIN_CODE_TEXT.miss, 'code-not-found'], ['TMNY23', JOIN_CODE_TEXT.limited, 'code-too-many'], ['NNET23', JOIN_CODE_TEXT.offline, 'code-no-internet'], ['ERRR23', JOIN_CODE_TEXT.error, 'code-cannot-check'], ['JUNK23', JOIN_CODE_TEXT.error, null]]) {
      await clearCode(p);
      await type(p, code);
      await tap(p, '#code-join');
      await waitFor(async () => (await text(p, '#code-message')) === message, { message: 'shows ' + message });
      assert.equal(await p.evaluate("document.getElementById('code-message').classList.contains('error')"), true);
      if (picture) await shot(p, picture + '-portrait');
    }
    assert.deepEqual(lookups.map((l) => [l.method, l.url]), [
      ['GET', 'https://controller.plus/api/join-codes/NAPE23'],
      ['GET', 'https://controller.plus/api/join-codes/TMNY23'],
      ['GET', 'https://controller.plus/api/join-codes/NNET23'],
      ['GET', 'https://controller.plus/api/join-codes/ERRR23'],
      ['GET', 'https://controller.plus/api/join-codes/JUNK23'],
    ]);
    assert.ok(lookups.every((l) => !Object.keys(l.headers).some((h) => /^cookie$/i.test(h))), 'no cookies go with a lookup');
    // Typing again (a tap on the cells brings the keyboard back) clears the old answer.
    await tap(p, '.code-cells');
    assert.equal(await p.evaluate('document.activeElement.id'), 'code-input');
    assert.equal(await text(p, '#code-message'), JOIN_CODE_TEXT.error);
    await p.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Backspace', code: 'Backspace', windowsVirtualKeyCode: 8 });
    await settle(p);
    assert.equal(await cells(p), 'JUNK2', 'Backspace takes the last character back');
    assert.equal(await text(p, '#code-message'), '');

    // BACK returns to the scan screen.
    await tap(p, '#code-back');
    assert.equal(await p.evaluate("document.getElementById('entry').classList.contains('entering-code')"), false);
    for (const [selector, shown] of [['#code-entry', false], ['#code-join', false], ['#open-camera', true], ['#entry-remote', true], ['#entry-viewport', true]])
      assert.equal(await visible(p, selector), shown, selector + ' after BACK');

    // Found: the page joins with the computer's link, as its scanned QR would.
    assert.equal(host.players.size, 0);
    await tap(p, '#enter-code-key');
    await clearCode(p);
    await type(p, 'K7M Q2X');
    await shot(p, 'code-ready-portrait');
    await tap(p, '#code-join');
    const seat = await p.ready();
    assert.ok(seat.playerId);
    assert.equal(host.players.size, 1);
    assert.equal(await p.evaluate("document.getElementById('entry').classList.contains('entering-code')"), false);
    const saved = JSON.parse(await p.evaluate("sessionStorage.getItem('tap-last-join')"));
    assert.equal(saved.url, link, 'the exact link the code named');
    assert.equal(saved.method, 'code');
    assert.match(await text(p, '#connection-details'), /Typed code/);

    // Usage: join_code with ok, miss or limited only (no internet, or no usable answer, sends nothing), never the code.
    await p.evaluate("(()=>{dispatchEvent(new Event('pagehide'));return true})()");
    await waitFor(() => events.some((b) => b.includes('join_code')), { message: 'usage batch sent' });
    const sent = events.flatMap((b) => JSON.parse(b).events);
    assert.deepEqual(sent.filter((e) => e.n === 'join_code').map((e) => e.p), [{ result: 'miss' }, { result: 'miss' }, { result: 'limited' }, { result: 'ok' }]);
    assert.deepEqual(sent.filter((e) => e.n === 'join').map((e) => e.p.method), ['code']);
    for (const code of ['K7MQ2X', 'K7MQ2O', 'NAPE23', 'TMNY23', 'NNET23', 'ERRR23', 'JUNK23']) assert.ok(!events.join('\n').includes(code), code + ' is never sent');
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('BACK cancels a code lookup in flight: its late answer joins nothing', { timeout: 120000 }, async (t) => {
  const { host } = await fixture(t);
  const link = host.credentials().joinURL;
  await withControllerTest({ tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    const p = await driver.openPhone(`http://127.0.0.1:${port}/sdk/web/controller.html`, { width: 390, height: 844, orientation: 'portrait', name: 'QA' });
    // A slow network: each lookup's answer waits until the test sends it.
    const held = [];
    await p.send('Fetch.enable', { patterns: [{ urlPattern: 'https://controller.plus/api/join-codes/*', requestStage: 'Request' }] });
    driver.cdp.on('event', (frame) => { if (frame.sessionId === p.sessionId && frame.method === 'Fetch.requestPaused') held.push(frame.params.requestId); });
    const answer = (requestId) => p.send('Fetch.fulfillRequest', { requestId, responseCode: 200, body: Buffer.from(JSON.stringify({ link })).toString('base64'),
      responseHeaders: [{ name: 'Content-Type', value: 'application/json' }, { name: 'Access-Control-Allow-Origin', value: '*' }] });
    await waitFor(() => p.evaluate('!!window.controllerPlusTest'));
    await p.setSetting('button-sound', 'off');
    await tap(p, '#enter-code-key');
    await type(p, 'K7MQ2X');
    await tap(p, '#code-join');
    await waitFor(() => held.length === 1, { message: 'the lookup is asked' });
    // BACK while it is asked, then a new entry with only four characters: JOIN stays off.
    await tap(p, '#code-back');
    await tap(p, '#enter-code-key');
    await clearCode(p);
    await type(p, 'ABCD');
    assert.equal(await p.evaluate("document.getElementById('code-join').disabled"), true);
    // The old answer arrives: nothing joins, and the new entry stays as typed.
    await answer(held[0]);
    await new Promise((resolve) => setTimeout(resolve, 1500));
    assert.equal(host.players.size, 0, 'the cancelled code joined nothing');
    assert.equal(await p.evaluate("document.getElementById('entry').classList.contains('entering-code')"), true);
    assert.equal(await cells(p), 'ABCD');
    // A complete new attempt still works.
    await clearCode(p);
    await type(p, 'K7MQ2X');
    await tap(p, '#code-join');
    await waitFor(() => held.length === 2, { message: 'the new lookup is asked' });
    await answer(held[1]);
    const seat = await p.ready();
    assert.ok(seat.playerId);
    assert.equal(host.players.size, 1);
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('the code entry fits a small phone and landscape, with its keys beside the LCD', { timeout: 120000 }, async (t) => {
  const { host } = await fixture(t);
  if (captures) await mkdir(captures, { recursive: true });
  await withControllerTest({ tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP }, async (driver) => {
    for (const [name, width, height, orientation, keyboard] of [['small', 320, 568, 'portrait', 260], ['landscape', 844, 390, 'landscape', 200], ['small-landscape', 667, 375, 'landscape', 200], ['tablet', 1024, 1366, 'portrait', 400]]) {
      const p = await driver.openPhone(`http://127.0.0.1:${port}/sdk/web/controller.html`, { width, height, orientation, name: 'QA' });
      await stubLookups(driver, p, {});
      await waitFor(() => p.evaluate('!!window.controllerPlusTest'));
      await p.setSetting('button-sound', 'off');
      await tap(p, '#enter-code-key');
      await type(p, 'K7MQ2');
      const fit = await p.evaluate(`(()=>{const lcd=document.querySelector('.entry-glass').getBoundingClientRect(),c=[...document.querySelectorAll('.code-cell')].map(e=>e.getBoundingClientRect());
        return {inside:c.every(r=>r.left>=lcd.left&&r.right<=lcd.right&&r.top>=lcd.top&&r.bottom<=lcd.bottom),wide:Math.min(...c.map(r=>r.width)),glyph:parseFloat(getComputedStyle(document.querySelector('.code-cell')).fontSize),
          over:[...document.querySelectorAll('.code-cell')].some(e=>e.scrollWidth>e.clientWidth+1),cellsBottom:Math.max(...c.map(r=>r.bottom)),join:document.getElementById('code-join').getBoundingClientRect().toJSON()}})()`);
      assert.ok(fit.inside, name + ': the cells sit on the LCD');
      assert.ok(fit.wide >= 22, name + ': cells wide enough to read, ' + fit.wide);
      assert.ok(!fit.over, name + ': every character fits its cell');
      assert.ok(fit.join.width >= 44 && fit.join.height >= 44, name + ': JOIN is a full key');
      assert.ok(fit.join.top < height - keyboard, name + ': JOIN starts above the keyboard');
      await shot(p, 'code-typing-' + name);
      await tap(p, '#code-back');
      assert.deepEqual(p.errors(), []);
      await p.close();
    }
    void host;
  });
});
