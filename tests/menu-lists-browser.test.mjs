// The menu's first page has what people open it for. Everything else sits in four short lists, one press
// away: Controls, Look, Sound and vibration, Help and more (design of 29 December 2026).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { SDK_VERSION } from '../src/protocol.mjs';
import { surface, column, lcd, keys } from '../src/surface.mjs';
import { findChrome, waitFor, withControllerTest } from '../testing/index.mjs';

const chrome = await findChrome(), skip = !chrome && 'Install Chrome or set CHROME_PATH.';
const LISTS = ['Controls', 'Look', 'Sound and vibration', 'Help and more'];
async function room(t) {
  const server = http.createServer(async (req, res) => { if (req.url === '/api/events') return res.writeHead(204).end(); if (!(await serveControllerAssets(req, res))) res.writeHead(404).end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, game: { id: 'rally', name: 'Rally', controls: {} } });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return { host, origin: `http://127.0.0.1:${server.address().port}` };
}
const options = { chromePath: chrome, tmpRoot: process.env.CONTROLLER_PLUS_TEST_TMP };
const settle = p => p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
const open = async p => { await p.evaluate("(()=>{document.getElementById('settings-button').click();return true})()"); await waitFor(() => p.evaluate("document.getElementById('options').open"), { message: 'the menu opens' }); await settle(p); };
const isOpen = p => p.evaluate("document.getElementById('options').open");
// What a screen reader is offered, on the glass in landscape and on the upright Remote: the title, the rows and the one the cursor is on.
const menu = p => p.evaluate(`(()=>{const rows=[...document.querySelectorAll('.menu-spoken button,.remote-menu-row')],name=b=>(b.getAttribute('aria-label')||b.textContent).replace(/^\\d+\\. /,'').replace(/,[^,]*$/,'');
  return {title:document.querySelector('.menu-spoken h2,.remote-menu-lcd h2').textContent,rows:rows.map(name),at:name(rows.find(b=>b.getAttribute('aria-pressed')==='true'))};})()`);
const key = async (p, name) => { await p.send('Input.dispatchKeyEvent', { type: 'keyDown', key: name }); await p.send('Input.dispatchKeyEvent', { type: 'keyUp', key: name }); await settle(p); };
const go = async (p, title) => { for (let i = 0; i < 20 && (await menu(p)).at !== title; i++) await key(p, 'ArrowDown'); assert.equal((await menu(p)).at, title); await key(p, 'Enter'); };

