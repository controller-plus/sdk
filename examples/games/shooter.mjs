import {compareVersions} from '../../src/protocol.mjs';
// Shooter Demo: the phone is a light gun. Hold it like a gun (on its side, a thumb on FIRE),
// shoot three targets (the middle of the screen and two of its corners) to line it up, then
// knock tin cans off a fence and keep them in the air. The three shots say which line of the
// phone is the barrel, so it may be held any way. The crosshair follows every sample the phone
// sends, as the racket of Racket Demo does. The simulation and every input latch survive a
// JSON round trip.
import {base, buttonEdges, clamp, connectGame, inputFor, movement, phoneCue} from './common.mjs';
import {remoteAim, aimBarrel, aimMap, aimPoint, remotePointer, AIM_TARGETS, AIM_CORNERS} from '../../src/remote.mjs';
import {poseAt, POSE_DELAY} from './racket-contact.mjs';
import {followPose} from './town-view.mjs';
import {RANGE, CAN, BOTTLE, MENU, CRATE, VIEW, project, sizeAt, landing} from './shooter-range.mjs';
import * as town from './town-play.mjs';

export const HOLD_HINT = 'Hold your phone like a gun and aim it at the screen. Your thumb presses FIRE.';
export const definition = {
  id: 'shooter-demo', name: 'Shooter Demo', genre: 'Motion test',
  description: 'Your phone is a light gun. Hold it like a gun, shoot three targets to line it up, then knock the cans off the fence and keep them in the air.',
  players: '1', minPlayers: 1, maxPlayers: 1, duration: 0,
  modes: ['remote', 'gamepad'], motion: 'remote', privateView: 'remote', renderer: 'shooter-3d',
  features: ['tilt', 'rumble', 'lcd', 'sound'],
  controls: {primary: 'Fire', secondary: 'Calibrate', aim: 'Aim the phone, drag or left stick', center: 'CENTER'},
  // The same in a few words, for a list beside the game: what to press, and what it does.
  help: {
    remote: [['Point', 'Aim with the phone'], ['FIRE', 'Shoot'], ['Flick up', 'Reload'], ['CALIBRATE', 'Line the gun up again']],
    gamepad: [['Left stick', 'Aim'], ['A or R2', 'Shoot'], ['X', 'Crosshair to the middle'], ['START', 'Pause']],
    keyboard: [['Arrow keys', 'Aim'], ['Space', 'Shoot'], ['X', 'Crosshair to the middle'], ['Enter', 'Pause']]
  },
  instructions: {
    remote: `${HOLD_HINT} Tap MOTION and allow motion access. Three targets appear one after the other: in the middle, at the top left, at the bottom right. Aim at each and press FIRE. After that the crosshair is where your phone points. Turn the phone to aim; moving your hand sideways does nothing. Shoot a can off the fence, then hit it again in the air for more. Six shots, then it reloads by itself; a quick flick of the phone upward reloads at once. CALIBRATE starts the three targets again. Without motion, drag the aim glass and press FIRE.`,
    gamepad: 'Move the crosshair with the left stick or D-pad. A or R2 fires. X puts the crosshair back in the middle. START pauses. Six shots, then it reloads by itself.',
    keyboard: 'Arrow keys move the crosshair. Space fires. X puts the crosshair back in the middle. Enter pauses. Six shots, then it reloads by itself.',
  },
};
/** The numbers of the game, for its picture, its guide and its tests. */
export const RULES = Object.freeze({round: 60, shots: 6, reload: .95, quickReload: .3, between: .14, sight: .07, steady: .1, assist: .012, assistAir: .03, lead: .035, window: .05, edge: .015, rise: .32,
  // `steady`: a shot is judged by where the gun pointed on average over this long (seconds), centred
  // `sight` before FIRE, so a shaking hand hits what the crosshair showed, not one twitch of it.
  // The screen is never taken to look smaller than this (degrees): a hand cannot hold a phone steadier.
  leastWide: 16, leastTall: 9,
  // The gatling gun, for whoever shoots its crate: 200 rounds before it reloads, 14 a second
  // once its barrels have spun up, held down. The rounds scatter around the crosshair (`spread`
  // of the playfield's height, `heat` more when the barrels are hot) and climb a little; every
  // fifth is a tracer. One target takes a round at most every `cool` seconds.
  gatling: Object.freeze({shots: 200, rate: 14, spinUp: .3, spread: .012, heat: .014, climb: .008, reload: 1.6, cool: .1, tracer: 5})});
// Run and Gun Demo is the same gun in a first-person game: the player walks a little western
// town with a stick under the other thumb, looks about by holding the crosshair towards a side of
// the screen, and shoots the outlaw boards that flip up all round it before they fire. It is the
// easier of the two: more help with every shot, a faster reload and a longer round. The town and
// its rules are in town.mjs and town-play.mjs; the gun, its line-up and its shots are here.
export const RUN_HINT = 'Hold your phone like a gun. The stick at its far end is for the thumb of your other hand: it walks. Aim with the phone and press FIRE with your thumb.';
export const runDefinition = {
  id: 'run-and-gun-demo', name: 'Run and Gun Demo', genre: 'First-person shooter',
  description: 'A first-person shooter in a little western town. Walk with the stick, aim with your phone, and shoot the outlaw boards before they shoot you.',
  players: '1', minPlayers: 1, maxPlayers: 1, duration: 0,
  modes: ['remote', 'gamepad'], motion: 'remote', privateView: 'remote', renderer: 'run-and-gun-3d',
  features: ['tilt', 'rumble', 'lcd', 'sound'],
  controls: {primary: 'Fire', secondary: 'Calibrate', move: 'Stick, left stick or arrow keys', aim: 'Aim the phone, or right stick', turn: 'Crosshair at a side of the screen, right stick or arrow keys', center: 'CENTER'},
  // The same in a few words, for a list beside the game: what to press, and what it does.
  help: {
    remote: [['Stick', 'Walk'], ['Point', 'Aim with the phone'], ['Past the edge', 'Turn around'], ['FIRE', 'Shoot'], ['Stars', 'Walk over them for points'], ['CENTER', 'Line the gun up again']],
    gamepad: [['Left stick', 'Walk'], ['Right stick', 'Look around'], ['A or R2', 'Shoot'], ['Stars', 'Walk over them for points'], ['START', 'Pause']],
    keyboard: [['↑ ↓', 'Walk'], ['← →', 'Turn'], ['Space', 'Shoot, it aims for you'], ['Stars', 'Walk over them for points'], ['Enter', 'Pause']]
  },
  instructions: {
    remote: `${RUN_HINT} Tap MOTION and allow motion access, then shoot the five targets to line the gun up: the middle of the screen and its four corners. Outlaw boards flip up all round you: shoot each one before it fires. The crosshair stays in the middle and the view follows your phone; to turn round, point past the left or right side of the screen. Shot boards and cans drop stars to walk over. A tumbleweed that reaches you costs 5 points: shoot it or step aside. CENTER lines the gun up again. Without motion, drag a finger on the aim glass to look about.`,
    gamepad: 'The left stick walks, the right stick looks about, A or R2 fires. START pauses.',
    keyboard: 'Up and down walk, left and right turn. The crosshair finds what is in view by itself; Space fires. Enter pauses.',
  },
};
/** What Run and Gun Demo does differently from the range (RULES holds the rest): town-play.mjs. */
export const RUN_RULES = town.TOWN_RULES;
const running = s => s.variant === 'run';
const rule = (s, key) => (running(s) && key in RUN_RULES ? RUN_RULES : RULES)[key];
const seenBy = () => VIEW;
const describing = s => running(s) ? runDefinition : definition;
/** The corner targets of the line-up: Shooter Demo's quick two (top left, bottom right), Run and
 *  Gun Demo's four (each half of the screen measured on its own, for a crosshair that turns the
 *  view at the edges). After the shot at the middle, one stage for each: corner1, corner2, ... */
