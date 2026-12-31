// PLANE DEMO: a little propeller plane over hills, a river and clouds, with an endless trail of
// rings to fly through. Made for the flight mode (tilt to fly, lever for speed) and fully
// playable on a gamepad or keyboard.
//
// Assisted, so clumsy hands still fly well: the plane levels itself when the phone is held
// still, pulls up before the ground or a rock, and is drawn gently into a ring it is already
// heading for. Full tilt held a moment rolls (sideways) or loops (pulled back); the game names
// each stunt. The first ring waits inside a cloud right ahead, so the first seconds already
// have a dive through a cloud and a ring.
//
// World: x east, y up, z north; yaw 0 faces +z, and yaw grows toward +x (screen left from the
// chase camera). Local +Z is the nose, +Y the canopy, +X the wing on screen left. All state is
// plain JSON; module caches only hold data derived from the seed.
import {phoneCue, press, clamp} from './common.mjs';
import {approach, createDemo, initialVehicle, demoInput, demoEvent, connectDemo, demoMode, round, vehicleContacts} from './demo-common.mjs';
import {resolveScenery, flightSurface, chunkObjects, rockShape, chunkSize, riverX} from './demo-world.mjs';
import {rotate, yawAttitude, turn, slerp, attitudeAngles, eulerAttitude} from './demo-flight.mjs';
import {closeMenu, menuFields, menuLines} from './pause-menu.mjs';
import {renderPlane} from './plane-scene.mjs';

export const definition = {
  id: 'plane-demo', name: 'Plane Demo', genre: 'Flight test', players: '1', minPlayers: 1, maxPlayers: 1,
  description: 'Fly a little propeller plane through rings over hills, a river and clouds. Tilt to turn and climb; tilt all the way to roll or loop. The plane levels itself and pulls up before the ground.',
  privateView: 'gamepad', renderer: 'plane-3d', duration: 0, modes: ['flight', 'gamepad'],
  features: ['tilt', 'lcd', 'attitude', 'rumble', 'sound'],
  controls: {roll: 'stick.left.x', pitch: 'stick.left.y', throttle: ['stick.right.y', 'trigger.right'],
    fire: 'face.south', brake: ['face.east', 'trigger.left'], level: ['face.west', 'stick.left.press'], boost: 'face.north',
    stunt: ['shoulder.left', 'shoulder.right'], camera: ['menu.select', 'stick.right.press'], menu: 'menu.start'},
  instructions: {
    flight: 'Tilt to fly through the rings: pull the top of the phone toward you to climb, push it away to dive. Tilt all the way to roll, pull all the way back to loop. The lever sets your speed. START opens the menu.',
    gamepad: 'Left stick flies through the rings: up dives, down climbs. Pull it all the way back to loop; L or R rolls. R2 sets your speed. START opens the menu.',
    keyboard: 'Arrow keys fly through the rings: up dives, down climbs. Tap an arrow twice to roll, or the down arrow twice to loop. E sets your speed. Enter opens the menu.'
  },
  // The same, one control to a line.
  help: {
    flight: [['Tilt', 'Turn, climb and dive'], ['Full tilt', 'Roll or loop'], ['Lever', 'Speed'], ['BOOST', 'Full power'], ['FIRE', 'Fireworks'], ['STEADY', 'Level the wings'], ['START', 'Menu']],
    gamepad: [['Left stick', 'Turn, climb and dive'], ['R2', 'Speed'], ['L2 or BRAKE', 'Slow down'], ['BOOST', 'Full power'], ['L or R', 'Roll'], ['FIRE', 'Fireworks'], ['STEADY', 'Level the wings'], ['START', 'Menu']],
    keyboard: [['Arrow keys', 'Turn, climb and dive'], ['Arrow twice', 'Roll or loop'], ['E', 'Speed'], ['Y', 'Full power'], ['Shift', 'Slow down'], ['Space', 'Fireworks'], ['X', 'Level the wings'], ['Enter', 'Menu']]
  }
};
// The Flight controller this game asks for: BOOST by the throttle, FIRE and STEADY under the other thumb. The
// lever slows the plane, so there is no brake key beside it.
const COCKPIT = Object.freeze({left: {button: 'face.north', label: 'BOOST', look: 'boost'},
  right: [{button: 'face.south', label: 'FIRE', look: 'fire'}, {button: 'face.west', label: 'STEADY'}]});
/** The START menu. */
export const planeMenu = p => [
  {id: 'resume', label: 'RESUME', help: 'Fly on.'},
  {id: 'view', label: 'CHANGE VIEW', value: p.camera ? 'FAR' : 'NEAR', help: 'How far back you watch from.'},
];
const MENU = {rows: planeMenu, choose(g, row, input) {
  const p = g.public.vehicle;
  if (row === 'view') p.camera = (p.camera + 1) % 2; else closeMenu(p, input);
}};