test('the first page is short, every other row stands in one of four lists, and no list is longer than thirteen rows', { skip, timeout: 120000 }, async t => {
  const { host, origin } = await room(t);
  await withControllerTest(options, async driver => {
    const lists = async p => { const by = {}; for (const row of await p.evaluate('controllerPlusTest.menuRows()')) (by[row.list ?? 'first'] ??= []).push(row.title); return by; };
    const before = await driver.openPhone(`${origin}/sdk/web/controller.html`, { width: 844, height: 390, orientation: 'landscape', name: 'Ada' });
    await waitFor(() => before.evaluate("typeof controllerPlusTest==='object'"));
    await open(before);
    assert.deepEqual((await lists(before)).first, ['Scan QR code', 'Enter code', 'Mode', ...LISTS]);
    assert.deepEqual(await menu(before), { title: `Menu v${SDK_VERSION}`, rows: ['Scan QR code', 'Enter code', 'Mode', ...LISTS], at: 'Scan QR code' });
    await before.close();

    const phone = await driver.openPhone(host.credentials().joinURL, { width: 844, height: 390, orientation: 'landscape', name: 'Ada' }), { playerId } = await phone.ready();
    const own = { gamepad: ['Layout', 'Left side', 'Left second part', 'Right side', 'Right second part', 'Shoulders', 'Triggers', 'Button letters', 'Left stick', 'Center tick', 'Trigger drag', 'Wheel turn', 'Tilt steering'],
      wheel: ['Button letters', 'Gas pedal', 'Wheel turn', 'Dead zone', 'Smoothing', 'Tilt steering'], flight: ['Button letters', 'Pitch', 'Sensitivity', 'Throttle R2', 'Smoothing', 'Tilt steering'],
      remote: ['Hand', 'Remote buttons', 'Stick', 'Motion'] };
    for (const [mode, controls] of Object.entries(own)) {
      host.setView(playerId, { kind: 'gamepad', id: 'menu', title: 'Rally' });
      await phone.setSetting('mode', mode); if (mode === 'gamepad') await phone.setSetting('layout', 'full');
      if (mode !== 'remote') await phone.setSetting('tilt', true);
      const by = await lists(phone), all = Object.values(by).flat();
      assert.deepEqual(by.first, ['Disconnect from Rally', 'Scan QR code', 'Mode', ...LISTS], mode);
      assert.deepEqual(by.Controls, controls, mode);
      for (const list of LISTS) assert.ok(by[list].length > 0 && by[list].length <= 13, `${mode} ${list}: ${by[list].length} rows`);
      assert.equal(new Set(all).size, all.length, mode + ': every row stands in one place');
      assert.deepEqual(by.Look.slice(0, 7), ['Finish', 'Body', 'Buttons', 'Screen', 'Effect', 'Surprise me', 'Save this look'], mode);
      assert.ok(by['Sound and vibration'].includes('Button sound') && by['Sound and vibration'].includes('Game rumble') && by['Sound and vibration'].includes('Game sounds'), mode);
      assert.ok(!by.Controls.some(title => /haptic|vibration/i.test(title)) && by['Sound and vibration'].filter(title => /haptic|vibration/i.test(title)).length <= 1, mode + ': the vibration of a press stands with the sounds');
      assert.deepEqual(by['Help and more'], ['Your name', 'Connection details', 'Report a problem', 'Contact & desktop app', 'Get Pro', 'Settings guide', 'Version'], mode);
    }
    // With a computer, its mouse and keyboard are a press away.
    host.setView(playerId, { kind: 'gamepad', id: 'menu', title: 'Rally', desktop: true }); await phone.viewsSettled();
    const computer = await lists(phone);
    assert.deepEqual(computer.first, ['Disconnect from Rally', 'Scan QR code', 'Mouse & keyboard', 'Mode', ...LISTS]);
    assert.ok(!computer['Help and more'].includes('Mouse & keyboard'));
    // A screen a game draws has the same menu.
    await phone.setSetting('mode', 'gamepad');
    host.setView(playerId, surface({ id: 'quiz', root: column([lcd({ title: 'Quiz' }), keys([{ id: 'a', label: 'One', event: 'choice' }])]) }));
    await phone.viewsSettled(); await phone.tap('options'); await waitFor(() => isOpen(phone)); await settle(phone);
    assert.equal((await menu(phone)).at, 'Mode', 'a press of OK out of habit never leaves the game');
    assert.deepEqual(phone.errors(), []);
  });
});

