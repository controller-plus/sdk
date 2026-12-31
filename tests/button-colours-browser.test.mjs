// A letter has one colour on every controller: A is red and B yellow on the Remote too, as on the gamepad.
// On the small pages the key that goes on is green and the others are dark (design of 29 December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { padTheme } from '../web/finish-catalogue.mjs';
import { contrast } from '../web/look-mix.mjs';
import { findChrome, waitFor, withControllerTest } from '../testing/index.mjs';

const chrome = await findChrome(), skip = !chrome && 'Install Chrome or set CHROME_PATH.';
async function room(t) {
  const server = http.createServer(async (req, res) => { if (req.url === '/api/events') return res.writeHead(204).end(); if (!(await serveControllerAssets(req, res))) res.writeHead(404).end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const origin = `http://127.0.0.1:${server.address().port}`, host = new ControllerHost({ server, origin });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return { host, origin };
}
const options = { chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP };
// The colours of a key's cap from top to bottom (one for a plain cap), its letter's colour and its opacity.
const cap = (p, selector) => p.evaluate(`(()=>{const s=getComputedStyle(document.querySelector(${JSON.stringify(selector)})),hex=c=>'#'+c.match(/[\\d.]+/g).slice(0,3).map(v=>Math.round(v).toString(16).padStart(2,'0')).join('');
  return {caps:(s.backgroundImage.match(/rgba?\\([^)]*\\)/g)||[s.backgroundColor]).map(hex),ink:hex(s.color),opacity:Number(s.opacity)};})()`);
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const green = hex => { const [r, g, b] = rgb(hex); return g > r * 1.3 && g > b * 1.1; };
const dark = hex => { const all = rgb(hex); return Math.max(...all) - Math.min(...all) < 24 && Math.max(...all) < 130; };
const settle = p => p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');

test('A and B have the gamepad’s colours on the Remote, in every kind of look', { skip, timeout: 90000 }, async t => {
  const { host } = await room(t);
  await withControllerTest(options, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { width: 390, height: 844, orientation: 'portrait', mode: 'remote', name: 'Ada' }), { playerId } = await phone.ready();
    host.setView(playerId, { kind: 'remote', title: 'Tennis', buttons: [{ id: 'face.south', label: 'A' }, { id: 'face.east', label: 'B' }], stick: false });
    await phone.viewsSettled();
    const keys = async () => { await settle(phone); return [await cap(phone, '.remote-key:not(.remote-b)'), await cap(phone, '.remote-key.remote-b')]; };
    for (const look of ['classic', 'arcade', 'camo', 'neon']) {
      await phone.setSetting('finish', look);
      const theme = padTheme(look), caps = await keys();
      // The gamepad's four colours are X, A, B, Y.
      for (const [i, letter] of [[1, 'A'], [2, 'B']]) {
        const { caps: shown, ink } = caps[i - 1], colour = theme.buttons[i].slice(0, 7).toLowerCase();
        assert.equal(shown.length, 3, `${look} ${letter}: a lit cap`); assert.equal(shown[1], colour, `${look} ${letter}`);
        assert.ok(rgb(shown[0]).reduce((a, b) => a + b) > rgb(shown[2]).reduce((a, b) => a + b), `${look} ${letter}: lit from above`);
        assert.equal(ink, theme.labels[i].slice(0, 7).toLowerCase(), `${look} ${letter}: its letter`);
      }
    }
    const [r, g] = rgb(padTheme('classic').buttons[1]), [y1, y2, y3] = rgb(padTheme('classic').buttons[2]);
    assert.ok(r > g * 2.5, 'A is red'); assert.ok(y1 > 200 && y2 > 150 && y3 < 80, 'B is yellow');
    // The letters of a mixed look are chosen for its plain colours, so its caps are plain.
    await phone.setSetting('finish', 'graphite'); await phone.setSetting('look-buttons', 'classic');
    for (const { caps, ink } of await keys()) { assert.equal(caps.length, 1); assert.ok(contrast(ink, caps[0]) >= 4.5, `${ink} on ${caps[0]}`); }
    assert.deepEqual(phone.errors(), []);
  });
});

test('on the small pages the key that goes on is green and every other key is dark', { skip, timeout: 90000 }, async t => {
  const { origin } = await room(t);
  await withControllerTest(options, async driver => {
    const phone = await driver.openPhone(`${origin}/sdk/web/controller.html`, { width: 844, height: 390, orientation: 'landscape', name: 'Ada' });
    await waitFor(() => phone.evaluate("typeof controllerPlusTest==='object'"), { message: 'the page is ready' });
    const click = async id => { await phone.evaluate(`(()=>{document.getElementById(${JSON.stringify(id)}).click();return true})()`); await settle(phone); };
    const visible = () => phone.evaluate("[...document.querySelectorAll('.console-key')].filter(e=>e.checkVisibility()&&!e.classList.contains('scan-key')).map(e=>'#'+e.id)");
    // Enter code: JOIN is pale until six characters are in.
    if (!await phone.evaluate("!document.getElementById('entry').hidden")) await click('scan-button');
    // PRACTICE is the one orange key: it is for a player without a computer, and must not look like the way on.
    assert.deepEqual((await cap(phone, '#entry-practice')).caps, ['#ffb869', '#e9893a', '#be642c']);
    await click('enter-code-key');
    let join = await cap(phone, '#code-join');
    assert.ok(join.caps.every(green), join.caps.join()); assert.equal(join.opacity, .45);
    await phone.evaluate("(()=>{const i=document.getElementById('code-input');i.value='ABC234';i.dispatchEvent(new Event('input',{bubbles:true}));return true})()"); await settle(phone);
    join = await cap(phone, '#code-join');
    assert.ok(join.caps.every(green)); assert.equal(join.opacity, 1); assert.equal(join.ink, '#ffffff');
    const others = async (...going) => { const ids = await visible(); assert.ok(ids.length > going.length); for (const id of ids) if (!going.includes(id) && id !== '#entry-practice') { const key = await cap(phone, id); assert.ok(key.caps.every(dark), `${id}: ${key.caps}`); } return ids; };
    assert.ok((await others('#code-join')).includes('#code-back'));
    await click('code-back');
    // Help: nothing to go on to, so no key is coloured.
    await click('entry-help');
    assert.ok((await others()).includes('#close-details'));
    assert.deepEqual(phone.errors(), []);
  });
});
