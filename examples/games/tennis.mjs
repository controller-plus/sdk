// Rally Court. Metres, Y up, near team at +Z, net at Z = 0. The simulation never reads a wall clock.
// The phone is the racket: its centred orientation turns the drawn racket 1:1, and the face picks the
// shot with the Racket Demo's own aim (racket-assist.mjs). The game runs your player to the ball and
// meets it for you; a swing or a key inside the timing window hits. Power and timing only add.
//
// The star target: a gold ring in one deep corner of each side's target court. A rally shot whose
// first bounce lands in it earns that side a star (kept apart from the tennis score) and makes the
// hitter's next shot a fireball: faster, and harder for the CPU to return. That side's ring then
// rests for its next two shots and comes back in the other corner; it also changes corners every
// point. Going for it is a choice: the ring is not always where the open court is.
import {base, clamp, end, inputFor, movement, connectGame, phoneCue} from './common.mjs';
import {multiplyQuaternion, rotateVector, createRemoteHand, updateRemoteHand} from '../../src/remote.mjs';
import {sceneOrientation, sceneVelocity, HEAD_LEVER} from './racket-pose.mjs';
import {ASSIST, AIM, faceAngles, lift, wallAim, COURT as WALL} from './racket-assist.mjs';

export const definition = {
  id: 'rally-court', name: 'Rally Court', genre: '3D tennis',
  description: 'Your phone is the racket. Turn it to aim, swing it to hit, land shots in the gold star ring for a fireball, and win a quick match against a friend or a bot.',
  players: '1–4', minPlayers: 1, maxPlayers: 4, bots: true,
  types: ['Single player', 'Multiplayer'], modes: ['remote', 'gamepad'], motion: 'remote',
  renderer: 'tennis-3d', privateView: 'remote', duration: 180,
  features: ['tilt', 'rumble', 'lcd', 'sound'],
  controls: {primary: 'swing', secondary: 'lob', serve: 'face.south', aim: ['motion', 'stick.left'], motion: 'remote'},
  // The same in a few words, for a list beside the game: what to press, and what it does.
  help: {
    remote: [['Turn', 'Aim'], ['Swing', 'Hit as the ball arrives'], ['Tip back', 'Lob'], ['Gold ring', 'A star, then a fireball'], ['CENTER', 'Straighten the racket']],
    gamepad: [['A', 'Serve and hit'], ['B', 'Lob'], ['Left stick', 'Aim'], ['Gold ring', 'A star, then a fireball'], ['START', 'Play again']],
    keyboard: [['Space', 'Serve and hit'], ['Shift', 'Lob'], ['← →', 'Aim'], ['Gold ring', 'A star, then a fireball'], ['Enter', 'Play again']]
  },
  instructions: {
    remote: 'Tap MOTION and allow access, then hold the phone like a racket handle: top up, screen facing you. Your racket follows the phone. Turn it to aim, swing it as the ball reaches you. Your player runs for you. Tip the phone back to lob. Turn toward the gold ring on the far court: a shot that lands in it earns a star and makes your next shot a fireball. With motion off, drag the glass to aim and tap Swing. CENTER sets straight ahead.',
    gamepad: 'Press A to serve. Press A as the ball comes to hit it; B lobs. The left stick or D-pad aims: aim at the gold ring on the far court for a star and a fireball next shot. Your player runs for you. A or START plays again.',
    keyboard: 'Press Space to serve. Press Space as the ball comes to hit it; Shift lobs. Arrows or A and D aim: aim at the gold ring on the far court for a star and a fireball next shot. Your player runs for you. Enter plays again.',
  },
};
// A full positional map keeps gamepad labels stable, including a saved A/B swap.
const PAD_LABELS = {'face.south': 'A', 'face.east': 'B', 'face.west': 'X', 'face.north': 'Y'};
export const COURT = Object.freeze({singles: 4.115, doubles: 5.485, baseline: 11.885, service: 6.4, net: .96});
const H = 1 / 120, GRAVITY = 9.81, BALL_R = .12, BOUNCE = .72, SKID = .74, DEG = Math.PI / 180;
/** The deepest point behind a baseline where a player meets the ball, and the height they wait for. */
const DEEP = COURT.baseline + 1.4, MEET_HEIGHT = 1.15, REACH = .85;
/** Live stroke, read as the Racket Demo reads it: the speed of the racket head (the phone's spin
 *  times its lever, plus the hand's own movement), in m/s. A stroke starts at 1.2 m/s, the Racket
 *  Demo's swing threshold, and ends after 60 ms below 0.85. Power grows with the peak head speed. */
const STROKE = {start: 1.2, stop: .85, lead: .1};
export const strokePower = peak => clamp((peak - 1) / 5, .2, 1);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
/** The racket head's speed for one sensor frame: the Racket Demo's measuredHead, from the gyro. */
export function headSpeed(q, gyro, handVelocity = [0, 0, 0]) {
  const omega = sceneVelocity(rotateVector(q, gyro)), lever = rotateVector(sceneOrientation(q), [0, HEAD_LEVER, 0]);
  return Math.hypot(...cross(omega, lever).map((v, i) => v + (handVelocity[i] || 0)));
}
/** Timing words, the Racket Demo's: within 50 ms Perfect, past 90 ms Early or Late, between them Good. */
const timingLabel = t => Math.abs(t) < .05 ? 'Perfect' : t < -.09 ? 'Early' : t > .09 ? 'Late' : 'Good';
/** The TV shows the ball about a tenth of a second after the game moves it (snapshot smoothing and
 *  transport), so a swing at what you see is timed against that moment and the windows stay open as long. */
export const SEEN = .1;
const SKILL = {easy: {speed: 6.2, error: .15}, normal: {speed: 7.4, error: .08}, hard: {speed: 8.6, error: .035}};
const FLIP = [0, 1, 0, 0]; // half a turn about Y: the far team faces +Z
const signFor = team => team === 0 ? 1 : -1;
/** The star ring: its depth from the net, radius (m), and what a fireball does to the next shot. */
export const STAR = {depth: 9.3, r: 1.2, flight: .82, power: .95, botError: .25, rest: 2};
const opponent = team => 1 - team;
// + 0 turns -0 into 0, so a saved game restores to exactly the same state.
const r3 = n => Math.round(n * 1000) / 1000 + 0;
const r4 = n => Math.round(n * 10000) / 10000 + 0;
const lerp = (a, b, t) => a + (b - a) * t;
const playerById = (s, id) => s.players.find(p => p.id === id);
const validQ = q => Array.isArray(q) && q.length === 4 && q.every(Number.isFinite) && Math.abs(Math.hypot(...q) - 1) < .02;
const validVector = v => Array.isArray(v) && v.length === 3 && v.every(n => Number.isFinite(n) && Math.abs(n) <= 100);
const netTop = x => COURT.net + .14 * Math.min(1, (x / 5.8) ** 2);

/** First to three games. No advantage: at 40–40 the next point wins the game. */
export function scoreLabels(s) {
  return s.points.map(n => ['0', '15', '30', '40'][Math.min(n, 3)]);
}
export const decidingPoint = s => s.points[0] === 3 && s.points[1] === 3;
/** Service changes every game and rotates through every seat. */
export function serverFor(s) {return s.serveOrder[s.serverIndex % s.serveOrder.length];}

function cue(g, type, values = {}) {
  const s = g.public;
  s.effects.push({...values, id: ++s.effectId, type, at: s.time});
  if (s.effects.length > 24) s.effects.shift();
}