export const lineupTargets = s => running(s) ? AIM_CORNERS : AIM_TARGETS;
const lining = s => s.stage === 'centre' || /^corner\d$/.test(s.stage);
const cornerIndex = s => /^corner(\d)$/.test(s.stage) ? Number(s.stage.slice(6)) - 1 : -1;
/** The name of a corner target, as the phone and the screen say it: 'top left' and so on. */
export const cornerName = ([u, v]) => `${v < .5 ? 'top' : 'bottom'} ${u < .5 ? 'left' : 'right'}`;
const DEG = Math.PI / 180;
const validQ = q => Array.isArray(q) && q.length === 4 && q.every(Number.isFinite) && Math.abs(Math.hypot(...q) - 1) < .02;
const MODES = ['remote', 'gamepad', 'keyboard'];

export function create(players, seed, options = {}) {
  if (players.length !== 1) throw new Error('Choose one player.');
  const variant = options.variant === 'run' ? 'run' : 'range', about = variant === 'run' ? runDefinition : definition;
  const g = base(about.id, players, seed), s = g.public;
  Object.assign(s, {
    variant, phase: 'play', countdown: 0, renderer: about.renderer, connected: true,
    mode: ['gamepad', 'keyboard'].includes(options.mode) ? options.mode : 'remote', hand: options.hand === 'left' ? 'left' : 'right',
    motion: {tilt: 'off', receiving: false},
    // centre → corner1 → corner2 (→ corner3 → corner4) → countdown → play → over: a shot at the
    // middle of the screen, one at each corner target (lineupTargets), the count, the round. `after`
    // is where a countdown or a line-up leads: a new round, the round it interrupted, or the
    // results it interrupted. `axis` is the line of the phone the player points with, read
    // from the three shots (aimBarrel); `lineup` says what the last line-up measured. `drawPose`
    // is the phone's pose and turning a moment ago, for a picture that draws more often than
    // the game steps.
    stage: 'centre', after: 'round', count: 0, calibrated: false, map: null, axis: null, lineup: null,
    aim: [.5, .5], aimRate: [0, 0], pointing: false, drawPose: null,
    ammo: RULES.shots, reload: 0, reloadTime: (variant === 'run' ? RUN_RULES : RULES).reload, fireAt: -10, shotId: 0,
    // 'revolver' or, once its crate is shot, 'gatling' for the rest of the round. `crate`: the
    // crate still stands. `heat`: 0 to 1, how hot the gatling's barrels are.
    gun: 'revolver', crate: false, heat: 0,
    score: 0, best: 0, shots: 0, hits: 0, streak: 0, clock: (variant === 'run' ? RUN_RULES : RULES).round, round: 0, wave: 0, waveAt: null,
    targets: [], queue: [], nextId: 1, effects: [], effectId: 0, assist: true,
    action: 'Aim your phone at the target in the middle and press FIRE.', actionAt: 0,
    support: {modes: about.modes, features: about.features, instructions: about.instructions},
  });
  // Run and Gun Demo: the player in the town (where it stands and looks), the outlaw boards, the
  // stars, the tumbleweeds, and what a shot would hit now (`lock`). See town-play.mjs.
  if (variant === 'run') town.setup(s);
  if (s.mode !== 'remote') countdown(g, 'round');
  g.secret = {held: {}, poses: [], poseClock: null, clockSource: null, timedMotion: false, pressAt: null, keyDown: false, shots: null,
    free: [.5, .5], motionReported: null, centreAt: null, reloadTicks: 0, heldFor: 0, move: [0, 0], turn: [0, 0]};
  return g;
}

function say(g, words) {g.public.action = words; g.public.actionAt = g.public.time;}
function fx(g, type, data = {}) {
  const s = g.public;
  s.effects.push({id: ++s.effectId, type, at: s.time, ...data});
  if (s.effects.length > 28) s.effects.splice(0, s.effects.length - 28);
}
function countdown(g, after) {
  const s = g.public;
  s.stage = 'countdown'; s.after = after; s.count = 3;
  fx(g, 'count', {n: 3}); say(g, 'Get ready.');
}
/** The whole line-up: a shot at the middle, then one at each corner. Anything running waits for it. */
function calibrate(g) {
  const s = g.public, p = g.secret;
  if (s.mode !== 'remote') return;
  s.after = ['play', 'paused'].includes(s.stage) ? 'resume' : s.stage === 'over' ? 'over' : s.stage === 'countdown' || s.stage === 'centre' || s.stage.startsWith('corner') ? s.after : 'round';
  s.stage = 'centre'; p.shots = null; p.centreAt = null;
  fx(g, 'lineup'); say(g, 'Aim your phone at the target in the middle and press FIRE.');
}
const meanQ = list => {
  const sum = [0, 0, 0, 0];
  for (const q of list) {const sign = q.reduce((n, v, i) => n + v * list[0][i], 0) < 0 ? -1 : 1; q.forEach((v, i) => {sum[i] += v * sign;});}
  const n = Math.hypot(...sum);
  return n > 1e-9 ? sum.map(v => v / n) : [...list[0]];
};
/** One pose of the phone on the game's clock. `timed`: it carries the phone's own time, so the
 *  first sample with FIRE down is the moment of the press. */
function recordPose(g, input, time, timed = false) {
  const p = g.secret, previous = p.poses.at(-1);
  if (previous && (time <= previous.t || time - previous.t > .25)) p.poses = [];
  p.poses.push({t: time, q: [...input.motion.orientation]});
  if (timed) {const down = input.buttons?.[0] > .5; if (down && !p.keyDown) p.pressAt = time; p.keyDown = down;}
  // Enough for a held shot and the network's jitter, bounded for saved games.
  while (p.poses.length > 64 || (p.poses.length > 1 && time - p.poses[0].t > .45)) p.poses.shift();
}
/** The game time of the newest press of FIRE: the phone's own time for it when the host passes
 *  every sample on, else now. */
function pressTime(g) {
  const p = g.secret, now = g.public.time + (p.clock || 0);
  return Number.isFinite(p.pressAt) && Math.abs(now - p.pressAt) <= .3 ? p.pressAt : now;
}
/**
 * The phone's pose just before FIRE went down. Pressing the glass pushes the phone, so the poses
 * from 120 to 30 milliseconds before the key are averaged. Falls back to the newest pose.
 */
function heldPose(g) {
  const p = g.secret, at = pressTime(g);
  const list = p.poses.filter(sample => sample.t >= at - .12 && sample.t <= at - .03).map(sample => sample.q);
  return list.length ? meanQ(list) : poseAt(p.poses, at - .04)?.q || p.poses.at(-1)?.q || null;
}
/** The spot of the screen the gun pointed at, at a game time: fractions, outside 0 to 1 when off
 *  the screen. Null without a pose or before the gun is lined up. */
