// The optional skill goals in the four demo games, played through each game's own step() with
// real controller frames (sticks, arrow keys and buttons), seeded so every run replays exactly.
// The players are scripted: they only see what a person sees (where the ring, gate, arch or lit
// target is) and only press what a person presses.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as plane from '../examples/games/plane-demo.mjs';
import * as car from '../examples/games/car-demo.mjs';
import * as pad from '../examples/games/gamepad-demo.mjs';
import * as racket from '../examples/games/racket.mjs';
import {LINE, RING} from '../examples/games/plane-demo.mjs';
import {GATES, nextGate, gate} from '../examples/games/car-gates.mjs';
import {roadU, roadHeading, ROAD} from '../examples/games/car-drive.mjs';
import {COURT, GRAVITY, wallShot} from '../examples/games/racket-assist.mjs';
import {playSeason} from '../testing/racket-season.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {restoreGame} from '../examples/games/index.mjs';

const json = g => JSON.parse(JSON.stringify(g));
const frame = (axes = [0, 0, 0, 0], buttons = []) => {const i = NEUTRAL(); i.axes = [...axes]; for (const b of buttons) i.buttons[b] = 1; return i;};
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));

// ------------------------------------------------------------------------------------------
// Plane: a clean line through each ring.
function flyPlane({seed = 3, seconds = 60, pilot = 'idle', boost = false} = {}) {
  const g = plane.create([{id: 'k', name: 'Pilot', source: 'gamepad'}], seed), p = g.public.vehicle, passes = [];
  let lastEvent = 0;
  for (let i = 0; i < seconds * 30; i++) {
    const r = p.rings.list[0], axes = [0, 0, 0, 0];
    // A steering pilot turns the stick toward the ring, the way the TV arrow points.
    if (pilot === 'steer' && r) axes[0] = Math.max(-1, Math.min(1, -wrap(Math.atan2(r.x - p.x, r.z - p.z) - p.yaw) * 3));
    plane.step(g, {k: frame(axes, boost ? [3] : [])}, 1 / 30);
    validateInstruments(plane.view(g, 'k').instruments);
    if (p.event && p.event.id !== lastEvent) {lastEvent = p.event.id; if (['ring', 'miss'].includes(p.event.kind)) passes.push({...p.event});}
  }
  return {g, p, passes};
}

test('Plane: steering earns clean passes that hands-off flying mostly does not, and free roam stays free', () => {
  const idle = flyPlane(), steer = flyPlane({pilot: 'steer'});
  const clean = run => run.passes.filter(e => e.clean).length;
  assert.ok(clean(steer) >= clean(idle) + 3, `steering ${clean(steer)} clean vs hands-off ${clean(idle)}`);
  assert.ok(steer.p.line.score > idle.p.line.score * 2, `${steer.p.line.score} vs ${idle.p.line.score}`);
  assert.ok(steer.p.line.bestChain >= 3, `a chain of ${steer.p.line.bestChain}`);
  for (const run of [idle, steer]) {
    const s = run.g.public;
    assert.equal(s.phase, 'play'); assert.equal(s.result, null); assert.equal(s.players[0].score, undefined, 'still free roam: no score on the player');
    // The tally adds up from the passes themselves.
    const rings = run.passes.filter(e => e.kind === 'ring');
    assert.equal(run.p.line.score, rings.reduce((sum, e) => sum + e.points, 0));
    assert.equal(run.p.line.clean + run.p.line.edge, run.p.rings.passed);
  }
});

test('Plane: the grade is the pilot\'s own line before the funnel, the chain multiplies, and a late line ends it', () => {
  const {passes} = flyPlane();
  let chain = 0;
  for (const e of passes) {
    if (e.kind === 'miss') {assert.equal(e.lost, chain); chain = 0; continue;}
    assert.equal(e.clean, e.line !== null && e.line <= LINE.clean, `ring ${e.n}: line ${e.line}`);
    if (e.clean) {chain++; assert.equal(e.chain, Math.min(LINE.chainMax, chain)); assert.equal(e.points, LINE.points * Math.min(LINE.chainMax, chain) * (e.fast ? 2 : 1));}
    else {assert.equal(e.lost, chain, 'an off-centre pass names the chain it ended'); assert.equal(e.points, LINE.edge); chain = 0;}
  }
  // The funnel centres the pass itself, so a plane far off the line a second out still crosses
  // near the middle. That pass still grades as lined up late: the grade is the pilot's, not the assist's.
  const late = passes.filter(e => e.kind === 'ring' && !e.clean);
  assert.ok(late.length >= 3, `${late.length} late lines`);
  assert.ok(late.some(e => e.line > 2 * LINE.clean && e.off < LINE.clean), 'a pass centred by the funnel from far off the line');
  assert.ok(passes.every(e => e.kind !== 'ring' || e.off <= RING.pass));
});