export function create(players, seed, options = {}) {
  if (!players.length || players.length > 4 || new Set(players.map(p => p.id)).size !== players.length) throw new Error('Choose one to four different players.');
  const doubles = options.mode === 'doubles' || players.length > 2;
  const roster = players.map(p => ({...p}));
  for (let n = roster.length; n < (doubles ? 4 : 2); n++) {
    let id = `rally-bot-${n}`;
    while (roster.some(p => p.id === id)) id += '-cpu';
    roster.push({id, name: ['Luca', 'Mina', 'Otto', 'Tess'][n], bot: true});
  }
  const g = base(definition.id, roster, seed), s = g.public;
  Object.assign(s, {
    renderer: definition.renderer, mode: doubles ? 'doubles' : 'singles', countdown: 2,
    difficulty: Object.hasOwn(SKILL, options.difficulty) ? options.difficulty : 'normal',
    court: {...COURT, halfWidth: doubles ? COURT.doubles : COURT.singles},
    games: [0, 0], points: [0, 0], serverIndex: 0,
    serveOrder: roster.map(p => p.id), server: roster[0].id, serveSide: 1,
    rallyPhase: 'serve', rally: 0, bestRally: 0, pointId: 0, point: null, pointTimer: 0,
    serveAge: 0, effects: [], effectId: 0, lastShot: null, meet: null,
    ball: {x: 0, y: 1, z: 12, vx: 0, vy: 0, vz: 0, bounces: 0, lastTeam: 0, targetTeam: 1, serve: true},
    receiver: null, teamNames: [], hits: 0,
    stars: [0, 0], starSide: [1, 1], starRest: [0, 0], starTargets: null,
  });
  s.players.forEach((p, i) => Object.assign(p, {
    team: i % 2, seat: Math.floor(i / 2), x: 0, z: signFor(i % 2) * 12, targetX: 0, targetZ: signFor(i % 2) * 12, moving: 0,
    hand: roster[i].hand === 'left' ? 'left' : 'right', swingAt: -10, swingDir: 'forehand', power: 0, quality: '', hits: 0,
    racket: null, blocked: false, face: [0, 0], aimFace: [0, 0], aimBase: null, aim: null, aimFault: null, aimTarget: -1, lob: false, speed: 0, pressAt: null,
    motionOn: false, motionStatus: 'off', stars: 0, fireball: false,
    source: roster[i].source || (p.id === 'keyboard' ? 'keyboard' : 'phone'),
    controllerMode: roster[i].controllerMode || (roster[i].source === 'gamepad' ? 'gamepad' : roster[i].source === 'keyboard' || p.id === 'keyboard' ? 'keyboard' : 'remote'),
  }));
  s.teamNames = [0, 1].map(team => s.players.filter(p => p.team === team).map(p => p.name).join(' + '));
  g.accumulator = 0;
  g.secret = {held: {}, motion: {}, lastT: {}, clock: 0, serveFrom: 0};
  resetPoint(g);
  for (const p of s.players) aimPreview(s, p);
  return g;
}

/** Where a player waits. The server stands on its right on even points; the receiver faces it
 *  diagonally; doubles partners wait at the net on the other half. */
function home(s, p, server = null) {
  const sign = signFor(p.team);
  if (server) {
    if (p.id === server.id) return [s.serveSide * sign * 1.1, sign * (COURT.baseline + .45)];
    if (p.id === s.receiver) return [s.serveSide * sign * 2.3, sign * (COURT.baseline + .6)];
    return [-s.serveSide * sign * 2.4, sign * 5.4];
  }
  if (s.mode === 'doubles') return [(p.seat ? -2.6 : 2.6) * sign, sign * (p.seat ? 5.6 : COURT.baseline + .6)];
  return [0, sign * (COURT.baseline + .6)];
}

function resetPoint(g) {
  const s = g.public;
  s.server = serverFor(s);
  const server = playerById(s, s.server);
  s.serveSide = (s.points[0] + s.points[1]) % 2 === 0 ? 1 : -1;
  // The receiver is the opponent on the diagonal; in doubles, alternate with each point.
  const receivers = s.players.filter(p => p.team !== server.team);
  s.receiver = receivers[(s.points[0] + s.points[1]) % receivers.length].id;
  for (const p of s.players) {
    [p.x, p.z] = home(s, p, server);
    p.targetX = p.x; p.targetZ = p.z; p.moving = 0; p.quality = ''; p.blocked = false;
  }
  Object.assign(s.ball, {x: server.x, y: 1.1, z: server.z, vx: 0, vy: 0, vz: 0, bounces: 0, lastTeam: server.team, targetTeam: opponent(server.team), serve: true});
  s.rallyPhase = 'serve'; s.serveAge = 0; s.rally = 0; s.point = null; s.meet = null;
  // The star rings change corners every point; an unused fireball ends with its point.
  if (s.starSide) {s.starSide = s.starSide.map(side => -side); s.starRest = [0, 0];}
  for (const p of s.players) p.fireball = false;
  starTargets(s);
  g.secret.serveFrom = g.secret.clock;
  for (const id of Object.keys(g.secret.motion)) {const m = g.secret.motion[id]; m.press = null; if (m.seg) m.seg.used = true; if (m.last) m.last.used = true;}
}

/** Award a point after a physical outcome; useful to test scoring independently of physics. */
export function scorePoint(g, team, reason = 'winner', detail = null) {
  const s = g.public;
  if (s.phase === 'end' || ![0, 1].includes(team) || s.rallyPhase === 'point') return false;
  s.stars ??= [0, 0];
  s.points[team]++;
  s.players.filter(p => p.team === team).forEach(p => p.score++);
  s.bestRally = Math.max(s.bestRally, s.rally);
  const gameWon = s.points[team] >= 4;
  let matchWon = false;
  if (gameWon) {
    s.games[team]++;
    matchWon = s.games[team] >= 3;
    s.points = [0, 0];
    if (!matchWon) s.serverIndex = (s.serverIndex + 1) % s.serveOrder.length;
  }
  s.pointId++;
  s.point = {team, reason, detail, receiver: s.meet?.playerId ?? s.receiver, game: gameWon, match: matchWon, rally: s.rally, deciding: !gameWon && decidingPoint(s)};
  s.rallyPhase = 'point'; s.pointTimer = matchWon ? 0 : gameWon ? 2.2 : 1.5; s.meet = null;
  cue(g, 'point', {team, reason, game: gameWon, match: matchWon});
  for (const p of s.players) if (!p.bot && p.team === team) phoneCue(g, p.id, 'game.pickup', {low: .25, high: .35, durationMs: 90});
  if (matchWon) {
    const winners = s.players.filter(p => p.team === team);
    end(g, {winner: winners[0].id, winners: winners.map(p => p.id), team, reason: 'games', games: [...s.games], bestRally: s.bestRally, stars: [...s.stars], scores: s.players.map(p => ({id: p.id, name: p.name, score: p.score, stars: p.stars || 0}))});
  }
  g.revision++;
  return true;
}

/** A phone's input stream ended or started again (it left, dropped or reloaded): forget its held
 *  buttons, strokes, presses and swing clock. A reloaded page's clock restarts near zero. */
export function resetInput(g, id) {
  delete g.secret.held[id]; delete g.secret.motion[id]; delete g.secret.lastT[id];
  const p = playerById(g.public, id);
  if (p) {p.motionOn = false; p.racket = null; p.speed = 0; p.aimFace = [0, 0]; p.aimBase = null; aimPreview(g.public, p);}
}