function pointAt(g, time) {
  const s = g.public, pose = s.map && s.axis ? poseAt(g.secret.poses, time) : null;
  return pose ? aimPoint(s.map, remoteAim(pose.q, s.axis)) : null;
}
/** Where the gun pointed on average over RULES.steady around a game time, every 10 ms. */
function steadyPointAt(g, time) {
  const half = RULES.steady / 2, spots = [];
  for (let t = time - half; t <= time + half + 1e-9; t += .01) {const at = pointAt(g, t); if (at) spots.push(at);}
  return spots.length ? [0, 1].map(i => spots.reduce((n, spot) => n + spot[i], 0) / spots.length) : null;
}
function newRound(g) {
  const s = g.public;
  Object.assign(s, {score: 0, shots: 0, hits: 0, streak: 0, clock: rule(s, 'round'), wave: 0, waveAt: s.time, targets: [], queue: [], ammo: RULES.shots, reload: 0, fireAt: -10,
    gun: 'revolver', crate: true, heat: 0});
  // The player stays where the count left it: it could already walk about then.
  if (running(s)) town.newRound(g);
  s.round++;
}

// What stands on the plank, what flies, and what a shot does to it.
const standing = (s, type, slot, delay) => ({id: s.nextId++, type, phase: 'rise', born: s.time + delay, slot, x: RANGE.slots[slot], y: RANGE.plank.y + (type === 'can' ? CAN.height : BOTTLE.height) / 2, z: RANGE.plank.z,
  vx: 0, vy: 0, vz: 0, turn: 0, spin: 0, axis: [0, 0, 1], hits: 0, look: (s.nextId * 7 + slot) % 5});