const DEG = Math.PI / 180;
const BANK_MAX = 65 * DEG, CLIMB_MAX = 38 * DEG, DIVE_MAX = 42 * DEG;
// Full tilt held this long rolls or loops. Ordinary steering stays well inside it.
const EDGE = .92, HOLD = .25, DOUBLE_TAP = .35;
const ROLL_RATE = 4.2, LOOP_RATE = 2.15, TURN = 1.05;
const BASE_SPEED = 38, SPEED_RANGE = 34, BOOST_SPEED = 84, MIN_SPEED = 27, MAX_SPEED = 100;
// The ground assist keeps this much air under the plane, rocks included.
const CLEAR = 26, LOOK_AHEAD = [.35, .7, 1.1, 1.6, 2.2, 2.9, 3.7], LOOP_FLOOR = 45;
export const RING = Object.freeze({radius: 12, pass: 15, magnet: 230, cone: 32 * DEG, funnel: 42});
// The clean line, an optional skill goal on top of the rings. The funnel pulls every pass to the
// middle and the ring magnet turns the nose to the centre, so neither the pass nor the heading can
// tell a good line from a lucky one. The plane's place can: each ring faces along the straight line
// from the ring before it, and a pilot on that line as the plane enters the funnel (about a second
// out) flew it, not the assist. Within the small inner circle's radius of the line is a clean pass;
// clean passes in a row multiply (x1 to x5), and flying them fast (full throttle or BOOST) doubles
// them. Any other pass still counts as a ring but ends the chain. Nothing about flying changes, and
// ignoring it costs nothing.
export const LINE = Object.freeze({clean: 5, chainMax: 5, points: 100, edge: 25, fast: 70});
const START = (() => {
  const z = -60, x = riverX(z) + 30;
  const heading = Math.atan(150 / 740 * Math.cos(z / 740) + 45 / 310 * Math.cos(z / 310));
  return {x, y: 150, z, yaw: heading};
})();
// Hints teach one thing at a time, in this order, and each gives way after a while.
const TIPS = ['ring', 'turn', 'line', 'loop', 'roll', 'boost', 'fire'];
const TIP_SECONDS = 8;

export function create(players, seed = 1) {
  const g = createDemo(definition, players, seed), source = players[0].source;
  const mode = source === 'keyboard' || players[0].id === 'keyboard' ? 'keyboard' : source === 'gamepad' ? 'gamepad' : 'flight';
  g.public.vehicle = {...initialVehicle(players[0].id, source), mode,
    x: START.x, y: START.y, z: START.z, yaw: START.yaw, roll: 0, pitch: 0,
    attitude: yawAttitude(START.yaw), attitudeAt: 0, angularVelocity: [0, 0, 0], turnRate: 0,
    velocity: [Math.sin(START.yaw) * 46, 0, Math.cos(START.yaw) * 46], bounce: [0, 0, 0], recovery: 0, tumble: [0, 0, 0], flares: [],
    speed: 46, throttle: 0, brake: 0, boosting: false, propeller: 0, aileron: 0, elevator: 0, rudder: 0, flare: 0, flareId: 0};
  migrate(g, g.public.vehicle);
  return g;
}

// Saved trips from earlier versions lack the ring course and assist state.
function migrate(g, p) {
  p.attitude ??= eulerAttitude(p.yaw, p.pitch, p.roll); p.angularVelocity ??= [0, 0, 0];
  p.bounce ??= [0, 0, 0]; p.recovery ??= 0; p.tumble ??= [0, 0, 0]; p.flares ??= [];
  p.velocity ??= [0, 0, 0]; p.turnRate ??= 0; p.boosting ??= false;
  p.hold ??= {x: 0, y: 0}; p.stunt ??= null; p.taps ??= {};
  p.tricks ??= {loops: 0, rolls: 0, pitch: 0, roll: 0, pitchQuiet: 0, rollQuiet: 0};
  p.assist ??= {ground: 0, ring: 0};
  p.ringBoost ??= 0; p.rescue ??= 0; p.event ??= null; p.eventId ??= 0;
  p.tip ??= {index: 0, since: g.public.time || 0, done: {}};
  p.line ??= initialLine();
  if (!p.rings) {
    p.rings = {list: [], passed: 0, streak: 0, best: 0, missed: 0, id: 0, since: g.public.time || 0};
    reroute(g, p, true);
  }
}

// ---------------------------------------------------------------------------------------
// The world the assists can see: the ground, the river and the rocks.
const rockCache = new Map();
function rocksIn(seed, cx, cz) {
  const key = `${seed}/${cx}/${cz}`;
  let list = rockCache.get(key);
  if (!list) {
    list = chunkObjects(cx, cz, seed, 'plane').filter(o => o.type === 'rock').map(o => {
      const shape = rockShape(o, seed, 'plane');
      return {x: shape.center[0], z: shape.center[2], r: Math.max(shape.axes[0], shape.axes[2]), top: shape.center[1] + shape.axes[1]};
    });
    rockCache.set(key, list);
    if (rockCache.size > 96) rockCache.delete(rockCache.keys().next().value);
  }
  return list;
}
/** The highest solid point at (x, z): ground or water, or the top of a rock over it. */
export function obstacleTop(seed, x, z) {
  let top = flightSurface(x, z, seed).height;
  const size = chunkSize('plane'), cx = Math.floor(x / size), cz = Math.floor(z / size);
  const fx = x / size - cx, fz = z / size - cz, edge = 48 / size;
  for (let dz = -1; dz <= 1; dz++) for (let dx = -1; dx <= 1; dx++) {
    if (dx && (dx < 0 ? fx > edge : fx < 1 - edge)) continue;
    if (dz && (dz < 0 ? fz > edge : fz < 1 - edge)) continue;
    for (const r of rocksIn(seed, cx + dx, cz + dz)) if (Math.abs(x - r.x) < r.r + 6 && Math.abs(z - r.z) < r.r + 6 && Math.hypot(x - r.x, z - r.z) < r.r + 6) top = Math.max(top, r.top);
  }
  return top;
}
/** The climb angle the plane needs now to keep CLEAR above everything on its path. The path
 *  bends with the current turn, so a banked plane looks where it is going, not straight on. */