/** Lobby preview of a phone: its racket pose and aim for the near side, before any match exists. */
export function inputPreview(input = {}) {
  const q = input.motion?.orientation, live = validQ(q);
  const local = live ? sceneOrientation(q) : null;
  const turn = local ? faceAngles(rotateVector(local, [0, 0, 1]))[0] : 0;
  return {motionOn: live, racket: local ? local.map(r4) : null, speed: live && validVector(input.motion.gyro) ? r3(Math.hypot(...input.motion.gyro)) : 0,
    aim: local ? [r3(clamp(turn / AIM.side, -1.2, 1.2) * (COURT.singles - .85)), -9] : null};
}

function motionState(g, id) {
  return g.secret.motion[id] ||= {base: null, settled: null, seg: null, last: null, press: null};
}
/** Where each side's star ring is: [x, z] on the court that side hits into. */
export function starTargets(s) {
  s.stars ??= [0, 0]; s.starSide ??= [1, 1]; s.starRest ??= [0, 0];
  const side = s.court.halfWidth - .85;
  return s.starTargets = [0, 1].map(team => [r3(s.starSide[team] * side * signFor(team)), r3(-signFor(team) * STAR.depth)]);
}
/** The court target index that is furthest from the receiving opponents: the open court. */
function openTarget(s, p) {
  const others = s.players.filter(q => q.team !== p.team);
  const side = s.court.halfWidth - .85;
  let best = 1, far = -1;
  for (const i of [0, 1, 2]) {
    const x = (i - 1) * side * signFor(p.team);
    const gap = Math.min(...others.map(q => Math.abs(q.x - x)));
    if (gap > far + .4) {far = gap; best = i;}
  }
  return best;
}
/**
 * The Racket Demo's wall aim, laid on the opponent's court. Its wall targets left, middle and right
 * become deep corners and the middle; its rise becomes depth. Same angles, faults and target pull.
 */
export function courtAim(s, p, face, {base = 0, quality = .6, power = 0, scatter = null} = {}) {
  // The star corner is the lit target: aim near it and the racket helps you there.
  const lit = s.starSide && !s.starRest?.[p.team] ? (s.starSide[p.team] > 0 ? 2 : 0) : openTarget(s, p);
  const aim = wallAim(face[0], face[1], {base, lit, quality, power, scatter});
  const sign = signFor(p.team), half = s.court.halfWidth, side = half - .85;
  const lob = !aim.fault && lift(face[1], base) > 14 * DEG;
  let x, depth;
  if (aim.fault === 'WIDE') {x = Math.sign(aim.point[0]) * (half + 1.3); depth = 8.5;}
  else if (aim.fault === 'LONG') {x = clamp(aim.point[0] / WALL.targets[2][0] * side, -half, half); depth = COURT.baseline + 2.6;}
  else if (aim.fault === 'NET') {x = clamp(aim.point[0] / WALL.targets[2][0] * side, -half, half); depth = 0;}
  else {
    x = clamp(aim.point[0] / WALL.targets[2][0] * side, -half + .3, half - .3);
    depth = lob ? 10.3 : clamp(9 + (aim.point[1] - WALL.targets[1][1]) * 1.25, 6.4, COURT.baseline - .45);
  }
  // Facing −Z, the near team's right is +X; the far team faces +Z, so its right is −X.
  return {x: x * sign, z: -sign * depth, fault: aim.fault, target: aim.target, lob, pull: aim.pull || 0};
}
/** Where a serve from this player lands: always in the diagonal box; the face picks wide or the middle. */
function serveTarget(s, p, face, power) {
  const sign = signFor(p.team), box = -s.serveSide * sign, turn = clamp(face[0] / (AIM.side * 1.2), -1, 1) * sign;
  return [box * clamp(2 + turn * box * 1.2, .55, COURT.singles - .45), -sign * clamp(5.3 - power * .4, 4.2, 5.9)];
}
function aimPreview(s, p) {
  if (s.server === p.id && s.rallyPhase === 'serve') {
    const [x, z] = serveTarget(s, p, p.aimFace || [0, 0], .5);
    p.aim = [r3(x), r3(z)]; p.aimFault = null; p.aimTarget = -1; p.lob = false;
    return;
  }
  const m = courtAim(s, p, p.aimFace || [0, 0], {base: p.aimBase ?? 0});
  p.aim = [r3(m.x), r3(m.z)]; p.aimFault = m.fault; p.aimTarget = m.target; p.lob = m.lob;
}

function readPlayer(g, p, input, dt) {
  const s = g.public, m = motionState(g, p.id), clock = g.secret.clock;
  const a = (input.buttons?.[0] || 0) > .5, b = (input.buttons?.[1] || 0) > .5, held = g.secret.held[p.id] || {a: false, b: false};
  if (a && !held.a) m.press = {at: clock, lob: false, used: false};
  if (b && !held.b) m.press = {at: clock, lob: true, used: false};
  // Every key press shows on the TV at once: a practice swing when it does not hit a ball.
  if (a && !held.a || b && !held.b) p.pressAt = r3(s.phase === 'countdown' ? -s.countdown : s.time);
  g.secret.held[p.id] = {a, b};
  const q = input.motion?.orientation, live = p.controllerMode === 'remote' && validQ(q);
  p.motionOn = live;
  if (live) {
    const local = sceneOrientation(q);
    p.racket = (p.team === 0 ? local : multiplyQuaternion(FLIP, local)).map(r4);
    // The hand model (as in the Racket Demo) adds the arm's own push to the wrist's spin.
    const motion = {orientation: q, gyro: validVector(input.motion.gyro) ? input.motion.gyro : [0, 0, 0], accel: validVector(input.motion.accel) ? input.motion.accel : [0, 0, 0]};
    m.hand = updateRemoteHand(m.hand || createRemoteHand({hand: p.hand}), {input: {motion}, time: clock * 1000});
    const handVelocity = sceneVelocity(m.hand.velocity || [0, 0, 0]).map(v => clamp(v, -6, 6));
    const spin = Math.hypot(...motion.gyro), speed = headSpeed(q, motion.gyro, handVelocity);
    p.speed = r3(speed);
    const face = faceAngles(rotateVector(local, [0, 0, 1])), limit = 35 * DEG;
    p.face = face.map(r4);
    // Rise is measured from the player's own resting lean, learned while the phone is calm.
    if (m.base === null) {if (spin < 1) m.base = clamp(face[1], -limit, limit);}
    else if (spin < 1) m.base += (clamp(face[1], -limit, limit) - m.base) * (1 - Math.exp(-dt / 4));
    // A swing whips the phone through every angle; the aim is the face as it was last held calmly.
    const calm = spin < 1.2;
    if (calm && Math.abs(face[0]) <= 45 * DEG) m.settled = {face: [...face], at: clock};
    const heldFault = calm && wallAim(face[0], face[1], {base: m.base ?? 0}).fault;
    p.aimFace = (calm && (Math.abs(face[0]) <= 45 * DEG || heldFault) ? face : m.settled && clock - m.settled.at < 1.5 ? m.settled.face : [0, m.base ?? 0]).map(r4);
    p.aimBase = m.base === null ? null : r4(m.base);
    // A stroke starts at 1.2 m/s of head speed and ends after 60 ms below 0.85. Like the Racket
    // Demo, it keeps the aim that was set before it began: the swing only adds power.
    const seg = m.seg;
    m.speed = speed;
    if (seg) {
      if (speed > seg.peak) {seg.peak = speed; seg.peakAt = clock; seg.peakFace = face.map(r4);}
      if (speed < STROKE.stop) {seg.lowSince ??= clock; if (clock - seg.lowSince >= .06) {m.last = {...seg, end: clock}; m.seg = null;}}
      else seg.lowSince = null;
      if (m.seg && clock - seg.start > .9) {m.last = {...seg, end: clock}; m.seg = null;}
    } else if (speed >= STROKE.start) m.seg = {start: clock, peak: speed, peakAt: clock, peakFace: face.map(r4), lowSince: null, used: false, face: [...p.aimFace], base: m.base ?? 0};
  } else {
    p.racket = null; p.speed = 0; m.seg = null; m.hand = null; m.speed = 0;
    // Touch, stick and keys: the stick or the glass turns the face, up to a side target and a little more.
    const [mx] = movement(input), px = clamp(Number(input.axes?.[2]) || 0, -1, 1);
    p.aimFace = [r4((Math.abs(mx) > .05 ? mx : px) * 24 * DEG), 0];
    p.aimBase = 0; m.base = null;
  }
  aimPreview(s, p);
}

