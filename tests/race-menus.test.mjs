// START in the two races and the two solo rides: what the open menu may do to the player, to the others and to the end
// of the race, what a phone shows of it, and what the shared screen shows for a keyboard or gamepad.
import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {GAMES} from '../examples/games/index.mjs';
import {raceMenu} from '../examples/games/racer.mjs';
import {slalomMenu} from '../examples/games/flight.mjs';
import {ringLevel} from '../examples/games/common.mjs';
import {NEUTRAL} from '../src/controls.mjs';

const press = (...held) => {const input = NEUTRAL(); for (const i of held) input.buttons[i] = 1; return input;};
function hostOf(players) {
  const events = new EventEmitter(), views = new Map();
  return {views, players: new Map(players.map(p => [p.id, {...p, connected: true}])), on(type, fn) {events.on(type, fn); return () => events.off(type, fn);}, off: events.off.bind(events),
    emit: events.emit.bind(events), send(playerId, input) {events.emit('input', {playerId, input});}, view(id, value) {views.set(id, value);}, state() {}, rumble() {}, feedback() {}, stopFeedback() {}};
}
const people = (n, source = 'phone', controllerMode) => Array.from({length: n}, (_, i) => ({id: 'abcdefgh'[i], name: `P${i + 1}`, source, controllerMode}));
const run = (binding, seconds, dt = 1 / 30) => {for (let t = 0; t < seconds; t += dt) binding.tick(dt);};
const owners = s => s.cars || s.pilots || [s.vehicle];

for (const [id, own] of [['bumper-circuit', 'wheel'], ['sky-slalom', 'flight'], ['car-demo', 'wheel'], ['plane-demo', 'flight']]) test(`${id}: another controller on the phone reaches the game, and the mode it starts in counts`, () => {
  const m = GAMES[id], other = 'gamepad', players = people(1, 'phone', own), host = hostOf(players), g = m.create(players, 3);
  const binding = m.connect(host, g, {autoStart: false, modes: {a: own}}), mode = () => owners(g.public)[0].mode;
  host.emit('event', {playerId: 'a', event: 'controller-mode', payload: {mode: other}});
  assert.equal(mode(), other); assert.equal(host.views.get('a').cockpit, undefined, 'the big keys leave with the wheel');
  binding.close();
  const again = m.create(players, 3), second = m.connect(hostOf(players), again, {autoStart: false, modes: {a: other}});
  assert.equal(owners(again.public)[0].mode, other, 'the mode a host passes'); second.close();
});

for (const id of ['bumper-circuit', 'sky-slalom']) test(`${id}: the end of the race closes every menu`, () => {
  const m = GAMES[id], players = people(2), host = hostOf(players), g = m.create(players, 3, {limit: 8}), binding = m.connect(host, g, {autoStart: false});
  run(binding, 5); host.send('a', press(9)); run(binding, .2); host.send('a', NEUTRAL()); run(binding, .2);
  assert.ok(host.views.get('a').menu, 'A has the menu open');
  for (let i = 0; i < 60 && g.public.phase !== 'end'; i++) run(binding, 5);
  assert.equal(g.public.phase, 'end'); assert.equal(host.views.get('a').menu, undefined); assert.ok(owners(g.public).every(o => !o.menu && !o.paused));
  host.emit('event', {playerId: 'a', event: 'menu', payload: {row: 0}}); run(binding, .2); assert.equal(host.views.get('a').menu, undefined, 'a late tap opens nothing');
  binding.close();
});

test('bumper-circuit: the arrow of a menu is no gas, so nobody gets a rocket start from it', () => {
  const m = GAMES['bumper-circuit'], players = people(2), host = hostOf(players), g = m.create(players, 3), binding = m.connect(host, g, {autoStart: false}), [a, b] = g.public.cars;
  host.send('a', press(9)); run(binding, .2); host.send('a', NEUTRAL()); run(binding, .1); assert.ok(a.menu);
  for (let i = 0; i < 300 && g.public.phase === 'countdown'; i++) {host.send('a', press(12)); if (g.public.countdown < .8) host.send('b', press(7)); run(binding, 1 / 30);}
  assert.equal(a.gas, 0); assert.ok(!(a.boost > 0), 'A waits'); assert.ok(b.boost > 0, 'B timed the start'); binding.close();
});