function groundNeed(seed, p, f) {
  const length = Math.hypot(f[0], f[2]), speed = Math.max(32, p.speed);
  const heading = length > .2 ? Math.atan2(f[0], f[2]) : p.yaw;
  let need = -Math.PI / 2;
  for (const t of LOOK_AHEAD) {
    const d = speed * t, bend = heading + (p.turnRate || 0) * t * .5, sx = Math.sin(bend), cz = Math.cos(bend);
    // A swath as wide as the wings and a little more, not a single line.
    let top = 0;
    for (const side of [0, -16, 16]) top = Math.max(top, obstacleTop(seed, p.x + sx * d + cz * side, p.z + cz * d - sx * side));
    need = Math.max(need, Math.atan2(top + CLEAR - p.y, d));
  }
  const floor = obstacleTop(seed, p.x, p.z);
  if (p.y < floor + CLEAR * .6) need = Math.max(need, .55);
  return {need, height: p.y - floor};
}

// ---------------------------------------------------------------------------------------
// The ring course. Three rings are always known: the one to fly through and two previews.
// Each new ring is a short hop on from the last, following the river valley loosely and
// keeping plenty of air above the hills and rocks under its whole approach.
function placeRing(g, from, heading, kind = 'next') {
  const s = g.public, rng = g.rng, seed = s.seed, id = s.vehicle.rings.id + 1, start = kind === 'start';
  const distance = start ? 150 : kind === 'fresh' ? 210 : 225 + rng() * 80;
  // Right after the start, and on a fresh course, the rings sit nearly straight ahead at the same
  // height, so steering left and right is all a new pilot needs. Later ones wander more.
  const reach = start ? 0 : kind === 'fresh' ? .2 : Math.min(1, .25 + (id - 2) * .3);
  const wander = (start ? 0 : rng() - .5) * .9 * reach, chosen = start ? 0 : 50 + rng() * 75;
  const fromHeight = from.y - obstacleTop(seed, from.x, from.z);
  const height = clamp(fromHeight + (chosen - fromHeight) * reach, 50, 160);
  // Lean toward the river ahead, so the course stays in the valley's open air.
  const ahead = from.z + Math.cos(heading) * 420, toRiver = Math.atan2(riverX(ahead) - from.x, ahead - from.z);
  const lean = clamp(Math.atan2(Math.sin(toRiver - heading), Math.cos(toRiver - heading)) * .45, -.35, .35) * reach;
  let best = null;
  for (const offset of [0, .35, -.35, .7, -.7]) {
    const h = heading + wander + lean + offset, x = from.x + Math.sin(h) * distance, z = from.z + Math.cos(h) * distance;
    let path = 0;
    for (let k = 1; k <= 8; k++) {
      const t = k / 8;
      path = Math.max(path, obstacleTop(seed, from.x + (x - from.x) * t, from.z + (z - from.z) * t) + 32);
    }
    for (const [ox, oz] of [[RING.radius, 0], [-RING.radius, 0], [0, RING.radius], [0, -RING.radius]]) path = Math.max(path, obstacleTop(seed, x + ox, z + oz) + RING.radius + 14);
    // From high up the course comes down in gentle steps rather than one steep dive.
    const y = Math.max(start ? from.y - 14 : obstacleTop(seed, x, z) + height, path, from.y - distance * .3);
    // Prefer the candidate with the gentlest climb or dive from the last ring.
    const slope = Math.abs(y - from.y) / distance;
    if (!best || slope < best.slope - .02) best = {x, y, z, h, slope};
    if (slope < .3) break;
  }
  const y = Math.min(best.y, 560), dx = best.x - from.x, dy = y - from.y, dz = best.z - from.z, n = Math.hypot(dx, dy, dz) || 1;
  s.vehicle.rings.id = id;
  // Every fourth ring, starting with the first, sits in a bank of cloud.
  return {id, x: round(best.x, 2), y: round(y, 2), z: round(best.z, 2),
    dx: round(dx / n, 4), dy: round(dy / n, 4), dz: round(dz / n, 4), heading: round(best.h, 4), cloud: id % 4 === 1};
}
function extendCourse(g, p) {
  while (p.rings.list.length < 3) {
    const last = p.rings.list.at(-1);
    p.rings.list.push(placeRing(g, last, last.heading));
  }
}
// A missed ring is never chased: a fresh course starts just ahead of the plane.
function reroute(g, p, first = false) {
  // Straight up or down, the velocity has no useful heading; the attitude's yaw still has one.
  const level = Math.hypot(p.velocity[0], p.velocity[2]) > 8, heading = !first && level ? Math.atan2(p.velocity[0], p.velocity[2]) : p.yaw;
  const from = {x: p.x, y: first ? p.y : Math.max(p.y, obstacleTop(g.public.seed, p.x, p.z) + 45), z: p.z};
  p.rings.list = [placeRing(g, from, Number.isFinite(heading) ? heading : 0, first ? 'start' : 'fresh')];
  p.rings.since = g.public.time;
  extendCourse(g, p);
}

