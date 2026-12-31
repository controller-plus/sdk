// A game's own wheel: the big buttons beside the pedals (`cockpit`), their charge rings, and the game's menu
// on the phone (`menu`). What a view may say, where the buttons stand on every screen, and how a menu behaves.
import test from 'node:test';
import assert from 'node:assert/strict';
import {usableCockpit, usableMenu, validCharge, COCKPIT_BUTTONS} from '../src/cockpit.mjs';
import {privateView, mergeInstruments} from '../src/instruments.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {surfaceLayout, dashTargets, endTargets, traceDash, tracePod} from '../web/surface-layout.mjs';
import {advanceKey, burns, dashLines, paintBigKey} from '../web/cockpit-paint.mjs';
import {menuHands} from '../web/console-menu.mjs';
import {mountedKeys, updateKeys} from '../web/wheel-flight-paint.mjs';
import {GAMES} from '../examples/games/index.mjs';
import {openMenu, closeMenu, stepMenu, tapMenu, afterMenu, menuFields, menuLines, menuFoot, menuOnPhone} from '../examples/games/pause-menu.mjs';
import {samplePath, inside, circlePoints, rectPoints, boundedScreens, boundedInsets} from './layout-geometry.mjs';

const DRIFT = {button: 'face.west', label: 'DRIFT', look: 'tire'}, BOOST = {button: 'face.south', label: 'BOOST', look: 'boost', needs: .1};
const FIRE = {button: 'face.south', label: 'FIRE', look: 'fire'}, STEADY = {button: 'face.west', label: 'STEADY'};

test('cockpit: one or two buttons a side; a wrong button is left out and never breaks the view', () => {
  assert.deepEqual(usableCockpit({left: DRIFT, right: BOOST}), {left: [DRIFT], right: [BOOST]});
  assert.deepEqual(usableCockpit({right: [FIRE, STEADY]}), {left: [], right: [FIRE, {...STEADY, look: 'plain'}]});
  assert.deepEqual(usableCockpit({left: {button: 'shoulder.left', label: ' HORN ', look: 'gold', needs: 7}}), {left: [{button: 'shoulder.left', label: 'HORN', look: 'plain'}], right: []});
  // A pedal, START and the arrows have places of their own; a button stands once; two a side are enough.
  assert.equal(usableCockpit({left: [{button: 'trigger.left', label: 'BRAKE'}, {button: 'menu.start', label: 'START'}, {button: 'dpad.up', label: 'UP'}]}), null);
  assert.deepEqual(usableCockpit({left: DRIFT, right: [DRIFT, BOOST, FIRE, STEADY]}), {left: [DRIFT], right: [BOOST]});
  assert.equal(usableCockpit({right: [FIRE, {button: 'face.east', label: 'JUMP'}, {button: 'face.north', label: 'HORN'}]}).right.length, 2);
  for (const label of ['', '   ', 'ELEVENWORDS', 'TWO\nLINES', 5, null, undefined]) assert.equal(usableCockpit({left: {button: 'face.west', label}}), null, String(label));
  for (const value of [undefined, null, 5, 'DRIFT', [], [DRIFT], {}, {left: null, right: []}, {left: {button: 'face.west'}}]) assert.equal(usableCockpit(value), null);
});

test('menu: the rows a phone lists; a list with a hole is not shown', () => {
  assert.deepEqual(usableMenu({title: 'PAUSED', at: 1, rows: ['RESUME', {label: 'RESET CAR', value: '+2 SEC', help: 'Back on the track.', id: 'reset'}]}),
    {title: 'PAUSED', at: 1, rows: [{label: 'RESUME'}, {label: 'RESET CAR', value: '+2 SEC', help: 'Back on the track.'}]});
  assert.equal(usableMenu({rows: ['A', 'B'], at: 9}).at, 1); assert.equal(usableMenu({rows: ['A', 'B'], at: -3}).at, 0); assert.equal(usableMenu({rows: ['A'], at: '0'}).at, 0);
  assert.equal(usableMenu({rows: ['A']}).title, 'Menu');
  assert.equal(usableMenu({rows: Array.from({length: 20}, (_, i) => 'ROW ' + i)}).rows.length, 12);
  // A tap names a row by its number, so a row that cannot be shown would move the others.
  for (const rows of [[], ['A', ''], ['A', {value: 'x'}], ['x'.repeat(29)], 'A', null]) assert.equal(usableMenu({rows}), null);
  for (const value of [undefined, null, 5, [], {title: 'PAUSED'}]) assert.equal(usableMenu(value), null);
});