test('Plane: full speed doubles a clean pass; the phone says LINED UP while the line is clean', () => {
  const fast = flyPlane({pilot: 'steer', boost: true, seconds: 40});
  const quick = fast.passes.filter(e => e.clean && e.fast);
  assert.ok(quick.length >= 2, `${quick.length} fast clean passes`);
  for (const e of quick) assert.equal(e.points, LINE.points * e.chain * 2);
  // Lined up: the inner circle and the LCD agree.
  const g = plane.create([{id: 'k', name: 'Pilot', source: 'gamepad'}], 1), p = g.public.vehicle;
  let seen = false;
  for (let i = 0; i < 120 && !seen; i++) {
    plane.step(g, {k: frame()}, 1 / 30);
    if (p.line.aim !== null && p.line.aim <= LINE.clean) seen = plane.view(g, 'k').instruments.lcd.includes('LINED UP: CLEAN');
  }
  assert.ok(seen, 'the LCD names a clean line');
});

test('Plane: a trip saved mid-chain resumes exactly, and an old save without the line starts one', () => {
  const steer = g => {const p = g.public.vehicle, r = p.rings.list[0]; return frame([Math.max(-1, Math.min(1, -wrap(Math.atan2(r.x - p.x, r.z - p.z) - p.yaw) * 3)), 0, 0, 0]);};
  const a = plane.create([{id: 'k', name: 'Pilot', source: 'gamepad'}], 3);
  for (let i = 0; i < 400; i++) plane.step(a, {k: steer(a)}, 1 / 30);
  const {state: b} = restoreGame('plane-demo', json(a));
  for (let i = 400; i < 900; i++) {plane.step(b, {k: steer(b)}, 1 / 30); plane.step(a, {k: steer(a)}, 1 / 30);}
  assert.ok(a.public.vehicle.rings.passed >= 3);
  assert.deepEqual(json(b).public.vehicle, json(a).public.vehicle);
  const old = json(a); delete old.public.vehicle.line;
  const {state: c} = restoreGame('plane-demo', old);
  plane.step(c, {k: frame()}, 1 / 30);
  assert.ok(a.public.vehicle.line.score > 0);
  assert.deepEqual(Object.keys(c.public.vehicle.line).sort(), Object.keys(plane.initialLine()).sort());
});

// ------------------------------------------------------------------------------------------
// Car: lane gates.
function driveCar({seed = 5, seconds = 45, driver = 'none', source = 'gamepad', drift = false} = {}) {
  const g = car.create([{id: 'k', name: 'Driver', source}], seed), p = g.public.vehicle, log = [];
  let last = 0;
  for (let i = 0; i < seconds * 30; i++) {
    const buttons = [7], axes = [0, 0, 0, 0];
    if (driver !== 'none') {
      // Look at the next gate when it is close, keep the lane otherwise; damp on the drift sideways.
      const n = nextGate(p), u = roadU(p.x, p.z), want = n && n.distance < 90 ? n.gate.u : u;
      const rate = p.speed * Math.sin(p.yaw + p.drift - roadHeading(p.z)), steer = -((want - u) * 1.6 - rate) * .3;
      if (source === 'keyboard') {if (steer > .25) buttons.push(15); else if (steer < -.25) buttons.push(14);}
      else axes[0] = Math.max(-1, Math.min(1, steer));
      if (drift && n && n.distance < 25 && Math.abs(want - u) < 1) buttons.push(2);
    }
    car.step(g, {k: frame(axes, buttons)}, 1 / 30);
    validateInstruments(car.view(g, 'k').instruments);
    if (p.gates.last.id !== last) {last = p.gates.last.id; log.push({...p.gates.last});}
  }
  return {g, p, log};
}

