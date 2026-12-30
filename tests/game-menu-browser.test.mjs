// The list a game opens on a phone, in the real page: nothing held carries over, a keyboard and a paired gamepad
// work it too, a tap chooses only the row it began on, and the flight lever keeps its place.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {surfaceLayout} from '../web/surface-layout.mjs';
import {usableCockpit} from '../src/cockpit.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';

const COCKPIT = {left: {button: 'face.south', label: 'BOOST', look: 'boost'}, right: [{button: 'face.east', label: 'FIRE', look: 'fire'}, {button: 'face.west', label: 'STEADY'}]};
const VIEW = {kind: 'gamepad', title: 'Menu test', modes: ['gamepad', 'wheel', 'flight']};
const list = (...labels) => ({title: 'Paused', at: 0, rows: labels.map(label => ({label, help: `Help for ${label}`}))});
const FLIGHT = {...VIEW, modes: ['flight']};
const NOTHING = {axes: [0, 0, 0, 0], held: []};
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

/** One phone in a page of its own: `last()` is what the game has from it now. */
async function withPhone(t, options, run) {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = http.createServer(async (req, res) => {if (!await serveControllerAssets(req, res)) res.writeHead(204).end();});
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(49644, '127.0.0.1', resolve);});
  const host = new ControllerHost({server, origin: 'http://127.0.0.1:49644'}), taps = []; let input = null;
  host.on('input', frame => {input = frame.input;});
  host.on('event', frame => {if (frame.event === 'menu') taps.push(frame.payload.row);});
  const last = () => ({axes: input.axes.map(v => Math.round(v * 100) / 100 || 0), held: input.buttons.flatMap((v, i) => v > .02 ? [i] : [])});
  const gets = (want, message) => waitFor(() => input && JSON.stringify(last()) === JSON.stringify(want), {timeoutMs: 3000, message}).catch(error => {throw new Error(`${error.message}: the game has ${JSON.stringify(input && last())}`);});
  const show = view => host.setDefaultView(view);
  try {
    show(options.view || VIEW);
    await withControllerTest({}, async driver => {
      const phone = await driver.openPhone(host.credentials().joinURL, {width: 844, height: 390, orientation: 'landscape', mode: options.mode || 'gamepad'});
      await phone.ready();
      const codes = {Space: [' ', 32], ShiftLeft: ['Shift', 16], ArrowDown: ['ArrowDown', 40], KeyX: ['x', 88]};
      const key = (code, down, autoRepeat = false) => phone.send('Input.dispatchKeyEvent', {type: down ? 'rawKeyDown' : 'keyUp', code, key: codes[code][0], windowsVirtualKeyCode: codes[code][1], autoRepeat});
      const paired = (held = [], axes = [0, 0, 0, 0]) => phone.evaluate(`(() => {Object.defineProperty(navigator, 'getGamepads', {configurable: true, value: () => [{connected: true, axes: ${JSON.stringify(axes)}, buttons: Array.from({length: 17}, (_, i) => ({value: ${JSON.stringify(held)}.includes(i) ? 1 : 0}))}]}); return true;})()`);
      await run({phone, show, gets, last, taps, key, paired});
      assert.deepEqual(phone.errors(), []);
    });
  } finally {
    await host.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
}

test('a keyboard works the list, and a key held across START or RESUME is no press', {timeout: 45000}, t => withPhone(t, {}, async ({show, gets, last, key}) => {
  await key('Space', true); await gets({...NOTHING, held: [0]}, 'Space plays');
  show({...VIEW, menu: list('RESUME', 'QUIT')}); await gets(NOTHING, 'the list opens with nothing held');
  for (let i = 0; i < 3; i++) {await key('Space', true, true); await pause(40);}
  assert.deepEqual(last(), NOTHING, 'the held key repeats and chooses nothing');
  await key('Space', false);
  for (const [code, button] of [['ArrowDown', 13], ['Space', 0], ['ShiftLeft', 1]]) {await key(code, true); await gets({...NOTHING, held: [button]}, `${code} in the list`); await key(code, false); await gets(NOTHING, `${code} let go`);}
  await key('KeyX', true); await pause(120); assert.deepEqual(last(), NOTHING, 'the list has no other keys'); await key('KeyX', false);
  await key('Space', true); await gets({...NOTHING, held: [0]}, 'RESUME chosen');
  show(VIEW); await gets(NOTHING, 'the game goes on with nothing held');
  for (let i = 0; i < 3; i++) {await key('Space', true, true); await pause(40);}
  assert.deepEqual(last(), NOTHING, 'and hears that key only after it was let go');
  await key('Space', false); await key('Space', true); await gets({...NOTHING, held: [0]}, 'pressed afresh'); await key('Space', false);
}));