test('the way back is listed only when it works', () => {
  for (const rows of [raceMenu, slalomMenu]) {
    assert.equal(rows({phase: 'play'}, {recovery: 0}).length, 2); assert.equal(rows({phase: 'play'}, {recovery: 1.2}).length, 1); assert.equal(rows({phase: 'countdown'}, {recovery: 0}).length, 1);
  }
});

test('car-demo: both pedals at once are no reason to be put back on the road', () => {
  const m = GAMES['car-demo'], g = m.create(people(1), 5), start = {...g.public.vehicle};
  for (let t = 0; t < 14; t += 1 / 60) m.step(g, {a: press(6, 7)}, 1 / 60);
  assert.equal(g.public.vehicle.stuck, 0); assert.ok(Math.hypot(g.public.vehicle.x - start.x, g.public.vehicle.z - start.z) < 60);
});

test('a ring on the phone never promises a boost the game refuses; older wheels keep the meter on their display', () => {
  assert.deepEqual([.0999, .1, .2, .29, .999, 1, 1.4, undefined].map(ringLevel), [.09, .1, .2, .29, .99, 1, 1, 0]);
  for (const id of ['bumper-circuit', 'car-demo']) {
    const m = GAMES[id], g = m.create(people(1, 'phone', 'wheel'), 5); for (let t = 0; t < 5; t += 1 / 30) m.step(g, {a: NEUTRAL()}, 1 / 30);
    const {lcd} = m.view(g, 'a', {mode: 'wheel'}).instruments; assert.equal(lcd.length, 3); assert.match(lcd[1], /^BOOST \[[#-]{12}\]$/);
  }
});

test('the shared screen shows the menu of every keyboard and gamepad, also in a host that only calls render()', () => {
  const m = GAMES['bumper-circuit'];
  const draw = (g, options) => {
    const written = [], parts = {canvas: {width: 1280, height: 720}, measureText: t => ({width: t.length * 8}), createLinearGradient: () => ({addColorStop() {}}), createRadialGradient: () => ({addColorStop() {}}), createPattern: () => null, getTransform: () => ({a: 1}), fillText: t => written.push(t)};
    globalThis.Path2D ??= class {arc() {} ellipse() {} rect() {} roundRect() {} moveTo() {} lineTo() {} closePath() {} addPath() {} quadraticCurveTo() {} bezierCurveTo() {}};
    const ctx = new Proxy({}, {get: (o, key) => parts[key] ?? o[key] ?? (() => {}), set: (o, key, value) => {o[key] = value; return true;}});
    globalThis.OffscreenCanvas ??= class {constructor(width, height) {this.width = width; this.height = height;} getContext() {return new Proxy({canvas: this}, {get: (o, key) => parts[key] ?? o[key] ?? (() => {}), set: (o, key, value) => {o[key] = value; return true;}});}};
    m.render(ctx, g.public, options); return written;
  };
  for (const n of [1, 2, 5]) {
    const players = people(n, 'gamepad', 'gamepad'), g = m.create(players, 3), inputs = {};
    const step = (input, t) => {for (const p of players) inputs[p.id] = input; for (let i = 0; i < t * 30; i++) m.step(g, inputs, 1 / 30);};
    step(NEUTRAL(), 5); step(press(9), .1); step(NEUTRAL(), .1);
    const written = draw(g, {time: 1}); assert.equal(written.filter(t => t === 'RESUME').length, n, `${n} open menus`); assert.equal(written.filter(t => t === 'RESET CAR').length, n);
  }
});