function wave(g) {
  const s = g.public, k = s.wave++;
  if (k % 3 === 1) {
    // Thrown from behind the fence, one side then the other.
    let side = g.rng() < .5 ? -1 : 1;
    for (let i = 0, n = Math.min(5, 3 + Math.floor(k / 3)); i < n; i++, side = -side) s.queue.push({at: s.time + .5 + i * .85, side});
    say(g, 'Cans in the air!');
    return;
  }
  const glass = k % 3 === 2 ? [0, 1, 3, 4] : k < 3 ? [] : [0, 1, 2, 3, 4].sort(() => g.rng() - .5).slice(0, 2);
  RANGE.slots.forEach((_, slot) => s.targets.push(standing(s, glass.includes(slot) ? 'bottle' : 'can', slot, slot * .07)));
  fx(g, 'row');
}
function toss(g, side) {
  const s = g.public, a = g.rng() * Math.PI * 2;
  s.targets.push({id: s.nextId++, type: 'can', phase: 'air', born: s.time, slot: -1, tossed: true, x: side * 2.45, y: .45, z: -1.7,
    vx: -side * (1.45 + g.rng() * .7), vy: 5.25 + g.rng() * .5, vz: 0, turn: 0, spin: (g.rng() < .5 ? -1 : 1) * (5 + g.rng() * 5), axis: [Math.cos(a), 0, Math.sin(a)], hits: 0, look: s.nextId % 5});
  fx(g, 'toss', {side});
}
/** Where a target was `ago` seconds earlier: a shot is judged at the moment before the tap shook the phone. */
function placeAt(t, ago) {
  return t.phase !== 'air' || !ago ? [t.x, t.y, t.z] : [t.x - t.vx * ago, t.y - t.vy * ago - RANGE.gravity * ago * ago / 2, t.z - t.vz * ago];
}
/** The size of a target on the playfield, in playfield heights: across and upward. */
function outline(t, depth, view = VIEW) {
  if (t.phase === 'air') {const r = sizeAt(t.type === 'can' ? .15 : .19, depth, view); return [r, r];}
  return t.type === 'can' ? [sizeAt(CAN.radius * 1.15, depth, view), sizeAt(CAN.height / 2, depth, view)] : [sizeAt(BOTTLE.radius * 1.2, depth, view), sizeAt(BOTTLE.height / 2, depth, view)];
}
/** How far outside an oval a point is, in playfield heights (0 inside), and how far across it. */
function reach(u, v, cu, cv, rx, ry) {
  const dx = (u - cu) * VIEW.aspect, dy = v - cv, n = Math.hypot(dx / rx, dy / ry), far = Math.hypot(dx, dy);
  return {gap: n <= 1 ? 0 : far * (1 - 1 / n), n, across: clamp(dx / rx, -1, 1)};
}
function pick(s, u, v, ago) {
  let best = null;
  for (const t of s.targets) {
    if (!['rest', 'air'].includes(t.phase) && !(t.phase === 'rise' && s.time - t.born > RULES.rise * .7)) continue;
    // The assist forgives a little around a standing target. A can in flight gets more room,
    // more still the faster it flies, and counts where it was and where it will be a twentieth
    // of a second either side of the shot: a flying can is hard to time.
    const air = t.phase === 'air', times = air && s.assist ? [ago, ago + RULES.window, Math.max(0, ago - RULES.window)] : [ago];
    for (const when of times) {
      const view = seenBy(s), [cu, cv, depth] = project(placeAt(t, when), view), [rx, ry] = outline(t, depth, view);
      const speed = air ? sizeAt(Math.hypot(t.vx, t.vy), depth, view) : 0;
      const margin = !s.assist ? 0 : air ? rule(s, 'assistAir') + Math.min(.024, speed * RULES.lead) : rule(s, 'assist');
      const r = reach(u, v, cu, cv, rx, ry);
      if (r.gap <= margin && (!best || r.n < best.n)) best = {...r, target: t};
    }
  }
  return best;
}
function strike(g, hit) {
  const s = g.public, t = hit.target, id = s.players[0].id;
  s.hits++;
  if (t.type === 'bottle') {
    s.targets.splice(s.targets.indexOf(t), 1); s.score += 15;
    fx(g, 'bottle', {x: t.x, y: t.y, z: t.z, look: t.look, points: 15});
    phoneCue(g, id, 'game.pickup', {low: .25, high: .7, durationMs: 70});
    say(g, 'Bottle +15');
    return 'bottle';
  }
  t.hits++; s.streak = Math.max(s.streak, t.hits);
  // The six-shooter pays 10 more for every further hit on the same can. The gatling's rounds
  // pay half of that and no more than six hits' worth: 200 rounds must not bury a round of skill.
  const gat = s.gun === 'gatling', points = gat ? 5 * Math.min(t.hits, 6) + (t.tossed ? 5 : 0) : 10 * t.hits + (t.tossed ? 10 : 0), flying = t.phase === 'air';
  s.score += points;
  // The side of the can that was hit sends it the other way and sets it spinning.
  // Up again, but never out of the top of the screen: the higher it already is, the smaller the hop.
  const hop = Math.max(1.7, Math.min(3.75 + g.rng() * .55, Math.sqrt(Math.max(0, 2 * RANGE.gravity * (RANGE.top - t.y)))));
  Object.assign(t, {phase: 'air', vx: clamp((flying ? t.vx * .35 : 0) - hit.across * 1.25 + (g.rng() - .5) * .7, -2.4, 2.4), vy: hop, vz: -(.22 + g.rng() * .26),
    spin: (hit.across >= 0 ? -1 : 1) * (6 + g.rng() * 7), axis: flying ? t.axis : [g.rng() * .5, 0, 1]});
  fx(g, 'can', {x: t.x, y: t.y, z: t.z, n: t.hits, points, target: t.id});
  phoneCue(g, id, 'game.pickup', {low: .3, high: Math.min(.95, .45 + t.hits * .1), durationMs: 60});
  say(g, t.hits > 1 ? `In the air ×${t.hits}  +${points}` : `Can +${points}`);
  return 'can';
}
/** A shot at the gatling's crate (with the same small help as a standing can). */
function onCrate(s, u, v) {
  if (!s.crate) return false;
  const view = seenBy(s), [cu, cv, depth] = project([CRATE.x, CRATE.y, CRATE.z], view);
  return reach(u, v, cu, cv, sizeAt(CRATE.half[0], depth, view), sizeAt(CRATE.half[1], depth, view)).gap <= (s.assist ? rule(s, 'assist') : 0);
}
function unlock(g) {
  const s = g.public, p = g.secret, G = RULES.gatling;
  Object.assign(s, {crate: false, gun: 'gatling', ammo: G.shots, reload: 0, heat: 0}); s.hits++;
  p.spin = 0; p.due = 0; p.reloadTicks = 0;
  fx(g, 'gatling'); phoneCue(g, s.players[0].id, 'game.unlock', {low: .7, high: .6, durationMs: 220});
  say(g, `Gatling gun! Hold FIRE: ${G.shots} shots.`);
}
/** The gatling gun: fires for as long as FIRE is held. */
function gatling(g, held, pressed, dt) {
  const s = g.public, p = g.secret, id = s.players[0].id, G = RULES.gatling;
  if (!held) {p.spin = Math.max(0, (p.spin || 0) - dt / .3); s.heat = Math.max(0, s.heat - dt / .5); p.due = 0; return;}
  if (s.reload > 0 || s.ammo <= 0) {if (pressed) {fx(g, 'dry'); phoneCue(g, id, 'ui.cancel', {low: .18, high: 0, durationMs: 35});} return;}
  if (pressed) phoneCue(g, id, 'game.boost', {low: .3, high: .25, durationMs: 120});
  p.spin = Math.min(1, (p.spin || 0) + dt / G.spinUp);
  p.due = (p.due || 0) + dt * G.rate * (.35 + .65 * p.spin);
  while (p.due >= 1 && s.ammo > 0) {p.due -= 1; round(g);}
}
/** One round of the gatling. */
function round(g) {
  const s = g.public, p = g.secret, id = s.players[0].id, G = RULES.gatling;
  s.ammo--; s.shots++; s.fireAt = s.time; s.shotId++;
  // Some variety: the rounds scatter around the crosshair, wider as the barrels heat, and climb
  // a little; every fifth is a tracer.
  const wide = G.spread + G.heat * s.heat, a = g.rng() * Math.PI * 2, r = Math.sqrt(g.rng()) * wide, tracer = s.shots % G.tracer === 0;
  const u = clamp(s.aim[0] + Math.cos(a) * r / VIEW.aspect, 0, 1), v = clamp(s.aim[1] + Math.sin(a) * r - G.climb * s.heat, 0, 1);
  s.heat = Math.min(1, s.heat + 1 / (G.rate * 1.1));
  let mark;
  if (running(s)) mark = town.shoot(g, u, v, 0, G);
  else {
    const found = pick(s, u, v, 0), hit = found && s.time - (found.target.hitAt ?? -1) >= G.cool ? found : null;
    if (hit) hit.target.hitAt = s.time;
    mark = hit ? {surface: strike(g, hit), point: placeAt(hit.target, 0)} : landing(u, v, seenBy(s));
  }
  fx(g, 'shot', {u, v, surface: mark.surface, x: mark.point[0], y: mark.point[1], z: mark.point[2], gat: true, tracer});
  if (s.shots % 2 === 0) phoneCue(g, id, null, {low: .45, high: .7, durationMs: 80});
  if (s.ammo === 0) {s.reload = s.reloadTime = G.reload; p.reloadTicks = 0; p.spin = 0; fx(g, 'reload', {quick: false}); say(g, 'Reloading the belt.');}
}
function fire(g) {
  const s = g.public, p = g.secret, id = s.players[0].id;
  if (s.time - s.fireAt < RULES.between) return;
  // An empty gun clicks, on the screen and in the hand: a sound of its own, not a shot's.
  if (s.reload > 0 || s.ammo <= 0) {fx(g, 'dry'); phoneCue(g, id, 'ui.cancel', {low: .18, high: 0, durationMs: 35}); return;}
  s.ammo--; s.shots++; s.fireAt = s.time; s.shotId++;
  // Judge the shot where the gun pointed a moment before the key went down: what the player saw
  // when they pressed, and before the press itself pushed the phone.
  const sensing = s.mode === 'remote' && s.motion.receiving, at = sensing ? pressTime(g) - RULES.sight : s.time;
  const seen = sensing ? steadyPointAt(g, at) : null, ago = sensing ? Math.max(0, s.time - at) : 0;
  // In Run and Gun Demo the view went where the phone pointed: the shot is the middle of the view
  // as it was then, wherever that is in the view now.
  const [u, v] = seen ? (running(s) ? town.seenNow(s, seen) : seen).map(n => clamp(n, RULES.edge, 1 - RULES.edge)) : s.aim;
  if (running(s)) {
    // The town: an outlaw board, a can or a bottle, a tumbleweed, or the gatling's crate.
    const mark = town.shoot(g, u, v, ago);
    fx(g, 'shot', {u, v, surface: mark.surface, x: mark.point[0], y: mark.point[1], z: mark.point[2]});
    phoneCue(g, id, 'game.hit', {low: .75, high: .9, durationMs: 60});
    if (mark.kind === 'crate') {unlock(g); return;}
    if (!mark.kind) say(g, mark.surface === 'wood' ? 'Into the wood.' : 'Missed.');
    if (s.ammo === 0) {s.reload = s.reloadTime = rule(s, 'reload'); p.reloadTicks = 0; fx(g, 'reload', {quick: false});}
    return;
  }
  if (onCrate(s, u, v)) {
    // The crate at the bottom left: the gatling gun, for the rest of the round.
    fx(g, 'shot', {u, v, surface: 'crate', x: CRATE.x, y: CRATE.y, z: CRATE.z + CRATE.half[2]});
    phoneCue(g, id, 'game.hit', {low: .75, high: .9, durationMs: 60}); unlock(g);
    return;
  }
  const hit = pick(s, u, v, ago);
  const mark = hit ? {surface: strike(g, hit), point: placeAt(hit.target, 0)} : landing(u, v, seenBy(s));
  fx(g, 'shot', {u, v, surface: mark.surface, x: mark.point[0], y: mark.point[1], z: mark.point[2]});
  phoneCue(g, id, 'game.hit', {low: .75, high: .9, durationMs: 60});
  if (!hit) say(g, mark.surface === 'wood' ? 'Into the fence.' : 'Missed.');
  if (s.ammo === 0) {s.reload = s.reloadTime = rule(s, 'reload'); p.reloadTicks = 0; fx(g, 'reload', {quick: false});}
}
/** On the results screen every shot is free: the star starts the next round. */
function menuShot(g) {
  const s = g.public, [u, v] = s.aim, margin = s.assist ? rule(s, 'assist') : 0;
  s.fireAt = s.time; s.shotId++;
  const on = m => reach(u, v, m.u, m.v, m.r, m.r).gap <= margin;
  const what = on(MENU.star) ? 'star' : on(MENU.assist) ? 'assist' : null;
  const mark = running(s) ? town.landAt(s, u, v) : landing(u, v, seenBy(s));
  fx(g, 'shot', {u, v, surface: what ? 'menu' : mark.surface, x: mark.point[0], y: mark.point[1], z: mark.point[2]});
  phoneCue(g, s.players[0].id, 'game.hit', {low: .75, high: .9, durationMs: 60});
  if (what === 'assist') {s.assist = !s.assist; fx(g, 'plate', {on: s.assist}); say(g, s.assist ? 'Shot assist on.' : 'Shot assist off.');}
  if (what === 'star') {fx(g, 'star'); countdown(g, 'round');}
}
export function event(g, id, name, payload = {}) {
  if (id !== g.public.players[0].id) return false;
  const s = g.public, p = g.secret;
  if (name === 'connection' || name === 'retire') {
    const was = s.connected;
    s.connected = name !== 'retire' && payload.connected === true;
    delete p.held[id]; p.poses = []; p.poseClock = null; p.clockSource = null; p.timedMotion = false; p.pressAt = null; p.keyDown = false;
    p.motionReported = null; p.centreAt = null; p.move = [0, 0];
    s.motion = {tilt: 'off', receiving: false}; s.aimRate = [0, 0]; s.pointing = false; s.drawPose = null;
    // Coming back into a round: a moment to find the crosshair again.
    if (s.connected && !was && s.stage === 'play') countdown(g, 'resume');
    return true;
  }
  if (name === 'motion-state') {
    if (!['on', 'off', 'needs-permission', 'denied', 'unavailable'].includes(payload.tilt) || typeof payload.receiving !== 'boolean') return false;
    p.motionReported = {...payload}; s.motion = {...payload};
    return true;
  }
  if (name === 'remote-center') {
    if (!Number.isFinite(payload.t) || payload.t < 0) return false;
    // CENTER is "the middle of the screen is here", as on every Remote. For a gun that is the
    // first step of lining it up again (a player who moved, or whose aim has crept): the round
    // waits, the middle is taken from where the phone points now, and the two corner targets
    // follow. The phone turned its whole frame with the key, so the poses from before it are
    // dropped and the middle is read a moment later, from poses in the new frame.
    if (s.mode === 'remote' && s.pointing) {calibrate(g); p.poses = []; p.pressAt = null; p.centreAt = s.time + .3; say(g, 'Hold it on the middle of the screen.');}
    p.free = [.5, .5];
    return true;
  }
  if (name === 'flick') {
    if (!['forward', 'up', 'down'].includes(payload.dir) || !Number.isFinite(payload.t) || payload.t < 0 || !Number.isFinite(payload.power) || payload.power < 0 || payload.power > 1) return false;
    if (payload.dir === 'up' && s.stage === 'play' && s.ammo < (s.gun === 'gatling' ? RULES.gatling.shots : RULES.shots) && (s.reload === 0 || s.reload > RULES.quickReload)) {
      s.ammo = 0; s.reload = s.reloadTime = RULES.quickReload; p.reloadTicks = 0; fx(g, 'reload', {quick: true}); say(g, 'Quick reload.');
    }
    return true;
  }
  return false;
}