export function event(g, id, name, payload = {}) {
  const s = g.public, p = playerById(s, id);
  if (p && name === 'connection') {resetInput(g, id); return true;}
  if (!p || p.bot || s.phase === 'end') return false;
  if (name === 'remote-center') {
    if (!Number.isFinite(payload.t) || payload.t < 0) return false;
    const m = motionState(g, id); m.base = null; m.settled = null; m.seg = null;
    p.aimFace = [0, 0]; p.aimBase = null; aimPreview(s, p);
    return true;
  }
  if (name === 'flick') return ['up', 'forward', 'down'].includes(payload.dir) && Number.isFinite(payload.power) && Number.isFinite(payload.t) && payload.t >= 0;
  if (name !== 'swing' || !Number.isFinite(payload.power) || payload.power < 0 || payload.power > 1 || !Number.isFinite(payload.speed) || payload.speed < 0 || payload.speed > 200 || !Number.isFinite(payload.t) || payload.t < 0 || !['forehand', 'backhand', 'overhead', 'underhand'].includes(payload.dir) || !['left', 'right'].includes(payload.hand)) return false;
  if ((g.secret.lastT[id] ?? -1) >= payload.t) return false;
  g.secret.lastT[id] = payload.t;
  p.hand = payload.hand;
  // The phone reports a swing after it ends. Live sensor frames normally found it already; this
  // covers a phone whose frames were thinned, as a stroke that peaked a moment ago.
  const m = motionState(g, id), clock = g.secret.clock;
  if (!m.seg && !(m.last && clock - m.last.end < .25)) m.last = {start: clock - .16, peak: Math.max(STROKE.start, payload.speed * HEAD_LEVER), peakAt: clock - .08, end: clock, lowSince: null, used: false, face: [...p.aimFace], base: p.aimBase ?? 0};
  return true;
}

/** One physics step, shared by the game and its predictions so they cannot disagree. True on a bounce. */
export function fly(b, dt) {
  b.x += b.vx * dt; b.z += b.vz * dt; b.y += b.vy * dt - GRAVITY / 2 * dt * dt; b.vy -= GRAVITY * dt;
  if (b.y >= BALL_R) return false;
  b.y = BALL_R; b.vy = Math.abs(b.vy) * BOUNCE; b.vx *= SKID; b.vz *= SKID; b.bounces = (b.bounces || 0) + 1;
  return true;
}
function inBounds(s, b, x, z) {
  if (z * signFor(b.targetTeam) <= 0) return false;
  if (b.serve) {
    const server = playerById(s, s.server), sign = signFor(server.team);
    return Math.abs(z) <= COURT.service && Math.abs(x) <= COURT.singles && x * s.serveSide * sign <= 0;
  }
  return Math.abs(x) <= s.court.halfWidth && Math.abs(z) <= COURT.baseline;
}
/** Where and when the receiving team should meet the ball: after its bounce, at waist height or
 *  as it passes the deepest playing point. Null when it will not land in. */
function predictMeet(s) {
  const b = s.ball, sim = {x: b.x, y: b.y, z: b.z, vx: b.vx, vy: b.vy, vz: b.vz, bounces: 0};
  let t = 0, landing = null;
  for (let i = 0; i < 1600; i++) {
    const oldZ = sim.z, bounced = fly(sim, 1 / 240); t += 1 / 240;
    if (oldZ * sim.z <= 0 && oldZ !== sim.z && sim.y < netTop(sim.x) + BALL_R * .5) return null;
    if (bounced) {
      if (landing) return null;
      landing = [sim.x, sim.z];
      if (!inBounds(s, b, sim.x, sim.z)) return null;
    }
    if (landing && ((sim.vy < 0 && sim.y <= MEET_HEIGHT) || Math.abs(sim.z) >= DEEP)) return {at: s.time + t, x: sim.x, y: sim.y, z: sim.z, landing};
  }
  return null;
}
function standFor(p, point, halfWidth) {
  const sign = signFor(p.team), right = sign * (p.hand === 'left' ? -1 : 1);
  if (point.y > 1.9) return {x: point.x - right * .35, z: point.z + sign * .2, side: 'overhead'};
  let x = point.x - right * REACH, side = 'forehand';
  if (Math.abs(x) > halfWidth + 2.2) {x = point.x + right * REACH; side = 'backhand';}
  return {x, z: point.z + sign * .25, side};
}
function planMeet(g) {
  const s = g.public, meet = predictMeet(s);
  s.meet = null; s.receiver = null;
  if (!meet) return;
  const team = s.ball.targetTeam, receivers = s.players.filter(p => p.team === team);
  let best = null;
  for (const p of receivers) {
    const stand = standFor(p, meet, s.court.halfWidth), cost = Math.hypot(stand.x - p.x, stand.z - p.z);
    if (!best || cost < best.cost) best = {p, stand, cost};
  }
  const {p, stand} = best;
  s.receiver = p.id;
  s.meet = {playerId: p.id, at: r3(meet.at), x: r3(meet.x), y: r3(meet.y), z: r3(meet.z), side: stand.side, standX: r3(stand.x), standZ: r3(stand.z), landing: meet.landing.map(r3), missed: false};
}

function movePlayers(g, dt) {
  const s = g.public, skill = SKILL[s.difficulty], b = s.ball;
  for (const p of s.players) {
    if (s.rallyPhase === 'rally') {
      if (s.meet?.playerId === p.id && !s.meet.missed) {p.targetX = s.meet.standX; p.targetZ = s.meet.standZ;}
      else {
        const sign = signFor(p.team);
        if (s.mode === 'doubles') {p.targetX = (p.seat ? -2.6 : 2.6) * sign; p.targetZ = sign * (p.seat ? 5.6 : COURT.baseline + .6);}
        else {p.targetX = clamp(b.x * .3, -2.2, 2.2); p.targetZ = sign * (COURT.baseline + .6);}
      }
    }
    const dx = p.targetX - p.x, dz = p.targetZ - p.z, d = Math.hypot(dx, dz);
    // Your player always gets there; a bot runs at its own speed and can be beaten by a good shot.
    const speed = p.bot ? skill.speed : 11;
    const travel = Math.min(d, speed * dt);
    if (d > .005) {p.x += dx / d * travel; p.z += dz / d * travel;}
    p.moving = d > .13 ? r3(travel / dt) : 0;
  }
}

function launch(b, target, flight) {
  b.vx = (target[0] - b.x) / flight; b.vz = (target[1] - b.z) / flight;
  b.vy = (BALL_R - b.y + GRAVITY / 2 * flight * flight) / flight;
}
/** The shortest flight to the target that still clears the net by a margin. */
function clearNet(b, target, flight) {
  const f = b.z / (b.z - target[1]);
  if (!(f > 0 && f < 1)) return flight;
  const need = netTop(lerp(b.x, target[0], f)) + .25, linear = b.y * (1 - f) + BALL_R * f;
  return Math.max(flight, Math.sqrt(Math.max(0, (need - linear) / (GRAVITY / 2 * f * (1 - f)))) + 1e-6);
}