test('BACK and MENU lead from a list to the first page, on the list’s own row, and from there to the controller', { skip, timeout: 120000 }, async t => {
  const { host } = await room(t);
  await withControllerTest(options, async driver => {
    for (const [mode, width, height] of [['gamepad', 844, 390], ['remote', 390, 844]]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation: width > height ? 'landscape' : 'portrait', name: 'Ada', mode }); await phone.ready();
      await phone.setSetting('mode', mode); await open(phone);
      const first = await menu(phone);
      assert.ok(first.title.startsWith(mode === 'remote' ? 'MENU 3/7' : 'Menu') && first.title.endsWith('v' + SDK_VERSION), first.title);
      assert.equal(first.at, 'Mode');
      // Down one row is Controls, whose list opens on its own first row and offers nothing else.
      await key(phone, 'ArrowDown'); assert.equal((await menu(phone)).at, 'Controls');
      await key(phone, 'Enter');
      const list = await menu(phone);
      assert.ok(/^controls/i.test(list.title) && !list.title.includes(SDK_VERSION), list.title);
      assert.equal(list.at, list.rows[0]); assert.ok(!list.rows.some(row => first.rows.includes(row)), list.rows.join());
      await key(phone, 'ArrowDown'); await key(phone, 'Escape');
      assert.deepEqual(await menu(phone), { ...first, title: first.title.replace('3/7', '4/7'), at: 'Controls' }, 'one step back');
      // The key where MENU is, the phone's own Back gesture, and the red key do the same.
      for (const [title, back] of [['Look', () => phone.evaluate(mode === 'remote' ? "(()=>{[...document.querySelectorAll('.remote-menu-deck button')].find(b=>b.dataset.icon==='back').click();return true})()" : "(()=>{document.querySelector('#console-pad .pad-control[data-control=\"options\"]').click();return true})()")],
        ['Sound and vibration', () => phone.evaluate("document.getElementById('options').dispatchEvent(new Event('cancel',{cancelable:true}))")],
        ['Help and more', () => key(phone, 'Escape')]]) {
        await go(phone, title); assert.ok((await menu(phone)).title.toLowerCase().startsWith(title.toLowerCase()), title);
        await back(); await settle(phone);
        assert.equal(await isOpen(phone), true, title); assert.equal((await menu(phone)).at, title);
      }
      await key(phone, 'Escape'); assert.equal(await isOpen(phone), false, 'the first page leads to the controller');
      // The next MENU starts on the first page again.
      await open(phone); await go(phone, 'Look');
      await phone.evaluate("(()=>{document.getElementById('close-options').click();return true})()"); await open(phone);
      assert.equal((await menu(phone)).at, 'Mode');
      // Another shape keeps the cursor where the player changed it.
      const last = (await phone.snapshot()).mode; await key(phone, 'ArrowRight'); await settle(phone);
      assert.notEqual((await phone.snapshot()).mode, last); assert.equal((await menu(phone)).at, 'Mode');
      assert.deepEqual(phone.errors(), []); await phone.close();
    }
  });
});

test('the glass shows the version on the first page only, and a long help text in full', { skip, timeout: 120000 }, async t => {
  const { host } = await room(t);
  const record = `(() => { window.words = []; const draw = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (text, ...rest) { window.words.push(String(text)); return draw.call(this, text, ...rest); }; return true; })()`;
  await withControllerTest(options, async driver => {
    for (const [width, height] of [[568, 320], [844, 390]]) {
      const phone = await driver.openPhone(host.credentials().joinURL, { width, height, orientation: 'landscape', name: 'Ada', mode: 'wheel' }); await phone.ready();
      await phone.setSetting('mode', 'wheel'); await phone.evaluate(record);
      const drawn = async act => { await phone.evaluate('window.words.length=0'); await act(); await settle(phone); return phone.evaluate('window.words'); };
      const first = await drawn(() => open(phone));
      assert.ok(first.includes('MENU 3/7') && first.includes('v' + SDK_VERSION), first.join('|'));
      await key(phone, 'ArrowDown');
      const list = await drawn(() => key(phone, 'Enter'));
      assert.ok(list.includes('CONTROLS 1/6') && !list.includes('v' + SDK_VERSION), list.join('|'));
      const gas = (await drawn(() => key(phone, 'ArrowDown'))).join(' ');
      assert.ok(gas.includes('‹ STAYS ›'));
      const help = 'STAYS: IT HOLDS WHERE YOU LEAVE IT, SO YOUR RIGHT THUMB IS FREE. RETURNS: IT GOES BACK TO ZERO WHEN YOU LET GO, AND THE BUTTONS MOVE TO YOUR LEFT THUMB.';
      assert.ok(gas.includes(help), `${width}: ${gas}`);
      await phone.close();
    }
  });
});
