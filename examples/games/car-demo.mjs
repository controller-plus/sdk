import {approach, createDemo, initialVehicle, demoInput, demoEvent, connectDemo, demoMode, round} from './demo-common.mjs';
import {ringLevel} from './common.mjs';
import {initialCar, drive, backOnRoad, guide, moment, carMenu, chooseInCar, PHYSICS} from './car-drive.mjs';
import {menuFields, menuLines} from './pause-menu.mjs';
import {gateStep, gateWords, gateAhead, initialGates} from './car-gates.mjs';
const CAR_FIELDS = Object.keys(initialCar(1));
import {renderCar} from './car-scene.mjs';

export const definition = {
  id: 'car-demo', name: 'Car Demo', genre: 'Wheel test', players: '1', minPlayers: 1, maxPlayers: 1,
  description: 'Drive an endless desert road: tilt to steer, hit the boost pads, fly off the ramps and drift for nitro.',
  privateView: 'gamepad', renderer: 'car-3d', duration: 0, modes: ['wheel', 'gamepad'],
  features: ['tilt', 'lcd', 'rpm', 'shift lights', 'rumble', 'sound'],
  controls: {steer: 'stick.left.x', gas: ['trigger.right', 'dpad.up'], brake: ['trigger.left', 'face.east', 'dpad.down'],
    boost: 'face.south', drift: 'face.west', reset: 'face.north', gearDown: 'shoulder.left', gearUp: 'shoulder.right', camera: 'menu.select', menu: 'menu.start'},
  instructions: {
    wheel: 'Tilt to steer. GAS drives and stays where you leave it; BRAKE stops, then backs up. BOOST fires the nitro, and drifting refills it. START opens the menu.',
    gamepad: 'Left stick steers. R2 drives; L2 stops, then backs up. BOOST fires the nitro, and drifting refills it. START opens the menu.',
    keyboard: 'Arrow keys drive and steer. Space fires the nitro, and drifting with X refills it. Enter opens the menu.'
  },
  // The same, one control to a line.
  help: {
    wheel: [['Tilt', 'Steer'], ['GAS', 'Drive'], ['BRAKE', 'Stop, then back up'], ['BOOST', 'Fire the nitro'], ['DRIFT', 'Slide for more nitro'], ['START', 'Menu']],
    gamepad: [['Left stick', 'Steer'], ['R2', 'Drive'], ['L2', 'Stop, then back up'], ['BOOST', 'Fire the nitro'], ['DRIFT', 'Slide for more nitro'], ['RESET', 'Back on the road'], ['START', 'Menu']],
    keyboard: [['← →', 'Steer'], ['↑', 'Drive'], ['↓', 'Stop, then back up'], ['Space', 'Fire the nitro'], ['X', 'Slide for more nitro'], ['Y', 'Back on the road'], ['Enter', 'Menu']]
  }
};
// The wheel this game asks for: DRIFT by the brake, BOOST by the gas, its ring the nitro. Nothing twice, and
// what is not needed while driving is in the START menu.
const COCKPIT = Object.freeze({left: {button: 'face.west', label: 'DRIFT', look: 'tire'}, right: {button: 'face.south', label: 'BOOST', look: 'boost', needs: PHYSICS.nitroNeeds}});
const MENU = {rows: carMenu, choose: chooseInCar};

export function create(players, seed = 1) {
  const g = createDemo(definition, players, seed), source = players[0].source;
  g.public.vehicle = {...initialVehicle(players[0].id, source), mode: source === 'keyboard' || players[0].id === 'keyboard' ? 'keyboard' : source === 'gamepad' ? 'gamepad' : 'wheel',
    ...initialCar(g.public.seed), gates: initialGates()};
  return g;
}

export function step(g, inputs, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  dt = Math.min(dt, .1);
  const {p, buttons, edge, play} = demoInput(g, inputs, MENU), s = g.public;
  if (!play) return;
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
  const s = g.public, p = s.vehicle, mode = demoMode(p, 'car'), help = guide(p, mode), now = moment(p, s.time), wheel = mode === 'wheel';
  // Line 1: speed and gear.
  const kmh = `${Math.round(Math.abs(p.speed) * 3.6)} KM/H`, gear = p.speed < -.5 ? 'R' : p.gear;
  const ready = mode === 'keyboard' ? 'NITRO READY: SPACE' : 'BOOST READY', refill = mode === 'keyboard' ? 'X DRIFTS FOR NITRO' : 'DRIFT FOR NITRO';
  // The optional gates speak only when one was just passed or missed, or one is coming up and
  // no help is due (the first seconds' steering tips come first).
  const gateNow = gateWords(p, s.time), ahead = gateAhead(p);
  const message = help?.tone === 'warn' ? help.lcd : gateNow?.lcd || now?.lcd || help?.lcd || ahead?.lcd || (p.boosting ? 'NITRO!' : p.nitro >= .3 ? ready : refill);
  // A wheel's BOOST key has the nitro as a ring. Phones that show the ring leave the display's meter out.
  const lcd = p.menu ? menuLines(p, carMenu(p)) : wheel ? [kmh, `BOOST [${bar(p.nitro ?? 0, 12)}]`, message] : [kmh.padEnd(14) + `GEAR ${gear}`, `NITRO [${bar(p.nitro ?? 0, 12)}]`, message];
  return {kind: 'gamepad', title: definition.name, playerId: id, phase: s.phase, completeControls: true,
    labels: 'classic', motion: 'steering', modes: definition.modes, hint: definition.instructions[mode],
    faceLabels: {'face.south': 'BOOST', 'face.east': 'BRAKE', 'face.west': 'DRIFT', 'face.north': 'RESET'},
    captions: {'stick.left': 'Steer', 'trigger.right': 'Gas', 'trigger.left': 'Brake, then reverse', 'face.south': 'Nitro boost', 'face.east': 'Brake, then reverse',
      'face.west': 'Drift', 'face.north': 'Back to the road', 'shoulder.left': 'Gear down', 'shoulder.right': 'Gear up', 'dpad.up': 'Gas', 'dpad.down': 'Brake',
      'menu.select': 'Change view', 'menu.start': 'Menu'},
    ...(wheel ? {cockpit: COCKPIT} : {}), ...menuFields(p, carMenu(p)),
    instruments: {lcd, rpm: round(p.rpm, 3), shift: p.rpm > .9 && p.gear < 5 && p.speed > 0, ...(wheel ? {charge: {'face.south': ringLevel(p.nitro)}} : {})}};
}
export function connect(host, game, options) {return connectDemo(host, game, {definition, step, event, view}, options);}
// Hosts that run createScene already have the complete frame and pass it through the fx hook.
export function render(ctx, state, options = {}) {
  if (options.fx?.draw) {options.fx.draw('top', ctx); return;}
  renderCar(ctx, state, options);
}