/**
 * Hit the ball. `power` 0..1 sets pace; `quality` 0..1 tightens the aim; `face` is the held face.
 * Bots pass an `error` (NET, LONG or WIDE) to miss visibly.
 */
function strike(g, p, {power, quality = .8, label = '', timing = 0, lob = false, serve = false, face = p.aimFace, base = p.aimBase ?? 0, error = null, source = 'button', block = false}) {
  const s = g.public, b = s.ball, sign = signFor(p.team);
  power = clamp(power, 0, 1);
  if (serve) {
    const right = sign * (p.hand === 'left' ? -1 : 1);
    Object.assign(b, {x: p.x + right * .2, y: 2.75, z: p.z - sign * .25});
  }
  let target, flight, fault = null, kind;
  // A soft block is not a shot of its own: a fireball waits for the next real swing.
  const fireball = !serve && !block && !!p.fireball;
  if (!serve && s.starRest?.[p.team] > 0) s.starRest[p.team]--;
  if (fireball) {power = Math.max(power, STAR.power); p.fireball = false;}
  if (serve) {
    target = serveTarget(s, p, face, power);
    flight = lerp(.95, .66, power); kind = 'serve';
  } else {
    const aim = error ? null : courtAim(s, p, face, {base, quality, power, scatter: [g.rng(), g.rng()]});
    if (error) {
      fault = error;
      const x = clamp(b.x * .4 + (g.rng() - .5) * 4, -s.court.halfWidth, s.court.halfWidth);
      target = error === 'NET' ? [x, 0] : error === 'WIDE' ? [Math.sign(x || 1) * (s.court.halfWidth + 1.2), -sign * 8] : [x, -sign * (COURT.baseline + 2.4)];
    } else {fault = aim.fault; target = [aim.x, aim.z]; lob ||= aim.lob;}
    const high = b.y > 1.9 && !lob && !block;
    kind = block ? 'block' : lob ? 'lob' : high ? 'smash' : 'drive';
    flight = lob ? 1.85 : high ? lerp(.72, .5, power) : lerp(1.2, .78, power) - Math.min(s.rally, 12) * .006;
    if (fireball) flight *= STAR.flight;
  }
  if (fault === 'NET') {
    // Driven down into the tape.
    const t = .4; b.vx = (target[0] - b.x) / t; b.vz = (0 - b.z) / (t * .9); b.vy = (.45 - b.y + GRAVITY / 2 * t * t) / t;
  } else launch(b, target, clearNet(b, target, flight));
  Object.assign(b, {bounces: 0, lastTeam: p.team, targetTeam: opponent(p.team), serve});
  s.rallyPhase = 'rally'; s.rally++; s.hits++; p.hits++;
  p.swingAt = s.time; p.power = r3(power); p.quality = label; p.blocked = block;
  p.swingDir = serve ? 'serve' : kind === 'smash' ? 'overhead' : (b.x - p.x) * sign * (p.hand === 'left' ? -1 : 1) >= 0 ? 'forehand' : 'backhand';
  s.lastShot = {playerId: p.id, type: kind, quality: label, power: r3(power), timing: r3(timing), source, at: s.time, x: r3(b.x), y: r3(b.y), z: r3(b.z), target: target.map(r3), fault, ...(fireball ? {fireball: true} : {})};
  cue(g, 'hit', {...s.lastShot, shotType: kind});
  if (!p.bot) phoneCue(g, p.id, 'game.hit', {low: r3(.24 + power * .7), high: r3(.14 + power * .7), durationMs: Math.round(50 + power * 100)});
  planMeet(g);
}

/** How likely a bot is to miss its next shot: more in long rallies, against strong or perfect shots,
 *  and when the person it plays is behind. The opening shots of a match never miss. */
export function botErrorChance(s, p) {
  if (s.hits < 6) return 0;
  const skill = SKILL[s.difficulty], shot = s.lastShot;
  const rival = s.players.find(q => !q.bot && q.team !== p.team);
  let chance = skill.error + Math.max(0, s.rally - 5) * .035 + (shot?.power || 0) * .08 + (shot?.quality === 'Perfect' ? .05 : 0) + (shot?.fireball ? STAR.botError : 0);
  if (rival) {
    const gameGap = s.games[p.team] - s.games[rival.team], pointGap = s.points[p.team] - s.points[rival.team];
    chance += Math.max(0, gameGap) * .08 + Math.max(0, pointGap) * .05 - Math.max(0, -gameGap - 1) * .03;
  }
  if (s.rally <= 2 && !shot?.fireball) chance *= .3;
  return clamp(chance, .02, .7);
}
function botError(g, p) {
  const chance = botErrorChance(g.public, p);
  return chance > 0 && g.rng() < chance ? ['NET', 'LONG', 'WIDE'][Math.floor(g.rng() * 3)] : null;
}
function botStrike(g, p) {
  const s = g.public, sign = signFor(p.team), reached = Math.hypot(p.x - s.meet.standX, p.z - s.meet.standZ) < .6;
  if (!reached) return false;
  const error = botError(g, p), humans = s.players.filter(q => !q.bot && q.team !== p.team);
  // Against a person the bot plays toward them early in the point, then looks for the open court.
  const kind = s.difficulty === 'easy' || s.rally < 3 && humans.length ? 'toward' : g.rng() < (s.difficulty === 'hard' ? .7 : .45) ? 'open' : 'any';
  let turn = (g.rng() - .5) * 2 * AIM.side;
  if (kind === 'toward' && humans.length) turn = clamp(humans[0].x * sign / (s.court.halfWidth - .85) * AIM.side, -AIM.side, AIM.side) * .7;
  if (kind === 'open') turn = (openTarget(s, p) - 1) * AIM.side;
  const lob = s.rally > 3 && g.rng() < .1;
  const power = clamp((s.difficulty === 'easy' ? .25 : s.difficulty === 'hard' ? .55 : .4) + Math.min(s.rally, 10) * .03 + g.rng() * .2, 0, 1);
  strike(g, p, {power, quality: .7, face: [turn, lob ? 20 * DEG : 0], base: 0, lob, error, source: 'bot'});
  return true;
}