test('charge: how full a button\'s ring is, for up to four buttons; a patch keeps the other instruments', () => {
  for (const good of [{}, {'face.south': 0}, {'face.south': 1, 'face.west': .5}]) assert.equal(validCharge(good), true);
  for (const bad of [null, 5, [], {'face.south': 1.01}, {'face.south': -.1}, {'face.south': NaN}, {'face.south': '1'}, {'trigger.right': .5}, {gas: .5}]) assert.equal(validCharge(bad), false);
  assert.throws(() => validateInstruments({charge: {'face.south': 2}}));
  assert.deepEqual(mergeInstruments({rpm: .5, charge: {'face.south': .2}}, {charge: {'face.south': .4}}), {rpm: .5, charge: {'face.south': .4}});
  assert.deepEqual(mergeInstruments({rpm: .5, charge: {'face.south': .2}}, {charge: null}), {rpm: .5});
});

test('a view goes out with its usable part, whatever else it holds', () => {
  const view = privateView({kind: 'gamepad', title: 'Race', cockpit: {left: [DRIFT, {button: 'nothing'}], right: 5}, menu: {rows: []}, instruments: {charge: {'face.south': .3}, rpm: 9}});
  assert.deepEqual(view, {kind: 'gamepad', title: 'Race', cockpit: {left: [DRIFT], right: []}, instruments: {charge: {'face.south': .3}}});
  assert.deepEqual(privateView({kind: 'gamepad', cockpit: 'DRIFT', menu: 7}), {kind: 'gamepad'});
});

const sets = [['wheel', {left: DRIFT, right: BOOST}], ['wheel', {left: [DRIFT, STEADY], right: BOOST}], ['wheel', {right: BOOST}], ['flight', {left: BOOST, right: [{...FIRE, button: 'face.east'}, STEADY]}], ['flight', {right: FIRE}], ['flight', {left: BOOST}]];
test('the big buttons stand inside their consoles, clear of the pedals and of each other, on every screen', () => {
  for (const [w, h] of [...boundedScreens, [568, 320], [844, 390], [932, 430], [1366, 1024]]) for (const insets of boundedInsets) for (const [mode, list] of sets) {
    const name = `${mode} ${w}x${h} ${JSON.stringify(Object.keys(list))}`, cockpit = usableCockpit(list), L = surfaceLayout(w, h, insets, mode, {cockpit});
    const pods = L.pods.map((_, i) => samplePath(p => tracePod(L, i, p))), dash = samplePath(p => traceDash(L, p));
    assert.equal(L.big.length, cockpit.left.length + cockpit.right.length, name);
    assert.deepEqual([L.keys.length, L.ends.length, L.cross], [0, 0, undefined], `${name}: no arrows, no small buttons, no L and R`);
    for (const key of L.big) {
      for (const point of circlePoints([key.x, key.y], key.r + 2)) assert.ok(pods.some(pod => inside(pod, point)), `${name}: ${key.label} stands on its console`);
      for (const r of mode === 'wheel' ? [L.brake, L.gas] : [L.well]) assert.ok(Math.hypot(Math.max(r.x - key.x, 0, key.x - r.x - r.w), Math.max(r.y - key.y, 0, key.y - r.y - r.h)) >= key.r, `${name}: ${key.label} is clear of the pedal`);
      for (const other of L.big) if (other !== key) assert.ok(Math.hypot(other.x - key.x, other.y - key.y) >= key.r + other.r, `${name}: the two buttons are apart`);
      assert.ok(key.r * 2 * L.scale >= 44, `${name}: ${key.label} is a thumb wide`);
    }
    for (const r of [L.menu, L.center, L.start]) for (const point of rectPoints(r, r.w / 2)) assert.ok(inside(dash, point), `${name}: the dash keys lie on the dash`);
    const hits = Object.values(dashTargets(L)); assert.equal(hits.length, 3); assert.deepEqual(endTargets(L), []);
    for (let i = 0; i < hits.length; i++) for (const s of hits.slice(i + 1)) assert.ok(hits[i].x + hits[i].w <= s.x + 1e-7 || s.x + s.w <= hits[i].x + 1e-7, `${name}: dash keys do not share touches`);
  }
});