function announce(g, p, kind, n = 0, extra = {}) {
  p.eventId++;
  p.event = {id: p.eventId, kind, at: round(g.public.time, 3), n, ...extra};
}
export const initialLine = () => ({chain: 0, score: 0, bestChain: 0, clean: 0, edge: 0, aim: null, entry: null, ringId: null});
export const linePoints = (chain, fast) => LINE.points * Math.min(LINE.chainMax, Math.max(1, chain)) * (fast ? 2 : 1);
// How far the plane is from the ring's line (the straight line through its centre, along which it
// faces). Read after each move and before the funnel's pull, so it is the pilot's place, never the
// assist's. `aim` is live while the ring is near; `entry` is the reading as the funnel begins.
function trackLine(p, ring) {
  const line = p.line;
  if (line.ringId !== ring.id) {line.ringId = ring.id; line.entry = null; line.aim = null;}
  const ox = p.x - ring.x, oy = p.y - ring.y, oz = p.z - ring.z, along = ox * ring.dx + oy * ring.dy + oz * ring.dz;
  const closing = p.velocity[0] * ring.dx + p.velocity[1] * ring.dy + p.velocity[2] * ring.dz;
  if (along >= 0) return;
  if (along >= -RING.funnel) {line.aim = line.entry; return;}
  if (closing < 1 || -along > RING.magnet) {line.aim = null; return;}
  line.aim = round(Math.hypot(ox - ring.dx * along, oy - ring.dy * along, oz - ring.dz * along), 2);
  // The last reading before the funnel is the one that counts.
  line.entry = line.aim;
}

// Ring 0 crossing within a substep: pass, miss, or still on the way.
function ringCheck(g, p, from) {
  const ring = p.rings.list[0], s = g.public;
  if (!ring) return;
  const before = (from[0] - ring.x) * ring.dx + (from[1] - ring.y) * ring.dy + (from[2] - ring.z) * ring.dz;
  const after = (p.x - ring.x) * ring.dx + (p.y - ring.y) * ring.dy + (p.z - ring.z) * ring.dz;
  let result = null, crossed = null;
  if (before < 0 && after >= 0) {
    const t = before / (before - after);
    const off = Math.hypot(from[0] + (p.x - from[0]) * t - ring.x, from[1] + (p.y - from[1]) * t - ring.y, from[2] + (p.z - from[2]) * t - ring.z);
    result = off <= RING.pass ? 'pass' : 'miss';
    crossed = off;
  } else {
    // Flying off elsewhere: a ring left far behind gives way to new ones ahead. A fresh ring gets
    // a few seconds first, so a loop or a climb never throws it away at once.
    const away = (ring.x - p.x) * p.velocity[0] + (ring.y - p.y) * p.velocity[1] + (ring.z - p.z) * p.velocity[2] < 0;
    if (s.time - p.rings.since > 4 && away && Math.hypot(ring.x - p.x, ring.y - p.y, ring.z - p.z) > 420 || s.time - p.rings.since > 30) result = 'miss';
  }
  if (!result) return;
  if (result === 'pass') {
    const line = p.line, entry = line.ringId === ring.id ? line.entry : null, clean = entry !== null && entry <= LINE.clean, fast = clean && p.speed >= LINE.fast;
    const lost = clean ? 0 : line.chain;
    if (clean) {line.chain++; line.clean++;} else {line.chain = 0; line.edge++;}
    const points = clean ? linePoints(line.chain, fast) : LINE.edge;
    line.score += points; line.bestChain = Math.max(line.bestChain, line.chain);
    if (clean) p.tip.done.line = true;
    p.rings.passed++; p.rings.streak++; p.rings.best = Math.max(p.rings.best, p.rings.streak);
    p.ringBoost = 1.6; p.speed = Math.min(MAX_SPEED, p.speed + 10);
    announce(g, p, 'ring', p.rings.passed, {clean, fast, points, chain: Math.min(LINE.chainMax, line.chain), lost, line: entry === null ? null : round(entry, 1), off: round(crossed, 1)});
    // Every ring sounds the same pickup; a clean one rumbles harder and longer, rising with the chain.
    phoneCue(g, p.id, 'game.pickup', {low: clean ? .4 : .25, high: .55 + Math.min(.3, (clean ? line.chain * 2 : p.rings.streak) * .03), durationMs: clean ? 130 : 90});
    p.rings.list.shift(); p.rings.since = s.time; extendCourse(g, p);
  } else {
    p.rings.missed++; p.rings.streak = 0;
    const lost = p.line.chain; p.line.chain = 0;
    announce(g, p, 'miss', 0, {lost});
    reroute(g, p);
  }
}