test('Car: changing lanes for the gates scores chains that hands-off driving cannot', () => {
  const idle = driveCar(), stick = driveCar({driver: 'steer'}), keys = driveCar({driver: 'steer', source: 'keyboard'});
  const passed = run => run.log.filter(e => e.kind !== 'miss').length;
  assert.ok(passed(stick) >= passed(idle) + 3, `stick ${passed(stick)} vs hands-off ${passed(idle)}`);
  assert.ok(passed(keys) >= passed(idle) + 2, `arrow keys ${passed(keys)} vs hands-off ${passed(idle)}`);
  assert.ok(stick.p.gates.bestChain >= 4, `chain ${stick.p.gates.bestChain}`);
  assert.ok(stick.p.gates.score > idle.p.gates.score * 2);
  for (const run of [idle, stick, keys]) {
    let chain = 0;
    for (const e of run.log) {
      if (e.kind === 'miss') {assert.equal(e.lost, chain); chain = 0; continue;}
      chain++; assert.equal(e.chain, Math.min(GATES.chainMax, chain)); assert.equal(e.points, GATES.points * e.chain * (e.kind === 'drift' ? 2 : 1));
    }
    const s = run.g.public;
    assert.equal(s.phase, 'play'); assert.equal(s.result, null); assert.equal(s.players[0].score, undefined, 'still free roam');
  }
  // The two gates of a pair stand in opposite lanes, so a clean pair means a lane change.
  for (let k = 0; k < 8; k++) assert.equal(gate(k, 0).side, -gate(k, 1).side);
});

test('Car: drifting through a gate doubles it; reversing back through a gate and sand far off the road never cost anything', () => {
  const drifter = driveCar({driver: 'steer', drift: true});
  assert.ok(drifter.log.some(e => e.kind === 'drift'), 'a drift gate');
  // Reversing back through a gate: nothing happens.
  const g = car.create([{id: 'k', name: 'Driver', source: 'gamepad'}], 5), p = g.public.vehicle, gt = gate(0, 0);
  Object.assign(p, {x: gt.x + Math.sin(gt.heading) * 4, z: gt.z + Math.cos(gt.heading) * 4, yaw: gt.heading, speed: -6, started: true});
  for (let i = 0; i < 40; i++) car.step(g, {k: frame([0, 0, 0, 0], [1])}, 1 / 30);
  assert.equal(p.gates.last.id, 0, 'reversing through a gate is ignored');
  // Far out in the sand with no chain: crossing a gate's line says nothing.
  const far = gate(0, 1), offset = 60;
  Object.assign(p, {x: far.x + Math.cos(far.heading) * offset - Math.sin(far.heading) * 6, z: far.z - Math.sin(far.heading) * offset - Math.cos(far.heading) * 6, yaw: far.heading, speed: 20, drift: 0});
  assert.ok(Math.abs(roadU(p.x, p.z)) > ROAD.shoulder + 30);
  for (let i = 0; i < 30; i++) car.step(g, {k: frame([0, 0, 0, 0], [7])}, 1 / 30);
  assert.equal(p.gates.last.id, 0, 'no word for exploring the desert');
  // The first seconds' steering tip comes first; then the LCD names the next gate's lane as the car comes up on it.
  assert.equal(car.view(driveCar({seconds: 3}).g, 'k').instruments.lcd[2], 'STICK STEERS');
  assert.match(car.view(driveCar({seconds: 7}).g, 'k').instruments.lcd[2], /^GATE (LEFT|RIGHT) \d+M$/);
});