/** Catch-up between people: a side that is a game or two points behind gets wider timing windows. */
export function catchUp(s, team) {
  const games = s.games[1 - team] - s.games[team], points = s.points[1 - team] - s.points[team];
  return games >= 1 || points >= 2 ? .08 : 0;
}
/** Your player meets the ball for you. A stroke or a key in the window hits; otherwise it goes by. */
function humanContact(g, p, late) {
  const s = g.public, m = motionState(g, p.id), clock = g.secret.clock, at = clock - late, help = catchUp(s, p.team);
  const inside = (t, early, after) => t >= at - early - help - 1e-9 && t <= at + after + SEEN + help + 1e-9;
  if (p.motionOn) {
    for (const seg of [m.seg, m.last]) {
      if (!seg || seg.used || !(inside(seg.start, ASSIST.early, ASSIST.late) || inside(seg.peakAt, ASSIST.early, ASSIST.late))) continue;
      // The Racket Demo releases the ball once the head has passed its fastest point, so the
      // shot carries the whole swing: the stroke ended, slowed to three quarters, or is 0.12 s late.
      if (seg === m.seg && late < .12 && !(m.speed < seg.peak * .75 && clock - seg.peakAt > .02)) return false;
      seg.used = true;
      const timing = seg.start + STROKE.lead - (at + SEEN), quality = clamp(1 - (Math.abs(timing) - .05) / .15, 0, 1);
      strike(g, p, {power: strokePower(seg.peak), quality, label: timingLabel(timing), timing, face: seg.face || p.aimFace, base: seg.base ?? p.aimBase ?? 0, source: 'motion'});
      return true;
    }
  }
  const press = m.press;
  if (press && !press.used && inside(press.at, ASSIST.keyEarly, ASSIST.keyLate)) {
    press.used = true;
    const timing = press.at - (at + SEEN), perfect = timing >= -.25 && timing <= .06;
    strike(g, p, {power: perfect ? .72 : .58, quality: .8, label: perfect ? 'Perfect' : timing < 0 ? 'Early' : 'Late', timing, lob: press.lob, source: 'button'});
    return true;
  }
  // A racket held in the ball's way with no swing blocks it back, softly and where its strings face
  // (the Racket Demo's block). One block saves a ball; the next ball needs a swing, so a still racket
  // never rallies forever. Keys and touch have to press.
  if (p.motionOn && !p.blocked && late > ASSIST.late + SEEN + help + 1e-9 && ![m.seg, m.last].some(seg => seg && !seg.used && seg.start > at - ASSIST.early && seg.start <= at + ASSIST.late + SEEN + help)) {
    strike(g, p, {power: .12, quality: .3, label: 'Block', face: p.face || p.aimFace, base: p.aimBase ?? 0, source: 'motion', block: true});
    return true;
  }
  if (late > Math.max(ASSIST.late, ASSIST.keyLate) + SEEN + help + 1e-9) {
    // Explain the miss: a stroke or key that came too soon, or none at all.
    const early = [m.seg, m.last].some(seg => seg && !seg.used && seg.start >= at - 1.2 && seg.start < at - ASSIST.early) || press && !press.used && press.at >= at - 1.6 && press.at < at - ASSIST.keyEarly;
    s.meet.missed = true; s.meet.reason = early ? 'early' : 'none';
  }
  return false;
}

/** A held face that was too far off is the player's 'face' fault; a bot's planned miss is an 'error'. */
const faultDetail = s => s.lastShot?.fault ? s.lastShot.source === 'bot' ? 'error' : 'face' : null;
function advanceBall(g, dt) {
  const s = g.public, b = s.ball, oldZ = b.z;
  const bounced = fly(b, dt);
  if (oldZ * b.z <= 0 && oldZ !== b.z && b.y < netTop(b.x) + BALL_R * .5) {
    cue(g, 'net', {x: r3(b.x), y: r3(b.y), z: 0});
    scorePoint(g, opponent(b.lastTeam), 'net', faultDetail(s));
    return;
  }
  if (bounced) {
    cue(g, 'bounce', {x: r3(b.x), y: r3(b.y), z: r3(b.z)});
    if (b.bounces === 1 && !inBounds(s, b, b.x, b.z)) {
      const wide = Math.abs(b.x) > s.court.halfWidth;
      scorePoint(g, opponent(b.lastTeam), wide ? 'wide' : 'long', faultDetail(s));
      return;
    }
    if (b.bounces === 1 && !b.serve) starCheck(g, b);
    if (b.bounces >= 2) {
      const missed = s.meet?.missed ? s.meet.reason : s.meet ? 'none' : null;
      scorePoint(g, b.lastTeam, 'winner', missed);
      return;
    }
  }
  if (Math.abs(b.z) > 30 || Math.abs(b.x) > 25) scorePoint(g, opponent(b.lastTeam), 'long');
}

/** A rally shot's first bounce inside the hitter's star ring: a star, a fireball, a new corner. */
function starCheck(g, b) {
  const s = g.public, team = b.lastTeam, [x, z] = starTargets(s)[team], hitter = playerById(s, s.lastShot?.playerId);
  if (!hitter || hitter.team !== team || s.starRest[team] > 0 || Math.hypot(b.x - x, b.z - z) > STAR.r) return false;
  s.stars[team]++; hitter.stars = (hitter.stars || 0) + 1; hitter.fireball = true;
  s.starSide[team] = -s.starSide[team]; s.starRest[team] = STAR.rest; starTargets(s);
  cue(g, 'star', {team, playerId: hitter.id, x: r3(x), z: r3(z)});
  if (!hitter.bot) phoneCue(g, hitter.id, 'game.unlock', {low: .3, high: .5, durationMs: 120});
  return true;
}

function tick(g, inputs, dt) {
  const s = g.public;
  g.secret.clock += dt;
  for (const p of s.players) if (!p.bot) readPlayer(g, p, inputFor(inputs, p.id), dt);
  if (s.phase === 'countdown') {
    s.countdown = Math.max(0, s.countdown - dt);
    // Practice swings during the countdown never become the first serve.
    if (s.countdown < 1e-7) {s.countdown = 0; s.phase = 'play'; g.secret.serveFrom = g.secret.clock;}
    return;
  }
  s.time += dt;
  if (s.rallyPhase === 'point') {s.pointTimer -= dt; if (s.pointTimer <= 0) resetPoint(g); return;}
  if (s.rallyPhase === 'serve') {
    s.serveAge += dt;
    const server = playerById(s, s.server);
    if (server.bot) {if (s.serveAge > .9) strike(g, server, {power: .5 + g.rng() * .3, serve: true, face: [(g.rng() - .5) * 30 * DEG, 0], source: 'bot'});}
    else if (s.serveAge > .3) {
      // One action serves: a swing of the phone, or Serve, A or Space. It always lands in.
      const m = motionState(g, server.id), clock = g.secret.clock, since = g.secret.serveFrom + .3;
      const stroke = server.motionOn && [m.seg, m.last].find(seg => seg && !seg.used && seg.start >= since);
      if (stroke && (stroke !== m.seg || clock - stroke.start >= .06)) {
        stroke.used = true;
        strike(g, server, {power: Math.max(.25, strokePower(stroke.peak)), serve: true, label: '', source: 'motion'});
      } else if (m.press && !m.press.used && m.press.at >= since) {
        m.press.used = true;
        strike(g, server, {power: .6, serve: true, source: 'button'});
      }
    }
    return;
  }
  advanceBall(g, dt);
  if (s.rallyPhase !== 'rally') return;
  movePlayers(g, dt);
  const meet = s.meet;
  if (meet && !meet.missed && s.time >= meet.at - 1e-9) {
    const p = playerById(s, meet.playerId);
    if (p.bot) {if (!botStrike(g, p)) {meet.missed = true; meet.reason = 'reach';}}
    else humanContact(g, p, s.time - meet.at);
  }
}

/** Fixed 120 Hz physics, with a bounded catch-up window for browser/host pauses. */
export function step(g, inputs = {}, dt = 1 / 60) {
  if (g.public.phase === 'end' || !Number.isFinite(dt) || dt <= 0) return;
  g.accumulator = Math.min(.25, (g.accumulator || 0) + dt);
  while (g.accumulator + 1e-10 >= H && g.public.phase !== 'end') {tick(g, inputs, H); g.accumulator -= H;}
  g.revision++;
}

export function feedback(prev, next) {
  if (!prev || prev.id !== definition.id) return [];
  const human = id => next.players.some(p => p.id === id && !p.bot);
  return next.effects.filter(e => e.id > prev.effectId && e.type === 'hit' && human(e.playerId)).map(e => ({playerId: e.playerId, id: `rally-hit-${e.id}`, low: r3(.24 + e.power * .7), high: r3(.14 + e.power * .7), durationMs: Math.round(50 + e.power * 100)}));
}

