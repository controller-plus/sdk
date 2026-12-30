import {approach, createDemo, initialVehicle, demoInput, demoEvent, connectDemo, demoMode, round} from './demo-common.mjs';
import {initialCar, drive, backOnRoad, guide, moment} from './car-drive.mjs';
import {gateStep, gateWords, gateAhead, initialGates} from './car-gates.mjs';
const CAR_FIELDS = Object.keys(initialCar(1));
import {renderCar} from './car-scene.mjs';

export const definition = {
  id: 'car-demo', name: 'Car Demo', genre: 'Wheel test', players: '1', minPlayers: 1, maxPlayers: 1,
  description: 'Drive an endless desert road: tilt to steer, hit the boost pads, fly off the ramps and drift for nitro.',
  privateView: 'gamepad', renderer: 'car-3d', duration: 0, modes: ['wheel', 'gamepad'],
  features: ['tilt', 'lcd', 'rpm', 'shift lights', 'rumble', 'sound'],
  controls: {steer: 'stick.left.x', gas: ['trigger.right', 'dpad.up'], brake: ['trigger.left', 'face.east', 'dpad.down'],
    boost: 'face.south', drift: 'face.west', reset: 'face.north', gearDown: 'shoulder.left', gearUp: 'shoulder.right', camera: 'menu.select', pause: 'menu.start'},
  instructions: {
    wheel: 'Tap “TAP FOR TILT”, then tilt the phone to steer, or drag the wheel. GAS drives. BRAKE slows down, and backs up once you stop. BOOST fires the nitro. Hold DRIFT in a bend to slide. RESET puts you back on the road. Gears change by themselves; − and + shift by hand. Tap CENTER to straighten the wheel. SELECT changes the view; START pauses.',
    gamepad: 'Left stick steers. R2 drives. L2 or BRAKE slows down, and backs up once you stop. BOOST fires the nitro. Hold DRIFT in a bend to slide. RESET puts you back on the road. L and R shift gears by hand. SELECT changes the view; START pauses.',
    keyboard: 'Left and right arrows steer. Up arrow or E drives. Down arrow, Q or Shift slows down, and backs up once you stop. Space fires the nitro. Hold X in a bend to slide. Y puts you back on the road. R changes the view; Enter pauses.'
  }
};

export function create(players, seed = 1) {
  const g = createDemo(definition, players, seed), source = players[0].source;
  g.public.vehicle = {...initialVehicle(players[0].id), mode: source === 'keyboard' || players[0].id === 'keyboard' ? 'keyboard' : source === 'gamepad' ? 'gamepad' : 'wheel',
    ...initialCar(g.public.seed), gates: initialGates()};
  return g;
}

export function step(g, inputs, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  dt = Math.min(dt, .1);
  const {p, buttons, edge} = demoInput(g, inputs), s = g.public;
  if (s.paused) return;
  // A trip saved by an older Car Demo lacks newer fields: fill them in where the car is.
  if (CAR_FIELDS.some(key => p[key] === undefined)) {
    const fresh = initialCar(s.seed);
    for (const key of CAR_FIELDS) if (p[key] === undefined) p[key] = fresh[key];
  }
  if (edge(8)) p.camera = (p.camera + 1) % 2;
  if (edge(3)) backOnRoad(g);
  p.shake = approach(p.shake, 0, 6, dt); p.contact = null;
  // A Wheel's gas stays where the thumb left it. Its brake pedal takes the gas away; so does the BRAKE key here,
  // or the car would stop under it and never back up.
  const brakeKey = Math.max(buttons[1], buttons[13]) > .5;
  const ctl = {x: p.input.x, gas: brakeKey ? 0 : Math.max(buttons[7], buttons[12]), brake: Math.max(buttons[6], buttons[1], buttons[13]),
    boost: buttons[0] > .5, drift: buttons[2] > .5, gearUp: edge(5), gearDown: edge(4)};
  for (let left = dt; left > 1e-8;) {
    const h = Math.min(left, 1 / 120); left -= h;
    const from = [p.x, p.z];
    drive(g, ctl, h);
    gateStep(g, from);
    ctl.gearUp = ctl.gearDown = false;
  }
  s.time += dt; g.revision++;
}
export const event = demoEvent;

const bar = (value, width) => '#'.repeat(Math.round(value * width)).padEnd(width, '-');
export function view(g, id) {
  const s = g.public, p = s.vehicle, mode = demoMode(p, 'car'), help = guide(p, mode), now = moment(p, s.time);
  // Line 1: speed, gear and, in Wheel mode, whether tilt reaches the game.
  const kmh = `${Math.round(Math.abs(p.speed) * 3.6)} KM/H`, gear = p.speed < -.5 ? 'R' : p.gear;
  const tilt = mode !== 'wheel' ? '' : p.motion.tilt === 'on' && p.motion.receiving ? 'TILT ON' : 'TILT OFF';
  const first = tilt ? `${kmh} G${gear}`.padEnd(20 - tilt.length) + tilt : kmh.padEnd(14) + `GEAR ${gear}`;
  const ready = mode === 'keyboard' ? 'NITRO READY: SPACE' : 'BOOST READY', refill = mode === 'keyboard' ? 'X DRIFTS FOR NITRO' : 'DRIFT FOR NITRO';
  // The optional gates speak only when one was just passed or missed, or one is coming up and
  // no help is due (the first seconds' steering tips come first).
  const gateNow = gateWords(p, s.time), ahead = gateAhead(p);
  const third = help?.tone === 'warn' ? help.lcd : gateNow?.lcd || now?.lcd || help?.lcd || ahead?.lcd || (p.boosting ? 'NITRO!' : p.nitro >= .3 ? ready : refill);
  const lcd = [first, `NITRO [${bar(p.nitro ?? 0, 12)}]`, third];
  return {kind: 'gamepad', title: definition.name, playerId: id, phase: s.phase, completeControls: true,
    labels: 'classic', motion: 'steering', modes: definition.modes, hint: definition.instructions[mode],
    faceLabels: {'face.south': 'BOOST', 'face.east': 'BRAKE', 'face.west': 'DRIFT', 'face.north': 'RESET'},
    captions: {'stick.left': 'Steer', 'trigger.right': 'Gas', 'trigger.left': 'Brake, then reverse', 'face.south': 'Nitro boost', 'face.east': 'Brake, then reverse',
      'face.west': 'Drift', 'face.north': 'Back to the road', 'shoulder.left': 'Gear down', 'shoulder.right': 'Gear up', 'dpad.up': 'Gas', 'dpad.down': 'Brake',
      'menu.select': 'Change view', 'menu.start': 'Pause'},
    instruments: {lcd, rpm: round(p.rpm, 3), shift: p.rpm > .9 && p.gear < 5 && p.speed > 0}};
}
export function connect(host, game, options) {return connectDemo(host, game, {definition, step, event, view}, options);}
// Hosts that run createScene already have the complete frame and pass it through the fx hook.
export function render(ctx, state, options = {}) {
  if (options.fx?.draw) {options.fx.draw('top', ctx); return;}
  renderCar(ctx, state, options);
}