test('on a phone one button beside a pedal is about three times the width of a small one, and the display is wider', () => {
  for (const [w, h] of [[844, 390], [874, 402], [932, 430]]) {
    const insets = {left: 59, right: 59, bottom: 21}, own = surfaceLayout(w, h, insets, 'wheel', {cockpit: usableCockpit({left: DRIFT, right: BOOST})}), regular = surfaceLayout(w, h, insets, 'wheel');
    for (const key of own.big) assert.ok(key.r * 2 * own.scale >= 140, `${w}x${h}: ${key.label} ${(key.r * 2 * own.scale).toFixed(0)} points`);
    assert.ok(regular.keys.every(([, , , r]) => r * 2 * regular.scale >= 60), 'a regular wheel\'s four buttons are as wide as a thumb too');
    assert.ok(own.glass.w > regular.glass.w * 1.2);
  }
});

test('the same cap takes 60 ms down and 120 ms up, even when a press reverses', () => {
  for (const key of [DRIFT, BOOST, FIRE, STEADY, {look: 'start'}]) {
    const state = {};
    const step = (down, ms, reduced = false) => advanceKey(state, key, down, null, ms, reduced);
    step(true, 30); assert.equal(state.depth, .5);
    step(true, 30); assert.equal(state.depth, 1);
    assert.equal(step(true, 16), false, 'held caps rest');
    step(false, 60); assert.equal(state.depth, .5);
    step(true, 15); assert.equal(state.depth, .75);
    step(false, 90); assert.equal(state.depth, 0);
    step(true, 0, true); assert.equal(state.depth, 1);
    step(false, 0, true); assert.equal(state.depth, 0);
  }
});

test('the BOOST line follows charge over 90 ms, settles and never delays ignition or empty', () => {
  const state = {};
  const step = (charge, ms, reduced = false) => advanceKey(state, BOOST, true, charge, ms, reduced);
  step(0, 16);
  step(1, 45);
  assert.ok(state.level > 0 && state.level < .5);
  assert.equal(state.burning, true);
  step(1, 45);
  assert.ok(Math.abs(state.level - (1 - Math.exp(-1))) < 1e-6);
  step(0, 16);
  assert.ok(state.level > 0);
  assert.equal(state.burning, false);
  for (let i = 0; i < 45; ++i) step(0, 16);
  assert.equal(state.level, 0);
  assert.equal(step(0, 16), false);
  step(.6, 1, true);
  assert.equal(state.level, .6);
});

test('regular Flight FIRE and the cockpit START use the same moving caps', () => {
  const s = {fire: true, start: true, keys: new Set()}, status = {instruments: {}};
  const flight = surfaceLayout(844, 390, {}, 'flight');
  const [fire] = updateKeys(mountedKeys(flight), s, status, {'face.south': 'SIGNAL'}, 30, false);
  assert.deepEqual([fire.look, fire.label, fire.r, fire.state.depth], ['fire', 'SIGNAL', flight.fire.r + 16, .5]);
  const wheel = surfaceLayout(844, 390, {}, 'wheel', {cockpit: usableCockpit({left: DRIFT})});
  const keys = updateKeys(mountedKeys(wheel), s, status, {}, 30, false);
  const start = keys.at(-1);
  assert.deepEqual([start.label, start.r, start.state.depth], ['START', wheel.start.w / 2 + 4, .5]);
  updateKeys(keys, s, {...status, hostMissing: true}, {}, 30, false);
  assert.equal(start.label, 'DISCONNECT');
});