// ---------------------------------------------------------------------------------------
const PROBES = [[0,0,1,.65],[0,.3,-2.5,.5],[-1.25,-.98,.5,.3],[1.25,-.98,.5,.3],
  ...[-4.85,-3.1,-1.6,1.6,3.1,4.85].map(x=>[x,.15,.2,.65])];
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
function flareStep(g, dt) {
  const p = g.public.vehicle;
  for (const f of p.flares) {
    f.age += dt;
    if (f.active) {
      f.velocity[1] -= 9.81 * dt;
      f.x += f.velocity[0] * dt; f.y += f.velocity[1] * dt; f.z += f.velocity[2] * dt;
      if (f.y <= flightSurface(f.x, f.z, g.public.seed).height) f.active = false;
      // Fireworks: each flare bursts into sparks a second after launch.
      else if (f.age >= 1.25) {f.active = false; f.burst = [round(f.x, 2), round(f.y, 2), round(f.z, 2), round(f.age, 3)];}
    }
    if (f.active && f.age - f.trailAt >= .05) {
      f.trailAt = f.age; f.trail.push([f.x, f.y, f.z, f.age]); if (f.trail.length > 16) f.trail.shift();
    }
  }
  p.flares = p.flares.filter(f => f.age < 4.5 && (f.active || f.age - f.trailAt < 1.1 || f.burst && f.age - f.burst[3] < 1.6));
}
function launch(g) {
  const p = g.public.vehicle, aim = rotate(p.attitude, [0, .42, 1]), muzzle = rotate(p.attitude, [0, -.12, 3]);
  const length = Math.hypot(...aim);
  p.flare = 1.5; p.flareId++;
  // Fireworks climb away above the nose and burst over the flight path, where they can be seen.
  const f = {id: p.flareId, x: p.x + muzzle[0], y: p.y + muzzle[1], z: p.z + muzzle[2],
    velocity: aim.map((v, i) => v / length * 72 + p.velocity[i]), age: 0, trailAt: 0, trail: [], active: true, burst: null};
  f.trail.push([f.x, f.y, f.z, 0]); p.flares.push(f); if (p.flares.length > 8) p.flares.shift();
  phoneCue(g, p.id, 'game.charge', {low: .78, high: .92, durationMs: 160});
  p.tip.done.fire = true;
}

// Stunts are recognised from the plane's own rotation, however they were flown.
function tricks(g, p, h) {
  const t = p.tricks, pitchUp = -p.angularVelocity[0], roll = p.angularVelocity[2];
  if (pitchUp > .6) {t.pitch += pitchUp * h; t.pitchQuiet = 0;} else if ((t.pitchQuiet += h) > .6) t.pitch = 0;
  if (Math.abs(roll) > 1.2 && (t.roll === 0 || Math.sign(roll) === Math.sign(t.roll))) {t.roll += roll * h; t.rollQuiet = 0;}
  else if ((t.rollQuiet += h) > .45 || Math.sign(roll) !== Math.sign(t.roll) && Math.abs(roll) > 1.2) t.roll = 0;
  if (t.pitch >= Math.PI * 2 * .93) {
    t.pitch = 0; t.loops++; p.tip.done.loop = true; announce(g, p, 'loop', t.loops);
    phoneCue(g, p.id, 'game.unlock', {low: .3, high: .7, durationMs: 140});
  }
  if (Math.abs(t.roll) >= Math.PI * 2 * .93) {
    t.roll = 0; t.rolls++; p.tip.done.roll = true; announce(g, p, 'roll', t.rolls);
    phoneCue(g, p.id, 'game.unlock', {low: .2, high: .6, durationMs: 110});
  }
}

function nextTip(g, p) {
  const tip = p.tip, s = g.public;
  if (p.rings.passed >= 1) tip.done.ring = true;
  if (p.rings.passed >= 3) tip.done.turn = true;
  while (tip.index < TIPS.length && tip.done[TIPS[tip.index]]) {tip.index++; tip.since = s.time;}
  // Give way after a while: a hint never nags.
  if (tip.index < TIPS.length && TIPS[tip.index] !== 'ring' && s.time - tip.since > TIP_SECONDS) {tip.index++; tip.since = s.time;}
}
export const currentTip = p => p.tip && p.tip.index < TIPS.length ? TIPS[p.tip.index] : null;