function readInput(g, input, dt) {
  const s = g.public, p = g.secret, id = s.players[0].id, edge = buttonEdges(g, id, input), step = Math.min(dt, .25), run = running(s);
  const sensing = s.mode === 'remote' && validQ(input.motion?.orientation);
  // Run and Gun Demo: the stick walks (a Remote's stick under the other thumb, a gamepad's left
  // stick or D-pad, the up and down keys), never the crosshair. A small dead zone, then the speed
  // grows with the push. Turning: a gamepad's right stick, the left and right keys; on a Remote
  // the phone itself, the crosshair fixed in the middle (town-play.mjs).
  if (run) {
    const curve = ([x, y]) => {const size = Math.hypot(x, y), k = size > .12 ? Math.min(1, (size - .12) / .78) / size : 0; return [x * k, y * k];};
    const [mx, my] = p.shapedStick && s.mode === 'remote' ? movement(input) : curve(movement(input)), T = RUN_RULES.turn;
    // The keyboard's crosshair stays in the middle too: without a turning key held, the view comes
    // round by itself to what is most pressing in sight (town.track).
    if (s.mode === 'keyboard') {p.move = [0, my]; p.turn = mx ? [mx * T.keys, 0] : town.track(g);}
    else {
      p.move = [mx, my];
      const [lx, ly] = s.mode === 'gamepad' ? curve([input.axes?.[2] || 0, input.axes?.[3] || 0]) : [0, 0], fine = n => Math.sign(n) * Math.abs(n) ** 1.6;
      p.turn = [fine(lx) * T.pad, -fine(ly) * T.tilt * 1.4];
    }
  }
  // A host that does not pass every sample on (and a test that steps by hand) gives one pose a step.
  if (sensing && !p.timedMotion) recordPose(g, input, s.time + (p.clock || 0) + step);
  if (!sensing) {
    if (s.pointing) p.free = [...s.aim];
    p.poses = []; p.poseClock = null; p.clockSource = null; p.timedMotion = false; p.pressAt = null; p.keyDown = false; s.drawPose = null;
  }
  s.motion = sensing ? {tilt: 'on', receiving: true} : {...(p.motionReported || {tilt: 'off', receiving: false}), receiving: false};
  s.pointing = sensing;
  const fireKey = edge(0) || (s.mode !== 'remote' && edge(7)), again = s.mode === 'remote' && edge(1);
  const fireHeld = (input.buttons?.[0] || 0) > .5 || (s.mode !== 'remote' && (input.buttons?.[7] || 0) > .5);
  // Motion came on in the middle of a round played by touch: the gun has to be lined up first.
  if (sensing && !s.calibrated && ['play', 'paused', 'over', 'countdown'].includes(s.stage)) {calibrate(g); return;}

  let rate = [0, 0];
  if (!sensing) {
    // No sensors: the Remote's aim glass, its stick, a gamepad's stick or the arrow keys. (In Run
    // and Gun Demo the sticks and keys walk and turn and the crosshair stays in the middle: a
    // finger on the glass drags the view, and held at a side of it turns on.)
    const stick = !run ? movement(input) : s.stage === 'over' && s.mode === 'gamepad' ? [input.axes?.[2] || 0, input.axes?.[3] || 0] : [0, 0], size = Math.hypot(...stick), glass = s.mode === 'remote' ? remotePointer(input) : [0, 0];
    if (size > .08) {
      p.heldFor = Math.min(1, p.heldFor + step);
      // Keys are all or nothing: start slowly so one tap is a small step, then pick up speed.
      const pace = (.25 + .75 * Math.min(1, size) ** 2) * (s.mode === 'keyboard' ? .35 + .65 * Math.min(1, p.heldFor / .35) : 1);
      p.free = [clamp(p.free[0] + stick[0] / size * pace * .6 * step, RULES.edge, 1 - RULES.edge), clamp(p.free[1] + stick[1] / size * pace * 1.05 * step, RULES.edge, 1 - RULES.edge)];
      rate = [stick[0] / size * pace * .6, stick[1] / size * pace * 1.05];
    } else {
      p.heldFor = 0;
      const touching = glass.some(n => Math.abs(n) > 1e-4);
      if (run && s.mode === 'remote' && ['countdown', 'play'].includes(s.stage)) {
        if (touching && p.glassAt) {const [dy, dp] = town.glassDrag(p.glassAt, glass); p.drag = [(p.drag?.[0] || 0) + dy, (p.drag?.[1] || 0) + dp];}
        p.glassTurn = touching ? town.lookFrom([.5 + glass[0] * .485, .5], true).turn : 0;
        p.glassAt = touching ? glass : null; p.free = [.5, .5];
      } else if (touching) p.free = glass.map(n => clamp(.5 + n * .485, RULES.edge, 1 - RULES.edge));
      else if (run && s.mode === 'keyboard') p.free = town.seek(g, p.free, step).map(n => clamp(n, RULES.edge, 1 - RULES.edge));
      else if (run && s.mode === 'gamepad' && s.stage !== 'over') p.free = [.5, .5];
    }
    if (s.mode !== 'remote' && edge(2)) p.free = [.5, .5];
    s.aim = [...p.free];
  }
  // With sensors the crosshair is set after the step, from the phone's own samples (aimNow).
  s.aimRate = rate;

  if (again) {calibrate(g); return;}
  if (s.stage === 'centre') {
    if (s.mode !== 'remote') return;
    if (!sensing) {
      // No motion yet (or none on this phone): FIRE starts with the aim glass instead.
      if (fireKey) {s.calibrated = false; fx(g, 'lined', {step: 'done'}); if (s.after === 'over') s.stage = 'over'; else countdown(g, s.after);}
      return;
    }
    // The first step: a shot at the target in the middle of the screen, or the phone's CENTER
    // (the middle is then read a moment after the key, see the remote-center event).
    const centring = Number.isFinite(p.centreAt);
    if (centring ? s.time < p.centreAt : !fireKey) return;
    const recent = p.poses.filter(sample => sample.t >= s.time - .12).map(sample => sample.q);
    const held = centring ? (recent.length ? meanQ(recent) : null) : heldPose(g);
    p.centreAt = null;
    if (!held) return;
    p.shots = {centre: held, corners: []}; s.stage = 'corner1'; s.fireAt = s.time; s.shotId++;
    fx(g, 'lined', {step: 0}); phoneCue(g, id, 'game.hit', {low: .75, high: .9, durationMs: 60});
    say(g, `Now the target at the ${cornerName(lineupTargets(s)[0])}.`);
  } else if (cornerIndex(s) >= 0) {
    if (!fireKey || !sensing) return;
    const k = cornerIndex(s), targets = lineupTargets(s);
    if (!p.shots?.centre || (p.shots.corners?.length ?? 0) !== k) {calibrate(g); return;}
    const held = heldPose(g);
    if (!held) return;
    s.fireAt = s.time; s.shotId++; phoneCue(g, id, 'game.hit', {low: .75, high: .9, durationMs: 60});
    p.shots.corners.push(held);
    if (k + 1 < targets.length) {
      s.stage = 'corner' + (k + 2); fx(g, 'lined', {step: k + 1});
      say(g, `Now the target at the ${cornerName(targets[k + 1])}.`);
      return;
    }
    // The shots say which line of the phone is the barrel, however it is held: the one that
    // tipped down from the top left target to the bottom right one.
    const shots = p.shots.corners, opposite = targets.length === 4 ? 2 : 1;
    const axis = aimBarrel(p.shots.centre, shots[0], shots[opposite]);
    const centre = remoteAim(p.shots.centre, axis), corners = shots.map(q => remoteAim(q, axis)), first = corners[0], second = corners[opposite];
    // The gun is never refused for shots that were too close together: a side the phone hardly
    // moved along is taken from the other side and the shape of the picture, the screen is never
    // taken smaller than a hand can aim at, and the player is told how to aim.
    const map = centre && corners.every(Boolean) ? aimMap(corners, {centre, targets, aspect: VIEW.aspect, least: {width: RULES.leastWide * DEG, height: RULES.leastTall * DEG}}) : null;
    if (!map) {
      // A shot far to one side of straight ahead (more than 80°): the phone was not facing the screen.
      s.stage = 'centre'; p.shots = null; fx(g, 'lined', {step: -1}); phoneCue(g, id, 'game.warning', {low: .25, high: 0, durationMs: 90});
      say(g, 'Face the screen, then start again with the target in the middle.');
      return;
    }
    // What the line-up measured: how large the screen looks from here, in degrees.
    // (The whole screen is 1 / map.x of the wall wide and 1 / map.y tall, one unit away.)
    const degrees = size => Math.round(2 * Math.atan(size / 2) / DEG * 10) / 10;
    // ...and what the phone itself did, before any least size: how far it turned right and tipped
    // down from the second target to the third, and how far above level it pointed at the first.
    const turned = angle => Math.round(Math.atan2(Math.sin(angle), Math.cos(angle)) / DEG * 10) / 10;
    s.axis = axis; s.map = map; s.calibrated = true; p.shots = null;
    s.lineup = {id: (s.lineup?.id || 0) + 1, axis, wide: degrees(1 / map.x), tall: degrees(1 / map.y), short: (map.short?.x ? 'x' : '') + (map.short?.y ? 'y' : ''),
      right: turned(second.yaw - first.yaw), down: turned(first.pitch - second.pitch), level: turned(centre.pitch)};
    fx(g, 'lined', {step: 'done'});
    if (s.after === 'over') {s.stage = 'over'; say(g, 'Gun lined up.');} else countdown(g, s.after);
    if (map.short) say(g, 'Tip: aim by turning the phone itself. Moving your hand sideways does not move the crosshair.');
  } else if (s.stage === 'play') {
    if (s.mode !== 'remote' && edge(9)) {s.stage = 'paused'; fx(g, 'pause'); say(g, 'Paused.'); return;}
    if (s.gun === 'gatling') gatling(g, fireHeld, fireKey, step); else if (fireKey) fire(g);
  } else if (s.stage === 'paused') {
    if (edge(9) || fireKey) countdown(g, 'resume');
  } else if (s.stage === 'over') {
    if (fireKey && s.time - s.fireAt >= RULES.between) menuShot(g);
  }
}