test('a paired gamepad works the list with its arrows, stick, bottom and right button, and sends nothing else', {timeout: 45000}, t => withPhone(t, {}, async ({show, gets, last, paired}) => {
  await paired([9], [.8, 0, 0, 0]); await waitFor(() => last().held.includes(9));
  show({...VIEW, menu: list('RESUME', 'QUIT')}); await gets(NOTHING, 'START and the stick stay outside');
  await pause(150); assert.deepEqual(last(), NOTHING, 'also while they are still held');
  await paired([]); await pause(80);
  for (const [stick, want] of [[.5, []], [.7, [13]], [.45, [13]], [.3, []]]) {await paired([], [0, stick, 0, 0]); await gets({...NOTHING, held: want}, `the stick at ${stick}`);}
  await paired([], [.9, .7, 0, 0]); await gets({...NOTHING, held: [15]}, 'the stronger way counts');
  await paired([2, 3, 5, 7, 10], [0, 0, .9, 0]); await pause(120); assert.deepEqual(last(), NOTHING, 'no other button, trigger or stick');
  for (const button of [12, 1, 0]) {await paired([button]); await gets({...NOTHING, held: [button]}, `button ${button}`);}
  await paired([0, 7]); show(VIEW); await gets({...NOTHING, held: [7]}, 'back in the game the trigger counts, the button that chose does not');
  await paired([7]); await pause(80); await paired([0, 7]); await gets({...NOTHING, held: [0, 7]}, 'until it is pressed afresh');
}));

test('the flight lever keeps its place: nothing while the list is open, its level again afterwards', {timeout: 45000}, t => withPhone(t, {view: FLIGHT}, async ({phone, show, gets, last}) => {
  await phone.setSetting('flight-trigger', 'on');
  await phone.slide('throttle', .95); await phone.release();
  await waitFor(() => last().axes[3] < -.9); const level = last();
  for (let round = 0; round < 2; round++) {
    show({...FLIGHT, menu: list('RESUME', 'QUIT')}); await gets(NOTHING, 'no throttle while the list is open');
    await phone.press('face.south'); await gets({...NOTHING, held: [0]}, 'the check key');
    show(FLIGHT); await phone.release(); await gets(level, 'the lever is where it was');
  }
}));

test('a tap chooses the row it began on, never the one that took its place, and a screen reader hears the help', {timeout: 45000}, t => withPhone(t, {}, async ({phone, show, taps}) => {
  const page = expression => waitFor(() => phone.evaluate(expression)), rows = "document.querySelectorAll('#game-menu .menu-spoken button')";
  const rowPoint = row => phone.evaluate(`(async () => {const [{padLayout, screenFit}, {consoleRows}] = await Promise.all([import('/sdk/web/gamepad-layout.mjs'), import('/sdk/web/console-menu.mjs')]);
    const l = padLayout({console: 'game', screen: screenFit(innerWidth, innerHeight, {})}), {g, items} = consoleRows(l, [...${rows}].map(b => ({title: b.textContent, value: '', help: 'x'})), 0, true), r = items.find(i => i.row && i.index === ${row});
    return [(g.x + g.w / 2) * l.screen.scale, (r.y + r.h / 2) * l.screen.scale];})()`);
  const finger = async (id, point, down) => phone.touch(down ? 'touchStart' : 'touchEnd', [{id, point}]);
  show({...VIEW, menu: list('RESUME', 'QUIT')}); await page(`${rows}.length === 2`);
  assert.deepEqual(await phone.evaluate(`[...${rows}].map(b => document.getElementById(b.getAttribute('aria-describedby')).textContent)`), ['Help for RESUME', 'Help for QUIT']);
  const first = await rowPoint(0), second = await rowPoint(1);
  await finger(1, first, true); show({...VIEW, menu: list('QUIT', 'RESUME')}); await page(`${rows}[0].textContent.includes('QUIT')`);
  await finger(1, first, false); await pause(120); assert.deepEqual(taps, [], 'QUIT took the place of RESUME under the finger');
  await finger(2, second, true); await finger(2, second, false); await waitFor(() => taps.length === 1); assert.deepEqual(taps, [1], 'a fresh tap counts');
}));

test('two big keys side by side: a touch on the large one\'s rim is the large one', {timeout: 45000}, t => withPhone(t, {view: {...FLIGHT, cockpit: COCKPIT}}, async ({phone, gets}) => {
  const L = surfaceLayout(844, 390, {}, 'flight', {cockpit: usableCockpit(COCKPIT)}), fire = L.big.find(k => k.label === 'FIRE'), steady = L.big.find(k => k.label === 'STEADY');
  assert.ok(fire.r > steady.r); const apart = Math.hypot(steady.x - fire.x, steady.y - fire.y);
  for (const [key, other, button] of [[fire, steady, 1], [steady, fire, 2]]) {
    const point = [key.x + (other.x - key.x) / apart * (key.r - 1), key.y + (other.y - key.y) / apart * (key.r - 1)].map(v => v * L.scale);
    await phone.touch('touchStart', [{id: 5, point}]); await gets({...NOTHING, held: [button]}, `${key.label}'s own rim`); await phone.touch('touchEnd', [{id: 5, point}]); await gets(NOTHING, 'let go');
  }
}));