// ------------------------------------------------------------------------------------------
// Gamepad: the arch run. A scripted player walks around the ball with the stick and dashes it at
// the arch it wants; nothing but stick and button frames moves the player or the ball.
const players = n => Array.from({length: n}, (_, i) => ({id: `p${i}`, name: `Player ${i + 1}`}));
function kicker(g, id, archOf) {
  const s = g.public, me = s.actors.find(p => p.id === id), b = s.ball, arch = archOf();
  if (arch === null || b.resetAt) return frame();
  const goal = pad.GOALS[arch], tx = goal.x, tz = goal.z + (goal.z < 0 ? -.6 : .6);
  const dx = tx - b.x, dz = tz - b.z, d = Math.hypot(dx, dz) || 1, ux = dx / d, uz = dz / d;
  const behind = [b.x - ux * 1.15, b.z - uz * 1.15], ex = behind[0] - me.x, ez = behind[1] - me.z, e = Math.hypot(ex, ez);
  if (e > .2) return frame([ex / e, ez / e, 0, 0]);
  // Lined up behind the ball: dash through it toward the arch.
  return frame([ux, uz, 0, 0], me.dashWait ? [] : [1]);
}
function playArches(g, ids, seconds, archOf = () => pad.nextArch(g.public.run), until = () => false) {
  for (let i = 0; i < seconds * 60 && !until(); i++) {
    const inputs = {};
    // Players take turns at the ball: the one nearest it kicks, the others stand still.
    const b = g.public.ball, nearest = ids.reduce((a, id) => {const p = g.public.actors.find(q => q.id === id); const d = Math.hypot(p.x - b.x, p.z - b.z); return d < a.d ? {id, d} : a;}, {id: ids[0], d: Infinity}).id;
    for (const id of ids) inputs[id] = id === nearest ? kicker(g, id, archOf) : frame();
    pad.step(g, inputs, 1 / 60);
    // Every phone's LCD stays valid through the run: notices included.
    for (const p of g.public.actors) validateInstruments(pad.view(g, p.id).instruments);
  }
}

test('Gamepad: the arch run opens after the playground, runs in order, and a finished run names its time and best', () => {
  const g = pad.create(players(1), 4), s = g.public;
  assert.equal(s.run.open, false); assert.equal(pad.nextArch(s.run), null);
  // Before the button test is done and before any goal there is no run to play.
  pad.step(g, {p0: frame([1, 0, 0, 0])}, 1 / 60);
  assert.equal(s.run.open, false);
  // Every control tried, one frame per control.
  for (const b of [...Array(16).keys()]) {pad.step(g, {p0: frame([0, 0, 0, 0], [b])}, 1 / 60); pad.step(g, {p0: frame()}, 1 / 60);}
  for (const axes of [[.5, 0, 0, 0], [0, 0, .5, 0]]) pad.step(g, {p0: frame(axes)}, 1 / 60);
  if (s.actors[0].paused) {pad.step(g, {p0: frame([0, 0, 0, 0], [9])}, 1 / 60); pad.step(g, {p0: frame()}, 1 / 60);}
  for (let i = 0; i < 150; i++) pad.step(g, {p0: frame()}, 1 / 60);
  assert.equal(s.actors[0].complete, true); assert.equal(s.run.open, true);
  const order = [...s.run.order];
  assert.deepEqual([...order].sort(), [0, 1, 2]);
  assert.match(pad.view(g, 'p0').instruments.lcd[2], /^KICK: (LEFT|RIGHT|FRONT) ARCH$/);
  playArches(g, ['p0'], 90);
  assert.ok(s.run.finished >= 1, `finished ${s.run.finished} runs, step ${s.run.step}`);
  assert.ok(s.run.best > 0 && s.run.best < 60, `best ${s.run.best}`);
  assert.ok(g.secret.feedback.some(f => f.cue === 'game.win'));
  assert.equal(s.actors[0].score >= 3, true);
});

test('Gamepad: a wrong arch is still a goal but not progress; a stalled run stops and waits at arch 1', () => {
  const g = pad.create(players(2), 6), s = g.public;
  s.ball.goals = 1; pad.step(g, {}, 1 / 60); assert.equal(s.run.open, true);
  const [first, second] = s.run.order, wrong = s.run.order[2];
  playArches(g, ['p0'], 60, () => first, () => s.run.step === 1);
  assert.equal(s.run.live, true); assert.equal(s.run.step, 1);
  const goals = s.ball.goals, step = s.run.step;
  playArches(g, ['p0'], pad.RUN.wait - 2, () => wrong, () => s.ball.goals > goals);
  assert.equal(s.ball.goals, goals + 1, 'the wrong arch still scores a goal'); assert.equal(s.run.step, step, 'but the run does not move on');
  assert.ok(s.actors[0].notice.startsWith('Wrong arch') || g.secret.feedback.some(f => f.cue === 'ui.cancel'));
  // Nobody kicks for longer than the wait: the run stops, says so to everyone, and waits at arch 1.
  for (let i = 0; i < (pad.RUN.wait + 1) * 60 && s.run.live; i++) pad.step(g, {}, 1 / 60);
  assert.equal(s.run.live, false); assert.equal(s.run.step, 0); assert.equal(s.run.last.stopped, true);
  assert.equal(s.run.order[0], first, 'the same order waits for another try');
  for (const p of s.actors) assert.ok(p.notice.startsWith('Run over'));
  void second;
});