function advance(g, h) {
  const s = g.public;
  if (running(s)) town.move(g, h);
  if (s.stage === 'countdown') {
    const before = Math.ceil(s.count - 1e-9);
    s.count = Math.max(0, s.count - h);
    const now = Math.ceil(s.count - 1e-9);
    if (now !== before && now > 0) fx(g, 'count', {n: now});
    if (s.count === 0) {
      if (s.after === 'round') newRound(g);
      s.stage = 'play'; fx(g, 'go'); say(g, s.after !== 'round' ? 'Back in the round.' : running(s) ? 'Shoot the outlaws before they shoot you.' : 'Shoot the cans off the fence.');
    }
    return;
  }
  // Cans keep falling behind the results; nothing else moves while the gun is being lined up.
  if (!['play', 'over'].includes(s.stage)) return;
  if (running(s)) town.advance(g, h);
  else for (let i = s.targets.length - 1; i >= 0; i--) {
    const t = s.targets[i];
    if (t.phase === 'rise') {if (s.time - t.born >= RULES.rise) t.phase = 'rest';}
    else if (t.phase === 'air') {
      t.vy -= RANGE.gravity * h; t.x += t.vx * h; t.y += t.vy * h; t.z += t.vz * h; t.turn += t.spin * h;
      // The sides of the range lean a can back in, so a good run stays on the screen.
      if (t.x < RANGE.left) t.vx += (RANGE.left - t.x) * 30 * h; else if (t.x > RANGE.right) t.vx -= (t.x - RANGE.right) * 30 * h;
      if (t.z < RANGE.back) {t.z = RANGE.back; t.vz = 0;}
      if (t.y <= CAN.radius && t.vy < 0) {
        t.y = CAN.radius;
        if (t.vy < -1.4) {fx(g, 'land', {x: t.x, z: t.z, hard: Math.min(1, -t.vy / 6)}); t.vy *= -.3; t.vx *= .55; t.vz *= .55; t.spin *= .45;}
        else {t.phase = 'down'; t.downAt = s.time; t.vx = t.vy = t.vz = t.spin = 0;}
      }
    } else if (t.phase === 'down' && s.time - t.downAt > 1.2) s.targets.splice(i, 1);
  }
  if (s.stage !== 'play') return;
  s.clock = Math.max(0, s.clock - h);
  if (s.reload > 0) {
    s.reload = Math.max(0, s.reload - h);
    // The cylinder is heard in the hand: a tick as each chamber fills (every other one in a quick
    // reload), sound only so the phone does not buzz all through a reload, then the clack that
    // closes it, which is felt too.
    const p = g.secret, id = s.players[0].id, filled = Math.floor((1 - s.reload / (s.reloadTime || RULES.reload)) * RULES.shots), each = s.reloadTime < RULES.reload ? 2 : 1;
    while ((p.reloadTicks || 0) < Math.min(filled, RULES.shots - 1)) {p.reloadTicks = (p.reloadTicks || 0) + 1; if (p.reloadTicks % each === 0) phoneCue(g, id, 'game.dial', null, {vibrate: false});}
    if (s.reload === 0) {s.ammo = s.gun === 'gatling' ? RULES.gatling.shots : RULES.shots; p.reloadTicks = 0; fx(g, 'loaded'); phoneCue(g, id, 'game.unlock', {low: .32, high: .28, durationMs: 55});}
  }
  if (!running(s)) {
    for (let i = s.queue.length - 1; i >= 0; i--) if (s.time >= s.queue[i].at) {toss(g, s.queue[i].side); s.queue.splice(i, 1);}
    const busy = s.queue.length || s.targets.some(t => ['rise', 'rest', 'air'].includes(t.phase));
    if (busy) s.waveAt = null; else {s.waveAt ??= s.time + .55; if (s.time >= s.waveAt) {s.waveAt = null; wave(g);}}
  }
  if (s.clock === 0) {
    const record = s.score > s.best;
    s.best = Math.max(s.best, s.score); s.stage = 'over'; s.queue = []; s.reload = 0; s.ammo = RULES.shots; s.gun = 'revolver'; s.crate = false; s.heat = 0;
    if (running(s)) town.endRound(g);
    else for (const t of s.targets) if (t.phase === 'rest' || t.phase === 'rise') {t.phase = 'down'; t.downAt = s.time - .5;}
    fx(g, 'over', {record}); phoneCue(g, s.players[0].id, 'game.unlock', {low: .5, high: .8, durationMs: 180});
    say(g, record ? `Time! A new best: ${s.score}.` : `Time! ${s.score} points.`);
  }
}

