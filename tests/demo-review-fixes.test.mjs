import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {NEUTRAL} from '../src/controls.mjs';
import {revive} from '../examples/games/common.mjs';
import * as plane from '../examples/games/plane-demo.mjs';
import * as car from '../examples/games/car-demo.mjs';
import * as racket from '../examples/games/racket.mjs';
import * as pad from '../examples/games/gamepad-demo.mjs';
import {demoMode} from '../examples/games/demo-common.mjs';
import {planeStatus} from '../examples/games/plane-demo.mjs';
import {menuFoot} from '../examples/games/pause-menu.mjs';
import {surfaceStrip} from '../examples/games/demo-world.mjs';
import {roadX as carRoadX, surfaceAt, ROAD, guide} from '../examples/games/car-drive.mjs';
// Each demo writes its own TV line: the plane its status, the car its one line of help.
const tvMessage = (p, kind) => kind === 'plane' ? planeStatus(p) : guide(p, demoMode(p, 'car'));

function hostFor(players) {
  const host = new EventEmitter();
  host.players = new Map(players.map(p => [p.id, {...p, connected: true, input: NEUTRAL(), motion: {tilt: 'denied', receiving: false}}]));
  host.setView = () => {}; host.state = () => {}; host.instruments = () => {};
  return host;
}
for (const [mod, kind, mode] of [[plane, 'plane', 'flight'], [car, 'car', 'wheel']]) {
  test(`B2: ${kind} help follows keyboard, Gamepad and motion mode through the standard binding`, () => {
    const players = [{id: 'local', name: 'Local', source: 'keyboard'}], host = hostFor(players);
    const g = mod.create(players, 17), binding = mod.connect(host, g, {autoStart: false, modes: {local: 'keyboard'}});
    try {
      assert.equal(g.public.vehicle.mode, 'keyboard');
      for (const alternative of ['keyboard', 'gamepad']) {
        assert.equal(binding.setMode('local', alternative), true);
        const v = mod.view(g, 'local'), message = tvMessage(g.public.vehicle, kind);
        assert.equal(v.hint, mod.definition.instructions[alternative]);
        assert.doesNotMatch(v.instruments.lcd.join(' ') + message.tv, /TAP THE (DIAL|WHEEL)|ALLOW MOTION|CENTER|LEVEL BY START|MOVE YOUR PHONE|Tilt steering/i);
        assert.match(message.tv, alternative === 'keyboard' ? /Arrow|Arrows/ : /stick|R2/i);
        assert.match(menuFoot(alternative), alternative === 'keyboard' ? /Enter/ : /A picks/);
        assert.doesNotMatch(menuFoot(alternative), alternative === 'keyboard' ? /START/ : /Enter/);
      }
      assert.equal(binding.setMode('local', mode), true);
      assert.match(mod.view(g, 'local').instruments.lcd.join(' '), /ALLOW MOTION/);
      assert.equal(binding.setMode('stranger', mode), false);
      assert.equal(binding.setMode('local', 'remote'), false);
      const restored = revive(JSON.parse(JSON.stringify(g)));
      assert.equal(restored.public.vehicle.mode, mode);
      assert.deepEqual(mod.view(restored, 'local'), mod.view(g, 'local'));
    } finally {binding.close();}
    const text = mod.definition.instructions.gamepad, listed = mod.definition.help.gamepad.map(([key]) => key).join(' ');
    for (const label of kind === 'plane' ? ['FIRE', 'BRAKE', 'STEADY', 'BOOST'] : ['BOOST', 'DRIFT', 'RESET']) assert.ok(listed.includes(label), label);
    assert.doesNotMatch(text, /Bottom|top |left button|right button/);
  });
}
test('A2: Racket ignores stale sensor status in Gamepad and keyboard LCDs', () => {
  const g = racket.create([{id: 'p', name: 'Player'}], 4);
  g.public.motion = {tilt: 'on', receiving: true};
  for (const mode of ['gamepad', 'keyboard']) {
    g.public.mode = mode;
    const v = racket.view(g, 'p');
    assert.doesNotMatch(v.instruments.lcd.join(' '), /MOTION ON|TILT|CENTER/);
    assert.equal(v.hint, racket.definition.instructions[mode]);
    assert.equal(v.completeControls, true);
    const input = NEUTRAL(); input.axes[0] = .6;
    input.motion = {orientation: [0,0,0,1], gyro: [0,0,0], accel: [0,0,0]};
    racket.step(g, {p: input}, 1/60);
    assert.equal(g.public.motion.receiving, false);
    assert.ok(g.public.aim[0] > .5, 'the active stick wins over stale Remote sensor data');
  }
});
test('B6: Gamepad Demo preserves each seat’s keys, pause notice and view', () => {
  const players = [{id: 'local', name: 'Keys', source: 'keyboard'}, {id: 'phone', name: 'Phone', source: 'phone'}];
  const host = hostFor(players), g = pad.create(players, 3);
  const binding = pad.connect(host, g, {autoStart: false, modes: {local: 'keyboard', phone: 'gamepad'}});
  try {
    const input = NEUTRAL(); input.buttons[9] = 1;
    pad.step(g, {local: input, phone: input}, 1 / 60);
    assert.match(g.public.actors[0].notice, /Enter/);
    assert.doesNotMatch(g.public.actors[0].notice, /START/);
    assert.match(g.public.actors[1].notice, /START/);
    assert.equal(pad.view(g, 'local').hint, pad.definition.instructions.keyboard);
    assert.match(pad.view(g, 'local').instruments.lcd.join(' '), /ENTER/);
    const restored = revive(JSON.parse(JSON.stringify(g)));
    assert.equal(restored.public.actors[0].mode, 'keyboard');
    assert.equal(binding.setMode('phone', 'keyboard'), true);
    assert.equal(binding.setMode('missing', 'keyboard'), false);
  } finally {binding.close();}
});
test('B4: clipped road edges and dash ends stay on the source triangle planes', () => {
  const vertices = [0,0,0, 1,1,0, 0,.2,1, 1,1.2,1], indices = [0,2,1,2,3,1];
  for (const dash of [undefined, {period: .5, length: .2}]) {
    const strip = surfaceStrip(vertices, indices, {center: z => .4 + z * .1, width: .15, lift: .035, dash});
    assert.ok(strip.length >= 18);
    for (let i = 0; i < strip.length; i += 3) {
      const [x,y,z] = strip.slice(i,i+3);
      assert.ok(Math.abs(y - (x + z * .2 + .035)) < 1e-10);
      assert.ok(Math.abs(x - (.4 + z * .1)) <= .15 + 1e-10);
      if (dash) assert.ok(z % .5 <= .2 + 1e-10 || Math.abs(z % .5 - .5) < 1e-10);
    }
  }
});
test('B4: the car rides on the drawn road and sand at the road edge', () => {
  const g = car.create([{id: 'driver', name: 'Driver'}], 2474077749), p = g.public.vehicle;
  Object.assign(p, {x: carRoadX(136) - (ROAD.half - .3), z: 136});
  car.step(g, {driver: NEUTRAL()}, 1 / 60);
  // The road edge is a real terrain column, so the wheels sit on the same triangles the TV draws.
  assert.ok(Math.abs(p.y - surfaceAt(p.x, p.z, g.public.seed)) < 1e-9);
  Object.assign(p, {x: carRoadX(136) - 30, z: 136, airborne: false});
  car.step(g, {driver: NEUTRAL()}, 1 / 60);
  assert.ok(Math.abs(p.y - surfaceAt(p.x, p.z, g.public.seed)) < 1e-9);
});