test('BOOST burns from the press on once it is ready, and then until it is let go or empty', () => {
  const boost = {...BOOST, look: 'boost', needs: .3}; let was = false;
  const step = (down, charge) => was = burns(boost, was, {down, charge});
  assert.deepEqual([step(true, .29), step(true, .3), step(true, .1), step(true, 0), step(true, .1)], [false, true, true, false, false], 'held: waits for the mark, burns down to nothing, waits again');
  assert.deepEqual([step(false, 1), step(true, .9), step(false, .8), step(true, .2)], [false, true, false, false], 'let go below the mark: it takes the mark again');
  assert.equal(burns({look: 'boost'}, false, {down: true}), true, 'without a charge it burns while held'); assert.equal(burns({look: 'tire'}, true, {down: true, charge: 1}), false);
});

test('BOOST remembers release or empty even between frames, without moving the charge line early', () => {
  const keys = mountedKeys(surfaceLayout(844, 390, {}, 'wheel', {cockpit: usableCockpit({right: BOOST})}));
  const change = (down, level) => {
    const s = {keys: new Set(down ? [BOOST.button] : [])};
    updateKeys(keys, s, {instruments: {charge: {[BOOST.button]: level}}}, {}, 0, false);
    return keys[0].state.burning;
  };
  assert.equal(change(true, 1), true);
  assert.equal(change(true, .05), true);
  change(true, 0);
  assert.equal(change(true, .05), false);
  assert.equal(change(true, .1), true);
  change(false, .05);
  assert.equal(change(true, .05), false);
  assert.equal(keys[0].state.level, 1);
});

test('the wide display leaves out only the meter that a ring beside it shows', () => {
  const big = [{button: 'face.south', label: 'Boost', look: 'boost'}, {button: 'face.west', label: 'DRIFT', look: 'tire'}], lines = ['128 KM/H', 'BOOST [####------]', 'BOOST READY'];
  assert.deepEqual(dashLines(lines, big, {'face.south': .4}), ['128 KM/H', 'BOOST READY']);
  assert.deepEqual(dashLines(lines, big, {}), lines, 'no charge, no ring: the line stays'); assert.deepEqual(dashLines(lines, big, null), lines);
  assert.deepEqual(dashLines(['DRIFT [##--]', 'NITRO [##--]', 'BOOST [on]'], big, {'face.south': 1, 'face.west': 1}), ['DRIFT [##--]', 'NITRO [##--]', 'BOOST [on]'], 'DRIFT has no meter, another word is another meter');
});

test('seven buttons can be big keys: a stick has no click on the Wheel or in Flight', () => {
  assert.equal(COCKPIT_BUTTONS.length, 7);
  for (const id of ['stick.left.press', 'stick.right.press', 'trigger.left', 'menu.start', 'dpad.up']) {assert.equal(usableCockpit({left: {button: id, label: 'HORN'}}), null, id); assert.equal(validCharge({[id]: .5}), false, id);}
  for (const id of COCKPIT_BUTTONS) {assert.equal(usableCockpit({left: {button: id, label: 'HORN'}}).left[0].button, id); assert.equal(validCharge({[id]: .5}), true);}
});

test('a plain cap and DRIFT fit the whole word by its ink bounds, including wide and tall scripts', t => {
  const original = globalThis.Path2D;
  globalThis.Path2D = class { arc() {} rect() {} };
  t.after(() => { if (original) globalThis.Path2D = original; else delete globalThis.Path2D; });
  const gradient = () => ({addColorStop() {}});
  for (const [label, width, height] of [['WWWWWWWWWW', 340, 30], ['ปรับระดับ', 190, 75], ['🚀'.repeat(10), 420, 36]]) {
    for (const look of ['plain', 'tire']) {
      let sx, sy, printed;
      const ctx = {
        save() {}, restore() {}, translate() {}, scale(x, y) { sx = x; sy = y; },
        fill() {}, clip() {}, stroke() {}, createLinearGradient: gradient, createRadialGradient: gradient,
        measureText: () => ({width, actualBoundingBoxLeft: 3, actualBoundingBoxRight: width + 4, actualBoundingBoxAscent: height - 6, actualBoundingBoxDescent: 6}),
        fillText(word) { printed = [word, this.fillStyle]; },
      };
      const key = {button: 'menu.select', look, x: 0, y: 0, r: 42, label};
      const state = {};
      advanceKey(state, key, false, null, 0, true);
      paintBigKey(ctx, key, state, (id, value, rect, paint) => { if (id.includes('/cap/')) paint(ctx); });
      assert.deepEqual(printed, [label, '#cdd0d4']);
      assert.ok(Math.hypot(sx * (width + 7), sy * height) / 2 <= 73 * .805 + 1e-6);
    }
  }
});