/** Key names exactly as the phone shows them in each mode. */
export function keyNames(mode, serving = false) {
  if (mode === 'keyboard') return {hit: 'Space', lob: 'Shift', aims: 'The arrows aim', start: 'Enter'};
  if (mode === 'gamepad') return {hit: 'A', lob: 'B', aims: 'The left stick aims', start: 'A'};
  return {hit: serving ? 'Serve' : 'Swing', lob: 'Lob', aims: 'The glass aims', start: 'Play'};
}
/** The one short line a player needs now, for the TV and for the phone's LCD. Words name the
 *  phone's keys exactly as it shows them in that mode. `sub` is an optional third LCD line. */
/** What to do about motion, by the phone's reported motion status. */
export function motionWords(tilt = 'off') {
  return tilt === 'denied' ? {tv: 'Motion is blocked: allow it in your browser settings', lcd: 'ALLOW BROWSER MOTION'}
    : tilt === 'unavailable' ? {tv: 'This page cannot read motion: open a secure page', lcd: 'USE A SECURE PAGE'}
    : tilt === 'on' ? {tv: 'Move your phone to wake up motion', lcd: 'MOVE THE PHONE'}
    : {tv: 'Tap MOTION on your phone to swing with it', lcd: 'TAP MOTION ON PHONE'};
}
export function promptFor(s, p, {mode = p?.controllerMode || 'remote', motion = null} = {}) {
  const tilt = motion?.tilt ?? p?.motionStatus ?? 'off', remote = mode === 'remote';
  const live = remote && !!(p ? p.motionOn : motion?.receiving && tilt === 'on');
  const {tv: motionLine, lcd: motionLcd} = motionWords(tilt);
  if (!s) {
    if (mode === 'keyboard') return {tv: 'Press Enter to play', lcd: 'ENTER TO PLAY'};
    if (mode === 'gamepad') return {tv: 'Press A or START to play', lcd: 'A OR START TO PLAY'};
    return live ? {tv: 'Swing your phone or tap Play to start', lcd: 'SWING OR TAP PLAY'} : {tv: motionLine, lcd: motionLcd, sub: 'TAP PLAY TO START'};
  }
  if (s.phase === 'end') {
    const lcd = s.result?.team === p.team ? 'MATCH WON' : 'MATCH OVER';
    return {tv: mode === 'keyboard' ? 'Press Enter to play again' : mode === 'gamepad' ? 'Press A to play again' : 'Tap Play again on your phone', lcd};
  }
  const serving = s.server === p.id && s.rallyPhase === 'serve', keys = keyNames(mode, serving);
  const idle = live ? 'TURN TO AIM, SWING' : remote ? motionLcd : `${keys.hit.toUpperCase()} HITS ${keys.lob.toUpperCase()} LOBS`;
  // A point just lost: say why, once, in the words of this controller.
  if (s.rallyPhase === 'point' && s.point && s.point.team !== p.team && s.lastShot?.playerId !== p.id && ['early', 'none'].includes(s.point.detail) && s.point.receiver === p.id) {
    if (s.point.detail === 'early') return {tv: live ? 'Too early: swing as the ball reaches you' : `Too early: press ${keys.hit} as the ball comes`, lcd: 'EARLY - WAIT A BIT'};
    return {tv: live ? 'Swing as the ball reaches you' : `Press ${keys.hit} as the ball comes`, lcd: live ? 'SWING AT THE BALL' : `PRESS ${keys.hit.toUpperCase()} ON TIME`};
  }
  if (s.rallyPhase === 'point' && s.point?.detail === 'face' && s.lastShot?.playerId === p.id) {
    const fault = s.lastShot.fault;
    return fault === 'WIDE' ? {tv: 'Wide: turn the racket less', lcd: 'WIDE - TURN LESS'} : fault === 'NET' ? {tv: 'Into the net: tip the racket back a little', lcd: 'NET - TIP BACK'} : {tv: 'Long: tip the racket forward a little', lcd: 'LONG - TIP FORWARD'};
  }
  if (s.phase === 'countdown') return {tv: live ? 'Turn the phone to aim, swing it to hit' : remote ? motionLine : `${keys.aims}, ${keys.hit} hits, ${keys.lob} lobs`, lcd: live ? 'TURN TO AIM, SWING' : idle};
  if (serving) return live ? {tv: 'Your serve: swing your phone', lcd: 'YOUR SERVE: SWING'} : {tv: remote ? 'Your serve: tap Serve on your phone' : `Your serve: press ${keys.hit}`, lcd: `SERVE: PRESS ${keys.hit.toUpperCase()}`};
  if (s.rallyPhase === 'rally' && s.meet?.playerId === p.id && !s.meet.missed && p.hits < 4) return live ? {tv: 'Swing as the ball reaches you', lcd: 'SWING AT THE BALL'} : {tv: remote ? 'Tap Swing as the ball comes' : `Press ${keys.hit} as the ball comes, ${keys.lob} lobs`, lcd: `${keys.hit.toUpperCase()} ON TIME`};
  // The star ring: a word when a fireball is ready, and how it works in the first rallies.
  if (s.rallyPhase === 'rally' && p.fireball) return {tv: 'Fireball ready: your next shot flies faster', lcd: idle};
  if (s.rallyPhase === 'rally' && !(s.stars?.[p.team]) && s.time < 45 && !s.starRest?.[p.team]) return {tv: 'Aim at the gold ring: a star, and a fireball next shot', lcd: idle};
  return {tv: '', lcd: idle};
}

function scoreLine(s, p) {
  const labels = scoreLabels(s), own = p.team, other = 1 - own;
  return `GAMES ${s.games[own]}-${s.games[other]}  PTS ${labels[own]}-${labels[other]}`;
}
function shotLine(s, p) {
  const star = s.effects?.findLast?.(e => e.type === 'star' && e.playerId === p.id && s.time - e.at < 2);
  if (s.lastShot?.fireball && s.lastShot.playerId === p.id && s.time - s.lastShot.at < 2) return 'FIREBALL!';
  if (star) return 'STAR! FIREBALL NEXT';
  if (p.fireball && s.rallyPhase === 'rally') return 'FIREBALL READY';
  const shot = s.lastShot;
  if (!shot || shot.playerId !== p.id || s.time - shot.at > 2.5 || shot.type === 'serve') return null;
  return shot.fireball ? 'FIREBALL!' : `${(shot.quality || shot.type).toUpperCase()} ${Math.round(shot.power * 100)}%`;
}

export function lobbyView(again = false, {motion, mode = 'remote'} = {}) {
  if (mode !== 'remote') return {
    kind: 'gamepad', title: definition.name, phase: again ? 'over' : 'lobby', modes: definition.modes,
    labels: 'standard', faceLabels: PAD_LABELS, layout: 'full', completeControls: true, start: true,
    hint: mode === 'keyboard' ? 'Press Enter to start. ' + definition.instructions.keyboard : 'Press START or A to play. ' + definition.instructions.gamepad,
    instruments: {lcd: ['RALLY COURT', mode === 'keyboard' ? 'ENTER TO PLAY' : 'START OR A TO PLAY', again ? 'READY FOR A REMATCH' : 'YOU VS THE BOT']},
  };
  const live = motion?.receiving && motion?.tilt === 'on', prompt = promptFor(null, null, {mode, motion: motion || {tilt: 'off', receiving: false}});
  return {
    kind: 'remote', title: definition.name, phase: again ? 'over' : 'lobby',
    modes: definition.modes, motion: 'remote', stick: false, labels: 'standard', autoCentre: true,
    centre: {prompt: 'Top up, screen to you. Face the TV.'},
    buttons: [{id: 'face.south', label: again ? 'Play again' : 'Play'}, {id: 'face.east', label: 'Lob'}],
    faceLabels: PAD_LABELS,
    hint: live ? 'Hold the phone like a racket handle: top up, screen facing you. Swing it or tap Play to start.' : `${prompt.tv}. Then tap ${again ? 'Play again' : 'Play'}. With motion off, drag the glass to aim and tap Swing.`,
    instruments: {lcd: ['RALLY COURT', live ? 'REMOTE MOTION ON' : prompt.lcd, live ? 'SWING OR TAP PLAY' : again ? 'TAP PLAY AGAIN' : 'TAP PLAY TO START']},
  };
}