export function step(g, inputs, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  dt = Math.min(dt, .1);
  const {p, input, buttons, edge, play} = demoInput(g, inputs, MENU), s = g.public;
  migrate(g, p);
  if (!play) return;
  const pad = p.mode === 'gamepad' || p.mode === 'keyboard';
  if (edge(8) || pad && edge(11)) p.camera = (p.camera + 1) % 2;
  // The analog stick and tilt fly in proportion. The D-pad and arrow keys are all-or-nothing, so
  // they fly at 80% and roll or loop on a double tap instead of a long hold.
  const digitalX = (buttons[15] || 0) - (buttons[14] || 0), digitalY = (buttons[13] || 0) - (buttons[12] || 0);
  const analogX = clamp(input.axes?.[0] || 0, -1, 1), analogY = clamp(input.axes?.[1] || 0, -1, 1);
  const level = press(input, 2) || pad && press(input, 10);
  // STEADY wins over everything, a stunt in progress included.
  if (level) p.stunt = null;
  let x = level ? 0 : clamp(analogX + digitalX * .8, -1, 1), y = level ? 0 : clamp(analogY + digitalY * .8, -1, 1);
  for (const [button, kind, dir] of [[14, 'roll', -1], [15, 'roll', 1], [13, 'loop', 1]]) if (edge(button)) {
    if (s.time - (p.taps[button] ?? -9) < DOUBLE_TAP) {p.stunt = {kind, dir, left: Math.PI * 2}; p.taps[button] = -9;}
    else p.taps[button] = round(s.time, 3);
  }
  if (p.mode === 'gamepad') for (const [button, dir] of [[4, -1], [5, 1]]) if (edge(button)) p.stunt = {kind: 'roll', dir, left: Math.PI * 2};
  const fire = edge(0);
  p.boosting = buttons[3] > .5;
  p.throttle = p.boosting ? 1 : p.input.throttle;
  p.brake = Math.max(buttons[1], buttons[6]);
  if (p.boosting) p.tip.done.boost = true;
  p.contact = null;
  const seed = s.seed;
  let groundAssist = 0, ringAssist = 0;
  for (let remaining = dt; remaining > 1e-8;) {
    const h = Math.min(remaining, 1 / 120); remaining -= h;
    p.flare = Math.max(0, p.flare - h); p.shake = approach(p.shake, 0, 5, h); p.ringBoost = Math.max(0, p.ringBoost - h);
    p.aileron = approach(p.aileron, x, 14, h); p.elevator = approach(p.elevator, y, 14, h); p.rudder = approach(p.rudder, x * .35, 8, h);
    const f = rotate(p.attitude, [0, 0, 1]), up = rotate(p.attitude, [0, 1, 0]), right = rotate(p.attitude, [1, 0, 0]);
    const climb = Math.asin(clamp(f[1], -1, 1)), bank = Math.atan2(right[1], up[1]);
    // Full deflection held for a moment rolls or loops; anything less flies to an attitude.
    p.hold.x = Math.abs(analogX) >= EDGE ? p.hold.x + h : 0;
    p.hold.y = analogY >= EDGE ? p.hold.y + h : 0;
    const {need, height} = groundNeed(seed, p, f);
    const rolling = p.hold.x >= HOLD ? Math.sign(analogX) : p.stunt?.kind === 'roll' ? p.stunt.dir : 0;
    let looping = p.hold.y >= HOLD || p.stunt?.kind === 'loop';
    if (looping && height < LOOP_FLOOR && climb < .5) {looping = false; if (p.stunt?.kind === 'loop') p.stunt = null;}
    let bankTarget = clamp(x / EDGE, -1, 1) * BANK_MAX;
    let climbTarget = y >= 0 ? clamp(y / EDGE, 0, 1) * CLIMB_MAX : clamp(y / EDGE, -1, 0) * DIVE_MAX;
    // Ground assist: never fly lower than the path ahead allows. When it has to work hard it
    // takes over like a real auto pull-up: wings level, no roll or loop, until the plane is
    // upright and climbing clear. It stays on for at least a second, so it never chatters.
    const inverted = Math.abs(bank) > 1.6;
    if (!p.rescue && height < 110 && (need > climb + .3 || inverted && height < 70 && need > climb - .15)) p.rescue = 1;
    if (p.rescue) {
      p.rescue = Math.max(0, p.rescue - h);
      if (!p.rescue && height < 150 && (Math.abs(bank) > .8 || need > climb + .1)) p.rescue = .1;
    }
    const emergency = p.rescue > 0;
    if (need > climbTarget) {groundAssist = Math.max(groundAssist, clamp((need - climbTarget) / .5, 0, 1)); climbTarget = need + .04;}
    if (emergency) {bankTarget = clamp(bankTarget, -.35, .35); looping = false; p.stunt = null; groundAssist = 1;}
    // Ring assist: a ring the plane is already heading for draws it in. Steering stays with the
    // pilot (the pull only adds), and while the nose points roughly at the ring the height is
    // taken care of, unless the pilot is clearly climbing or diving on purpose.
    let turnAssist = 0;
    const ring = p.rings.list[0];
    if (ring && !emergency) {
      const dx = ring.x - p.x, dy = ring.y - p.y, dz = ring.z - p.z, flat = Math.hypot(dx, dz), distance = Math.hypot(flat, dy);
      const heading = Math.atan2(f[0], f[2]), side = wrap(Math.atan2(dx, dz) - heading);
      if (dx * f[0] + dy * f[1] + dz * f[2] > 0 && distance < RING.magnet && Math.abs(side) < RING.cone) {
        const w = clamp((RING.magnet - distance) / (RING.magnet - 60), 0, 1) * Math.sqrt(1 - Math.abs(side) / RING.cone);
        turnAssist = clamp(side * 2.2, -.65, .65) * w;
        const own = clamp((Math.abs(y) - .3) / .5, 0, 1);
        climbTarget += (Math.max(need, Math.atan2(dy, flat)) - climbTarget) * .85 * w * (1 - own);
        ringAssist = Math.max(ringAssist, w);
      }
    }
    p.recovery = Math.max(0, p.recovery - h);
    if (level || p.recovery > 0 && p.recovery < 1.05) {
      const pitchUp = !level && p.recovery > 0 ? .1 : Math.max(0, need) * (level ? 1 : 0);
      const target = eulerAttitude(p.yaw, Math.min(pitchUp, .5), 0);
      p.attitude = slerp(p.attitude, target, 1 - Math.exp(-8 * h)); p.angularVelocity = [0, 0, 0]; p.turnRate = 0;
    } else {
      let rollRate, pitchRate;
      if (rolling && !emergency) rollRate = rolling * ROLL_RATE;
      // A loop stays a clean loop: the wings are not levelled while the nose goes over the top.
      else if (looping) rollRate = 0;
      else rollRate = clamp(wrap(bankTarget - bank) * 4, -3.6, 3.6);
      const lift = Math.cos(bank);
      if (looping) pitchRate = LOOP_RATE;
      else if (Math.abs(lift) >= .25) pitchRate = clamp((climbTarget - climb) * 3.2 / lift, -1.8, 1.8);
      // On a vertical wing a pull tightens the turn, as on a real stick.
      else pitchRate = Math.max(0, y) * 1.4;
      const tumble = p.recovery > 1.05 ? p.tumble : [0, 0, 0];
      const rudder = p.mode === 'gamepad' ? clamp(input.axes?.[2] || 0, -1, 1) * -.5 : 0;
      const wanted = [-pitchRate + tumble[0], rudder + tumble[1], rollRate + tumble[2]];
      p.angularVelocity = p.angularVelocity.map((v, i) => approach(v, wanted[i], 10, h));
      p.turnRate = -right[1] * TURN + turnAssist;
      p.attitude = turn(p.attitude, p.angularVelocity, h, p.turnRate);
    }
    // Stunts flown by a key finish after one full turn.
    if (p.stunt) {
      p.stunt.left -= Math.abs(p.stunt.kind === 'roll' ? p.angularVelocity[2] : p.angularVelocity[0]) * h;
      if (p.stunt.left <= 0) p.stunt = null;
    }
    Object.assign(p, attitudeAngles(p.attitude, p.yaw));
    const nose = rotate(p.attitude, [0, 0, 1]);
    const target = (p.boosting ? BOOST_SPEED : BASE_SPEED + p.throttle * SPEED_RANGE) * (1 - p.brake * .35);
    // Climbing trades speed for height and diving gives it back; a loop slows over the top.
    p.speed = clamp(approach(p.speed, target, p.ringBoost > 0 ? .4 : 1.1, h) - 9.81 * .6 * nose[1] * h, MIN_SPEED, MAX_SPEED);
    p.bounce = p.bounce.map(v => v * Math.exp(-4 * h)); p.velocity = nose.map((v, i) => v * p.speed + p.bounce[i]);
    const from = [p.x, p.y, p.z];
    p.x += p.velocity[0] * h; p.y += p.velocity[1] * h; p.z += p.velocity[2] * h;
    if (ring) trackLine(p, ring);
    // The last stretch before a ring funnels the plane onto it.
    if (ring && !emergency) {
      const ox = p.x - ring.x, oy = p.y - ring.y, oz = p.z - ring.z, along = ox * ring.dx + oy * ring.dy + oz * ring.dz;
      if (along < 0 && along > -RING.funnel) {
        const px = ox - ring.dx * along, py = oy - ring.dy * along, pz = oz - ring.dz * along, off = Math.hypot(px, py, pz);
        if (off > .01 && off < RING.pass + 10) {
          const pull = Math.min(off, 8 * h, off * 3 * h) / off;
          p.x -= px * pull; p.y -= py * pull; p.z -= pz * pull;
        }
      }
    }
    const probes = PROBES.map(([x, y, z, r]) => [...rotate(p.attitude, [x, y, z]), r]);
    const contacts = resolveScenery(g, 'plane', probes, p.velocity);
    if (contacts.length) {
      const hardest = Math.max(...contacts.map(c => c.speed));
      p.speed *= 1 - Math.min(.45, hardest / 120);
      p.bounce = p.velocity.map((v, i) => v - nose[i] * p.speed);
      vehicleContacts(g, contacts);
      if (hardest > 14 && p.recovery === 0) {p.recovery = 1.65; p.tumble = [2.4, 1.3, (contacts[0].normal[0] >= 0 ? 1 : -1) * 4]; p.stunt = null;}
    }
    ringCheck(g, p, from);
    tricks(g, p, h);
    flareStep(g, h); s.time += h; p.attitudeAt = s.time;
  }
  p.assist = {ground: round(groundAssist, 2), ring: round(ringAssist, 2)};
  if (fire) launch(g);
  nextTip(g, p);
  p.propeller = (p.propeller + dt * (28 + p.throttle * 83)) % (Math.PI * 2); g.revision++;
}
export const event = demoEvent;