test('round keys keep four units between them in every window, and on usual phones they are as large as before', () => {
  let least = Infinity;
  for (const [mode, gasStays] of [['wheel', true], ['wheel', false], ['flight', true]]) for (let w = 480; w <= 1400; w += 40) for (let h = 220; h <= Math.min(w, 1040); h += 20) for (const side of [0, 32, 59]) for (const bottom of [0, 21, 48]) {
    const {keys, fire} = surfaceLayout(w, h, {left: side, right: side, bottom}, mode, {gasStays}), all = [...keys, ...(fire ? [['fire', fire.x, fire.y, fire.r]] : [])];
    all.forEach(([a, x, y, r], i) => all.slice(i + 1).forEach(([b, u, v, q]) => {const gap = Math.hypot(x - u, y - v) - r - q; least = Math.min(least, gap); assert.ok(gap >= 3.99, `${mode} ${w}x${h}, sides ${side}, below ${bottom}: ${a} and ${b} are ${gap.toFixed(1)} apart`);}));
  }
  for (const [w, h] of [[844, 390], [874, 402], [932, 430]]) assert.ok(surfaceLayout(w, h, {left: 59, right: 59, bottom: 21}, 'flight').keys.every(([, , , r]) => r === 42), `${w}x${h}`);
});

// ---------------------------------------------------------------- the menu that START opens
test('three hands work the open list, and what the gamepad held as it opened waits until it was let go', () => {
  const pad = (held = [], x = 0, y = 0) => ({axes: [x, y, 0, 0], buttons: Array.from({length: 16}, (_, i) => held.includes(i) ? 1 : 0)}), on = hands => hands.buttons.flatMap((v, i) => v ? [i] : []);
  const hands = menuHands(pad([9, 0], 0, 1));
  for (const [input, want, why] of [[pad([9, 0], 0, 1), [], 'held from before'], [pad([0], 0, .5), [], 'START let go, the rest still held'], [pad([], 0, 0), [], 'all let go'], [pad([0, 2, 7], .59, 0), [0], 'the check, no other button, a stick not far enough'],
    [pad([], .6, 0), [15], 'right'], [pad([], .41, .3), [15], 'still right'], [pad([], -.8, .7), [14], 'left is the stronger way'], [pad([], .3, .3), [], 'back in the middle'], [null, [], 'unplugged']]) {hands.paired(input); assert.deepEqual(on(hands), want, why);}
  hands.key(13, true); hands.key(2, true); hands.thumb(pad([1, 5]).buttons); hands.paired(pad([12])); assert.deepEqual(on(hands), [1, 12, 13], 'keyboard, thumb and gamepad together');
  hands.neutral(); assert.deepEqual(on(hands), []); hands.paired(pad([12])); assert.deepEqual(on(hands), [], 'let go by the page: the held arrow waits too'); hands.paired(pad()); hands.paired(pad([12])); assert.deepEqual(on(hands), [12]);
});

const rows = [{id: 'resume', label: 'RESUME', help: 'Drive on.'}, {id: 'reset', label: 'RESET CAR', value: '+2 SEC', help: 'Back on the track.'}, {id: 'view', label: 'CHANGE VIEW', value: 'NEAR'}];
const press = (...held) => {const input = NEUTRAL(); for (const i of held) input.buttons[i] = 1; return input;};
/** One owner and their buttons: each call is one step with these buttons down. */
function player(mode, source) {
  const owner = {menu: null, letGo: 0, source}; let before = NEUTRAL();
  return {owner, step(input = NEUTRAL()) {const old = before, row = stepMenu(owner, input, i => input.buttons[i] > .5 && !(old.buttons[i] > .5), rows, mode); before = input; return row;}, tap(i) {this.step(press(i)); this.step();}};
}