export function view(g, id, {motion, mode} = {}) {
  const s = g.public, p = playerById(s, id);
  if (!p) return {kind: 'waiting', title: definition.name, text: 'You join the next match.'};
  mode ||= p.controllerMode || 'remote';
  motion ||= {tilt: p.motionStatus || 'off', receiving: false};
  const prompt = promptFor(s, p, {mode, motion}), serving = s.server === id && s.rallyPhase === 'serve';
  const lcd = [scoreLine(s, p), prompt.lcd, shotLine(s, p) || prompt.sub || (s.phase === 'end' ? `BEST RALLY ${s.bestRally}` : decidingPoint(s) ? 'DECIDING POINT' : 'FIRST TO 3 GAMES')];
  if (mode !== 'remote') return {
    kind: 'gamepad', title: definition.name, playerId: id, phase: s.phase, result: s.result,
    modes: definition.modes, labels: 'standard', faceLabels: PAD_LABELS, layout: 'full', completeControls: true, start: true,
    hint: definition.instructions[mode] || definition.instructions.gamepad, instruments: {lcd},
  };
  const live = motion.tilt === 'on' && (p.motionOn || motion.receiving);
  return {
    kind: 'remote', title: definition.name, playerId: id, phase: s.phase, result: s.result,
    modes: definition.modes, motion: 'remote', labels: 'standard', stick: false, autoCentre: true,
    ...(p.aimBase === null && s.phase === 'countdown' ? {centre: {prompt: 'Top up, screen to you. Face the TV.'}} : {}),
    hand: p.hand, faceLabels: PAD_LABELS,
    buttons: [{id: 'face.south', label: s.phase === 'end' ? 'Play again' : serving ? 'Serve' : 'Swing'}, {id: 'face.east', label: 'Lob'}],
    hint: live ? 'Your racket follows the phone. Turn it to aim, swing it as the ball reaches you. Tip it back to lob. CENTER sets straight ahead.' : `${motionWords(motion.tilt).tv}. You can also drag the glass to aim and tap ${serving ? 'Serve' : 'Swing'}.`,
    instruments: {lcd},
  };
}

/** The ordinary game host binding; lifecycle resets include reloaded phone clocks. */
export function connect(host, g, options = {}) {
  const modes = {...options.modes};
  for (const p of g.public.players) {
    const seat = host.players.get(p.id);
    if (seat?.source) p.source = seat.source;
    p.controllerMode = modes[p.id] || (p.source === 'keyboard' ? 'keyboard' : p.source === 'gamepad' ? 'gamepad' : p.controllerMode || 'remote');
    if (seat?.motion) p.motionStatus = seat.motion.tilt;
  }
  const binding = connectGame(host, g, {definition, view, event, step(state, inputs, dt) {
    const seats = host.players, current = {...inputs};
    for (const p of state.public.players) {
      const motion = seats.get(p.id)?.motion;
      if (!motion) continue;
      p.motionStatus = motion.tilt;
      // Reliable off/denied status outranks a sensor frame cached on the input channel.
      if (motion.tilt !== 'on' && current[p.id]?.motion) inputs[p.id] = current[p.id] = {...current[p.id], motion: undefined};
    }
    step(state, current, dt);
  }}, {...options, modes});
  binding.setMode = (id, mode, {hand} = {}) => {
    const p = playerById(g.public, id);
    if (!p || p.bot || ![...definition.modes, 'keyboard'].includes(mode)) return false;
    modes[id] = p.controllerMode = mode;
    if (mode === 'remote' && ['left', 'right'].includes(hand)) p.hand = hand;
    binding.sync(true);
    return true;
  };
  const status = ({playerId, motion}) => {
    const p = playerById(g.public, playerId);
    if (p && motion) {
      p.motionStatus = motion.tilt;
      if (motion.tilt !== 'on') {
        p.motionOn = false; p.racket = null;
        if (binding.inputs[playerId]?.motion) binding.inputs[playerId] = {...binding.inputs[playerId], motion: undefined};
      }
      binding.sync();
    }
  };
  const subscription = host.on('status', status), close = binding.close;
  binding.close = () => {if (typeof subscription === 'function') subscription(); else host.off?.('status', status); close();};
  return binding;
}

function slerp(a, b, t) {
  let d = a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3], sign = 1;
  if (d < 0) {d = -d; sign = -1;}
  if (d > .9995) {const q = a.map((v, i) => v + (sign * b[i] - v) * t), n = Math.hypot(...q); return q.map(v => v / n);}
  const angle = Math.acos(d), sa = Math.sin(angle), wa = Math.sin((1 - t) * angle) / sa, wb = sign * Math.sin(t * angle) / sa;
  return a.map((v, i) => v * wa + b[i] * wb);
}
/**
 * The shared scene draws between two snapshots (scene.mjs). Players slide and the racket turns
 * smoothly; between hits the ball follows the game's own physics from the older snapshot, so it
 * touches the court on every bounce instead of cutting the corner of a straight line.
 */
export function interpolate(v, A, B, t, dt) {
  if (A.pointId !== B.pointId) return v;
  const next = new Map(B.players.map(p => [p.id, p]));
  v.players = A.players.map(p => {
    const n = next.get(p.id);
    if (!n) return p;
    const out = {...p, x: lerp(p.x, n.x, t), z: lerp(p.z, n.z, t), moving: lerp(p.moving, n.moving, t)};
    if (p.racket && n.racket) out.racket = slerp(p.racket, n.racket, t);
    return out;
  });
  if (A.rallyPhase !== B.rallyPhase) return v;
  if (A.rallyPhase === 'rally' && A.lastShot?.at === B.lastShot?.at && dt > 0) {
    const ball = {...A.ball};
    for (let left = Math.min(dt, .25); left > 1e-7; left -= 1 / 240) fly(ball, Math.min(left, 1 / 240));
    v.ball = ball;
  } else v.ball = {...A.ball, x: lerp(A.ball.x, B.ball.x, t), y: lerp(A.ball.y, B.ball.y, t), z: lerp(A.ball.z, B.ball.z, t)};
  return v;
}

// Hosts using createScene already supply the complete frame through the standard fx hook.
// Standalone render(ctx, state) callers load the same renderer once per canvas.
const renderers = new WeakMap();
let loadRenderer;
export function render(ctx, state, opts = {}) {
  if (opts.fx?.draw) {opts.fx.draw('top', ctx); return;}
  let slot = renderers.get(ctx.canvas);
  if (!slot) {
    slot = {}; renderers.set(ctx.canvas, slot);
    (loadRenderer ||= import('./tennis-scene.mjs')).then(({createRenderer}) => {slot.renderer = createRenderer();}).catch(error => {slot.error = error;});
  }
  if (slot.renderer) slot.renderer.draw(ctx, state, opts);
  else {
    ctx.fillStyle = '#1f4636'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
    ctx.fillStyle = '#f6ecd3'; ctx.font = '20px sans-serif'; ctx.textAlign = 'center';
    ctx.fillText(slot.error ? 'Enable WebGL and reload to open the court.' : 'Opening the court…', ctx.canvas.width / 2, ctx.canvas.height / 2);
  }
}