export function step(g, inputs, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const s = g.public, p = g.secret;
  if (!s.connected) return;
  readInput(g, inputFor(inputs, s.players[0].id), dt);
  p.clock = (p.clock || 0) + Math.min(dt, .25);
  while (p.clock >= 1 / 120 - 1e-10) {s.time += 1 / 120; advance(g, 1 / 120); p.clock -= 1 / 120;}
  aimNow(g, dt);
  if (running(s)) s.lock = town.lockAt(s);
  g.revision++;
}
/** The crosshair for this step: where the gun pointed a moment ago, between the phone's own
 *  samples, and the pose a picture carries on from. */
function aimNow(g, dt = 0) {
  const s = g.public, p = g.secret;
  if (s.mode !== 'remote' || !s.pointing || !s.calibrated) {s.drawPose = null; return;}
  // In Run and Gun Demo's first person the view is the phone: its pose is drawn a little in the past,
  // as far as the samples have lately come late, so that the late, bursty samples of Wi-Fi give a
  // smooth view (followPose, town-view.mjs); elsewhere 25 ms back.
  const first = running(s) && ['countdown', 'play', 'paused'].includes(s.stage);
  const pose = first ? followPose(p.poses, s.time, p.follow ||= {}, dt) : poseAt(p.poses, s.time - POSE_DELAY), pointing = pose && remoteAim(pose.q, s.axis);
  if (!pointing) {s.drawPose = null; return;}
  const at = aimPoint(s.map, pointing);
  // Run and Gun Demo plays first person: the phone points the view and the crosshair stays in the
  // middle (town.move). On its results screen the crosshair is a pointer again.
  if (at && first) {p.look = at; s.aim = [.5, .5];}
  else if (at) s.aim = at.map(n => clamp(n, RULES.edge, 1 - RULES.edge));
  s.drawPose = {q: [...pose.q], omega: pose.omega};
}