test('Gamepad: two players share one run, each goal credited to its kicker, and everyone hears the finish', () => {
  const g = pad.create(players(2), 8), s = g.public;
  s.ball.goals = 1; pad.step(g, {}, 1 / 60);
  playArches(g, ['p0', 'p1'], 120);
  assert.ok(s.run.finished >= 1, `finished ${s.run.finished}`);
  const wins = g.secret.feedback.filter(f => f.cue === 'game.win').map(f => f.playerId);
  assert.ok(wins.includes('p0') && wins.includes('p1'), 'both players feel the finish');
  assert.equal(s.actors[0].score + s.actors[1].score, s.ball.goals - 1);
  // The run survives a JSON round trip exactly.
  const copy = JSON.parse(JSON.stringify(s.run));
  assert.deepEqual(copy, s.run);
});

// ------------------------------------------------------------------------------------------
// Racket: the lit target chain.
const make = () => {const g = racket.create([{id: 'p'}], 117, {mode: 'keyboard'}); g.public.machine = false; g.public.nextFeed = 999; return g;};
function wallHitAt(g, x, y) {
  const s = g.public, p = [-1, .6, 3.2], shot = wallShot(p, {point: [x, y], fault: null}, 1), t = shot.flight - .003;
  s.ball = {x: p[0] + shot.velocity[0] * t, y: p[1] + shot.velocity[1] * t - GRAVITY * t * t / 2, z: p[2] + shot.velocity[2] * t,
    vx: shot.velocity[0], vy: shot.velocity[1] - GRAVITY * t, vz: shot.velocity[2], phase: 'outgoing', age: 0};
  racket.step(g, {p: NEUTRAL()}, 1 / 120);
  validateInstruments(racket.view(g, 'p').instruments);
  return s.wallHit;
}

test('Racket: lit targets in a row multiply up to x4; any other spot ends the chain but not the rally', () => {
  const g = make(), s = g.public, ring = (i, dy = .4) => [COURT.targets[i][0], COURT.targets[i][1] + dy];
  const points = [];
  for (let k = 0; k < 5; k++) points.push(wallHitAt(g, ...ring(s.lit)).points);
  assert.deepEqual(points, [5, 10, 15, 20, 20]);
  assert.equal(s.streak, 5); assert.equal(s.bestChain, 5);
  const other = [0, 1, 2].find(i => i !== s.lit), hit = wallHitAt(g, ...ring(other));
  assert.equal(hit.points, 3); assert.equal(hit.broken, 5); assert.equal(s.streak, 0); assert.equal(s.rally, 6, 'the rally goes on');
  assert.equal(wallHitAt(g, ...ring(s.lit)).points, 5, 'a new chain starts at x1');
  assert.equal(wallHitAt(g, ...ring(s.lit, 0)).points, 20, 'a bullseye on the second lit target: 5 x2 x2');
  assert.match(s.action, /^Bullseye · chain x2 \+20 · rally \d+$/);
});

test('Racket: chasing the moving light with the arrow keys outscores staying on the middle target', () => {
  const chase = {chains: 0, top: 0}, middle = {chains: 0, top: 0};
  const watch = into => game => {const s = game.public; into.top = Math.max(into.top, s.streak); if (s.wallHit?.chain > 1 && s.wallHit.at === s.time) into.chains++;};
  const keys = playSeason('keys-lit', {seconds: 120, onFrame: watch(chase)});
  const centre = playSeason('phone-centre', {seconds: 120, onFrame: watch(middle)});
  assert.ok(chase.top >= 3, `the arrow-key player chained ${chase.top} lit targets`);
  assert.ok(keys.score > centre.score, `${keys.score} vs ${centre.score}`);
});