// ---------------------------------------------------------------------------------------
// The phone: three LCD lines, the plane's real attitude and the keys named as they read.
function direction(p) {
  const ring = p.rings?.list?.[0];
  if (!ring) return '';
  const dx = ring.x - p.x, dy = ring.y - p.y, dz = ring.z - p.z;
  const side = Math.atan2(Math.sin(Math.atan2(dx, dz) - p.yaw), Math.cos(Math.atan2(dx, dz) - p.yaw));
  if (Math.abs(side) > 2.2) return 'RING BEHIND';
  if (side > .35) return 'RING LEFT';
  if (side < -.35) return 'RING RIGHT';
  const rise = Math.atan2(dy, Math.hypot(dx, dz)) - p.pitch;
  if (p.line?.aim !== null && p.line?.aim !== undefined && p.line.aim <= LINE.clean) return 'LINED UP: CLEAN';
  return rise > .3 ? 'RING ABOVE' : rise < -.3 ? 'RING BELOW' : 'RING AHEAD';
}
const EVENT_LCD = {ring: e => e.clean ? `CLEAN X${e.chain} +${e.points}` : e.points ? `RING ${e.n} +${e.points}` : `RING ${e.n}!`, miss: () => 'NEW RINGS AHEAD', loop: () => 'LOOP!', roll: () => 'ROLL!'};
export function planeStatus(p) {
  const mode = demoMode(p, 'plane');
  if (!p.connected) return {state: 'disconnected', tv: `Reconnect your ${mode === 'flight' ? 'phone' : 'controller'} to keep flying.`, lcd: ['RECONNECT TO PLAY', '']};
  if (mode === 'keyboard') return {state: 'keyboard', tv: 'Arrow keys fly. Tap one twice to roll or loop.', lcd: ['KEYBOARD', '']};
  if (mode === 'gamepad') return {state: 'gamepad', tv: 'Left stick flies. L or R rolls.', lcd: ['GAMEPAD', '']};
  const tilt = p.motion?.tilt;
  if (tilt === 'on' && p.motion.receiving) return {state: 'tilt', tv: 'Tilt is on.', lcd: ['TILT ON', '']};
  if (tilt === 'on') return {state: 'waiting', tv: 'Tilt is on. Move your phone a little.', lcd: ['NO MOTION READINGS', 'MOVE YOUR PHONE']};
  if (tilt === 'denied') return {state: 'denied', tv: 'Allow motion in your browser and turn on tilt in MENU, or drag the dial.', lcd: ['ALLOW MOTION', 'TURN ON TILT IN MENU']};
  if (tilt === 'unavailable') return {state: 'drag', tv: 'Drag the dial on your phone to fly.', lcd: ['DRAG TO FLY', 'TILT NEEDS SENSORS']};
  if (tilt === 'needs-permission') return {state: 'off', tv: 'Tap the dial to allow tilt, or drag it to fly.', lcd: ['TILT OFF', 'TAP THE DIAL']};
  return {state: 'off', tv: 'Drag the dial to fly, or turn on tilt in MENU.', lcd: ['TILT OFF', 'DRAG THE DIAL']};
}
export function view(g, id) {
  const p = g.public.vehicle, status = planeStatus(p), mode = demoMode(p, 'plane');
  const recent = p.event && g.public.time - p.event.at < 1.6 ? EVENT_LCD[p.event.kind]?.(p.event) : null;
  const rings = p.rings?.passed || 0;
  let lcd;
  if (['tilt', 'keyboard', 'gamepad'].includes(status.state)) lcd = [p.rings?.streak > 1 ? `${status.lcd[0].padEnd(9)} STREAK ${p.rings.streak}` : status.lcd[0], recent || (p.assist?.ground > .5 ? 'PULLING UP' : direction(p))];
  else lcd = status.lcd;
  return {kind: 'gamepad', title: definition.name, playerId: id, phase: g.public.phase, completeControls: true,
    labels: 'classic', motion: 'flight', modes: definition.modes, hint: definition.instructions[mode],
    faceLabels: {'face.south': 'FIRE', 'face.east': 'BRAKE', 'face.west': 'STEADY', 'face.north': 'BOOST'},
    captions: {'stick.left': 'Fly', 'stick.right': 'Speed', 'trigger.right': 'Speed', 'trigger.left': 'Brake', 'shoulder.left': 'Roll left', 'shoulder.right': 'Roll right',
      'stick.left.press': 'Level', 'stick.right.press': 'View', 'face.south': 'Fireworks', 'face.east': 'Brake', 'face.west': 'Steady', 'face.north': 'Boost', 'menu.select': 'View', 'menu.start': 'Menu'},
    ...(mode === 'flight' ? {cockpit: COCKPIT} : {}), ...menuFields(p, planeMenu(p)),
    instruments: {lcd: p.menu ? menuLines(p, planeMenu(p)) : [`${Math.round(p.speed * 3.6)} KM/H  RINGS ${rings}`.slice(0, 20), ...lcd.map(line => line.slice(0, 20))],
      attitude: {roll: round(p.roll * 180 / Math.PI), pitch: round(p.pitch * 180 / Math.PI)}, stall: false}};
}
export function connect(host, game, options) {return connectDemo(host, game, {definition, step, event, view}, options);}
// A host that composes the scene's own frame (it passes fx.draw, as controller.plus/play does)
// gets that frame drawn, not a second WebGL render of the same moment, as in Rally Court.
export function render(ctx, state, options = {}) {
  if (options.fx?.draw) {options.fx.draw('top', ctx); return;}
  renderPlane(ctx, state, options);
}