export function view(g, id) {
  const s = g.public, about = describing(s), run = running(s), on = s.mode === 'remote' && s.motion.receiving, lined = lining(s);
  const unavailable = s.motion.tilt === 'unavailable', denied = s.motion.tilt === 'denied';
  const seconds = Math.ceil(s.clock - 1e-9), time = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const count = n => String(n).length <= 9 ? String(n) : n.toExponential(2);
  const ammo = s.reload > 0 ? 'RELOADING' : s.gun === 'gatling' ? `GATLING ${s.ammo}` : `SHOTS ${'I'.repeat(s.ammo)}${'.'.repeat(RULES.shots - s.ammo)}`;
  const lcd = s.stage === 'centre' ? (s.mode !== 'remote' ? (run ? ['GET READY', 'LEFT STICK WALKS', 'RIGHT STICK LOOKS'] : ['GET READY', 'STICK AIMS', 'A FIRES']) : on ? ['AIM AT THE TARGET', 'IN THE MIDDLE', 'THEN PRESS FIRE'] : unavailable ? ['NO MOTION HERE', 'DRAG THE AIM GLASS', 'FIRE TO START'] : denied ? ['ALLOW MOTION', 'IN YOUR BROWSER', 'OR FIRE TO START'] : ['TAP MOTION ON PHONE', 'OR DRAG THE GLASS', 'AND FIRE TO START'])
    : cornerIndex(s) >= 0 ? ['NOW THE TARGET', `AT THE ${cornerName(lineupTargets(s)[cornerIndex(s)]).toUpperCase()}`, 'THEN PRESS FIRE']
    : s.stage === 'countdown' ? ['GET READY', String(Math.max(1, Math.ceil(s.count - 1e-9))), s.after === 'resume' ? `SCORE ${count(s.score)}` : run ? 'STICK WALKS' : 'SHOOT THE CANS']
    : s.stage === 'paused' ? ['PAUSED', `SCORE ${count(s.score)}`, s.mode === 'keyboard' ? 'ENTER TO GO ON' : 'START TO GO ON']
    : s.stage === 'over' ? ['TIME UP', `SCORE ${count(s.score)}`, `BEST ${count(s.best)}`]
    : [`SCORE ${count(s.score)}`, ammo, `TIME ${time}`];
  const shared = {id: about.id, title: about.name, playerId: id, phase: s.phase, modes: about.modes, motion: 'remote', labels: 'standard',
    instruments: {lcd: lcd.map(line => line.slice(0, 20))}};
  if (s.mode !== 'remote') return {...shared, kind: 'gamepad', layout: 'full', start: true, completeControls: true, hint: about.instructions[s.mode],
    captions: {'face.south': 'Fire', 'trigger.right': 'Fire', 'face.west': 'Centre', 'menu.start': 'Pause', ...(run ? {'stick.left': 'Walk', 'dpad': 'Walk', 'stick.right': 'Look'} : {'stick.left': 'Aim', 'dpad': 'Aim'})},
    faceLabels: {'face.south': 'A', 'face.east': 'B', 'face.west': 'X', 'face.north': 'Y'}};
  const corners = lineupTargets(s).length;
  const hint = `${run ? RUN_HINT : HOLD_HINT} ${lined ? 'Hold your phone the way you will play, point it at each target on the screen and press FIRE.' : on ? `Moved, or the aim is off? Aim at the middle of the screen and press CENTER, then shoot the ${corners === 4 ? 'four' : 'two'} corner targets. CALIBRATE starts all ${corners === 4 ? 'five' : 'three'} targets again.` : unavailable ? 'No motion sensors on this page. Drag the aim glass and press FIRE.' : denied ? 'Allow motion in your browser, then tap MOTION. You can also drag the aim glass.' : 'Tap MOTION on your phone. You can also drag the aim glass.'}`;
  // Run and Gun Demo asks for the stick under the other thumb: at the far end of a phone held
  // like a gun, apart from the keys.
  // During a line-up with motion on, the target to point at: the Remote's aim glass shows a person
  // aiming at that spot of the screen.
  const target = lined && on ? (s.stage === 'centre' ? [.5, .5] : lineupTargets(s)[cornerIndex(s)]) : null;
  return {...shared, kind: 'remote', hand: s.hand, stick: run, ...(run ? {stickHand: 'other'} : {}), hold: 'point', hint,
    ...(target ? {aimAt: [...target]} : {}),
    buttons: [{id: 'face.south', label: 'Fire'}, {id: 'face.east', label: 'Calibrate'}]};
}

export function connect(host, game, options = {}) {
  const id = game.public.players[0].id, chosen = options.modes?.[id];
  if (MODES.includes(chosen) && chosen !== game.public.mode) {game.public.mode = chosen; if (chosen === 'remote') calibrate(game); else if (game.public.stage === 'centre') countdown(game, 'round');}
  const status = () => {
    const p = host.players.get(id);
    // Older Remotes reached full throw early and needed a quiet center in the game.
    const app = p?.app;
    const minimum = app?.platform === 'web' ? '0.31.0' : ['ios','android'].includes(app?.platform) ? '1.23.0' : null;
    game.secret.shapedStick = !!minimum && compareVersions(app.version,minimum) >= 0;
    if (p?.motion) event(game,p.id,'motion-state',p.motion);
  };
  const binding = connectGame(host, game, {definition: describing(game.public), step(g, inputs, dt) {status(); step(g, inputs, dt);}, event, view}, options);
  // connectGame keeps only the newest input. Keep every sample the phone sends as well, placed
  // on the game's clock by the phone's own time (as Racket Demo does): the crosshair then moves
  // with each of them, and a shot is judged at the moment its key went down.
  const onInput = ({playerId, input, time}) => {
    if (playerId !== id || !game.public.connected || game.public.mode !== 'remote' || !validQ(input.motion?.orientation) || !Number.isFinite(time)) return;
    const p = game.secret, source = time / 1000, candidate = game.public.time + 1 / 60 - source;
    if (!Number.isFinite(p.poseClock) || Math.abs(candidate - p.poseClock) > .25) {p.poses = []; p.pressAt = null; p.poseClock = candidate;}
    else {
      // Follow a lower latency at once, and a host clock that runs ahead of the phone's slowly
      // (at most 5% of the phone time since the previous sample).
      const creep = Math.max(0, Math.min(.25, source - (p.clockSource ?? source))) * .05, next = Math.min(candidate, p.poseClock + creep);
      if (next !== p.poseClock) {const shift = next - p.poseClock; for (const pose of p.poses) pose.t += shift; if (Number.isFinite(p.pressAt)) p.pressAt += shift; p.poseClock = next;}
    }
    p.clockSource = source; p.timedMotion = true;
    recordPose(game, input, source + p.poseClock, true);
  };
  const subscription = host.on('input', onInput), close = binding.close;
  binding.close = () => {if (typeof subscription === 'function') subscription(); else host.off?.('input', onInput); close();};
  status();
  binding.setMode = (player, mode, {hand} = {}) => {
    const s = game.public;
    if (player !== id || !MODES.includes(mode)) return false;
    if (hand !== undefined && (mode !== 'remote' || !['left', 'right'].includes(hand))) return false;
    if (hand) s.hand = hand;
    if (s.mode !== mode) {
      s.mode = mode; Object.assign(game.secret, {poses: [], poseClock: null, clockSource: null, timedMotion: false, pressAt: null, keyDown: false, free: [...s.aim]}); s.drawPose = null;
      // A stick needs no lining up; a phone that starts pointing does.
      if (mode === 'remote') {s.calibrated = false; s.map = null; calibrate(game);}
      else if (lining(s)) {if (s.after === 'over') s.stage = 'over'; else countdown(game, s.after);}
    }
    binding.sync(true); return true;
  };
  return binding;
}

// A host using createScene gets the registered 3D scene. A plain 2D host can use render()
// directly too; loading Three.js happens only in a browser, never in the simulation.
const renderers = new WeakMap();
export function render(ctx, state, options = {}) {
  if (options.fx?.draw) {options.fx.draw('top', ctx); return;}
  let entry = renderers.get(ctx);
  if (!entry) {
    entry = {}; renderers.set(ctx, entry);
    entry.ready = (options.variant === 'run' ? import('./town-scene.mjs') : import('./shooter-scene.mjs')).then(m => {entry.renderer = m.createRenderer();}).catch(error => {entry.error = error;});
  }
  if (entry.renderer) {entry.renderer.draw(ctx, state?.public || state, options); return;}
  ctx.fillStyle = '#f3e3c4'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = '#3b2a20'; ctx.font = '600 24px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(entry.error ? 'Turn on WebGL in your browser, then reload.' : 'Opening the range…', ctx.canvas.width / 2, ctx.canvas.height / 2);
}