test('START opens the menu, arrows move round the list, the check picks and the back key closes', () => {
  const p = player('wheel');
  p.tap(12); assert.equal(p.owner.menu, null, 'arrows do nothing while driving');
  p.tap(9); assert.deepEqual(p.owner.menu, {at: 0, stick: 0});
  p.tap(13); assert.equal(p.owner.menu.at, 1); p.tap(12); p.tap(12); assert.equal(p.owner.menu.at, 2, 'up from the first row is the last one');
  p.tap(13); p.tap(13); assert.equal(p.step(press(0)), 'reset');
  p.step(); p.tap(1); assert.equal(p.owner.menu, null);
  p.tap(9); p.tap(9); assert.equal(p.owner.menu, null, 'START closes it too');
});

test('older apps work the menu with their four keys; a keyboard with its arrows and Enter; tilt never scrolls it', () => {
  const app = player('wheel'); app.tap(9); app.tap(2); assert.equal(app.owner.menu.at, 1); app.tap(3); assert.equal(app.owner.menu.at, 0);
  const tilted = NEUTRAL(); tilted.axes[1] = 1; app.step(tilted); assert.equal(app.owner.menu.at, 0);
  const pad = player('gamepad', 'gamepad'); pad.tap(9); pad.step(tilted); pad.step(tilted); assert.equal(pad.owner.menu.at, 1, 'one row for one push of the stick');
  pad.tap(3); assert.equal(pad.owner.menu.at, 1, 'a gamepad\'s top button is not an arrow');
  const phone = player('gamepad', 'phone'); phone.tap(9); phone.tap(2); phone.tap(2); phone.tap(3); assert.equal(phone.owner.menu.at, 1, 'a phone in Gamepad mode has UP and DOWN on two of its keys');
  const keys = player('keyboard'); keys.tap(9); keys.tap(13); assert.equal(keys.step(press(9)), 'reset', 'Enter chooses');
});

test('what was held before START does not move the cursor: not an arrow, not a pushed stick', () => {
  for (const [mode, source, held] of [['keyboard', 'keyboard', press(12)], ['gamepad', 'gamepad', press(12)], ['gamepad', 'phone', {...NEUTRAL(), axes: [0, -1, 0, 0]}], ['gamepad', 'gamepad', {...NEUTRAL(), axes: [0, 1, 0, 0]}]]) {
    const p = player(mode, source), start = structuredClone(held); start.buttons[9] = 1;
    p.step(held); p.step(start); p.step(held); p.step(held);
    assert.equal(p.owner.menu.at, 0, `${mode} of a ${source}`);
    p.step(); p.step(held); assert.notEqual(p.owner.menu.at, 0, 'the next push counts');
  }
});

test('a tap on the phone\'s list chooses that row; a row that is not there does nothing', () => {
  const p = player('wheel');
  assert.equal(tapMenu(p.owner, {row: 1}), false, 'no menu is open');
  p.tap(9);
  for (const payload of [{row: 1.5}, {row: -1}, {row: 12}, {row: '1'}, {}, null]) assert.equal(tapMenu(p.owner, payload), false);
  assert.equal(tapMenu(p.owner, {row: 2}), true); assert.equal(p.step(), 'view'); assert.equal(p.owner.menu.at, 2);
  assert.equal(tapMenu(p.owner, {row: 7}), true); assert.equal(p.step(), null); assert.equal(p.owner.menu.at, 2);
});

test('the button that closed the menu does nothing in the game until it is let go', () => {
  const owner = {menu: null, letGo: 0}, held = press(0, 7);
  openMenu(owner); closeMenu(owner, held);
  assert.deepEqual([0, 7].map(i => afterMenu(owner, held).buttons[i]), [0, 0], 'RESUME fires no boost');
  assert.deepEqual([0, 7].map(i => afterMenu(owner, press(7)).buttons[i]), [0, 0], 'the gas waits for its own release');
  assert.equal(afterMenu(owner, NEUTRAL()).buttons[0], 0);
  assert.equal(afterMenu(owner, held).buttons[0], 1, 'and then both work again');
});

test('the shared screen names the keys of a keyboard or gamepad, and sends a phone to its own list', () => {
  assert.equal(menuOnPhone('wheel', 'phone'), true); assert.equal(menuOnPhone('gamepad', 'phone'), true, 'a phone in Gamepad mode shows its menu pad');
  assert.equal(menuOnPhone('gamepad', 'gamepad'), false); assert.equal(menuOnPhone('gamepad'), false); assert.equal(menuOnPhone('keyboard', 'keyboard'), false);
  assert.match(menuFoot('gamepad', 'phone'), /phone/); assert.match(menuFoot('gamepad', 'gamepad'), /A picks/); assert.match(menuFoot('keyboard'), /Enter picks/);
});

for (const [id, mode, big, menu] of [['car-demo', 'wheel', ['DRIFT', 'BOOST'], ['RESUME', 'RESET CAR', 'CHANGE VIEW']], ['bumper-circuit', 'wheel', ['DRIFT', 'BOOST'], ['RESUME', 'RESET CAR']],
  ['plane-demo', 'flight', ['BOOST', 'FIRE', 'STEADY'], ['RESUME', 'CHANGE VIEW']], ['sky-slalom', 'flight', ['BOOST', 'FIRE', 'STEADY'], ['RESUME', 'TO THE NEXT RING']]]) test(`${id}: big buttons in ${mode} only, and START opens its menu on the phone`, () => {
  const m = GAMES[id], players = [{id: 'me', name: 'Me', source: 'phone', controllerMode: mode}], g = m.create(players, 5), dt = 1 / 30;
  for (let t = 0; t < 6; t += dt) m.step(g, {me: NEUTRAL()}, dt);
  const labels = view => view.cockpit && [...[view.cockpit.left].flat(), ...[view.cockpit.right].flat()].map(b => b.label);
  const view = m.view(g, 'me', {mode});
  assert.deepEqual(labels(view), big); assert.deepEqual(privateView(view).cockpit, usableCockpit(view.cockpit), 'nothing of it is left out on the way');
  assert.equal(view.menu, undefined);
  const lost = usableCockpit(view.cockpit); assert.equal(lost.left.length + lost.right.length, big.length);
  m.step(g, {me: press(9)}, dt); m.step(g, {me: NEUTRAL()}, dt); m.step(g, {me: press(13)}, dt); m.step(g, {me: NEUTRAL()}, dt);
  const open = m.view(g, 'me', {mode});
  assert.deepEqual(open.menu.rows.map(row => row.label), menu); assert.equal(open.menu.at, 1);
  assert.deepEqual(usableMenu(open.menu), open.menu, 'the phone shows every row as the game sent it');
  assert.deepEqual(open.faceLabels, {'face.south': 'OK', 'face.east': 'BACK', 'face.north': 'UP', 'face.west': 'DOWN'}, 'an older app has four named keys');
  assert.match(open.instruments.lcd[1], new RegExp('> ' + menu[1])); validateInstruments(open.instruments);
  // Saved with the menu open and loaded again, it is still open.
  assert.deepEqual(m.view({...g, ...JSON.parse(JSON.stringify({public: g.public, secret: g.secret}))}, 'me', {mode}).menu, open.menu);
  m.step(g, {me: press(1)}, dt); assert.equal(m.view(g, 'me', {mode}).menu, undefined);
});

test('menuFields and menuLines: at most 20 characters a line, and nothing while no menu is open', () => {
  assert.deepEqual(menuFields({menu: null}, rows), {}); assert.deepEqual(menuFields(null, rows), {});
  const owner = {menu: {at: 7, stick: 0}};
  assert.equal(menuFields(owner, rows).menu.at, 2, 'a list that got shorter keeps the cursor on it');
  assert.deepEqual(menuLines(owner, rows), ['PAUSED', '> CHANGE VIEW', 'NEAR']);
  assert.ok(menuLines({menu: {at: 0}}, [{label: 'X'.repeat(28)}]).every(line => line.length <= 20));
});
