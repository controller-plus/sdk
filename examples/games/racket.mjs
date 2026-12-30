// A solo motion check. The simulation and every input latch survive a JSON round trip.
import {base, buttonEdges, clamp, connectGame, inputFor, movement, phoneCue} from './common.mjs';
import {multiplyQuaternion, remoteSwing, createRemoteHand, updateRemoteHand, centerRemoteHand, remoteCentre, rotateVector} from '../../src/remote.mjs';
import {createRacketRenderer} from './racket-scene.mjs';
import {sceneOrientation, handleAngles, headPosition, wristPosition, sceneHand, sceneVelocity, feedPose, HOLD_HINT, HAND_HINT, HEAD_HEIGHT, SCENE_SCALE, startStage, SERVE_DELAY, FIRST_FLIGHT} from './racket-pose.mjs';
import {assistRacket, arrival, measuredHead, fly, faceAngles, lift, wallAim, wallShot, wallReturn, targetAt, chainMultiplier, LIT_POINTS, ASSIST, COURT, SIDE} from './racket-assist.mjs';
import {sweptContact, poseAt, POSE_DELAY} from './racket-contact.mjs';

export const definition = {
  id: 'racket-demo', name: 'Racket Demo', genre: 'Motion test',
  description: 'Hold your phone like a racket handle. Turn it to aim at the wall targets, swing for power, and keep the rally going.',
  players: '1', minPlayers: 1, maxPlayers: 1, duration: 0,
  modes: ['remote', 'gamepad'], motion: 'remote', privateView: 'remote', renderer: 'racket-3d',
  features: ['tilt', 'rumble', 'lcd', 'sound'],
  controls: {primary: 'Swing', secondary: 'Feed', aim: 'Tilt and twist, drag or left stick', center: 'CENTER'},
  // The same in a few words, for a list beside the game: what to press, and what it does.
  help: {
    remote: [['Hold', 'Like a racket handle'], ['Move', 'To the ball’s side'], ['Turn', 'Aim at the lit target'], ['Swing', 'Hit harder'], ['CENTER', 'Straighten the racket'], ['FEED', 'A new ball']],
    gamepad: [['Left stick', 'Aim'], ['A', 'Swing'], ['B', 'A new ball'], ['X', 'Straighten the racket'], ['START', 'Pause']],
    keyboard: [['Arrow keys', 'Aim'], ['Space', 'Swing'], ['Shift', 'A new ball'], ['X', 'Straighten the racket'], ['Enter', 'Pause']]
  },
  instructions: {
    remote: `${HOLD_HINT} Tap MOTION and allow motion access. Move the racket to the ball’s side and it meets the ball for you. Turn the phone left or right to pick a target on the wall, tip it back to lob, and swing for power. Hitting the lit target scores most. Feed sends a new ball. You can also drag the aim glass or use the stick, then tap SWING. MENU opens settings.`,
    gamepad: 'Aim at a wall target with the left stick or D-pad. A swings. B feeds a ball. X centres the racket. START pauses the ball machine.',
    keyboard: 'Arrow keys aim at a wall target. Space swings. Shift feeds a ball. X centres the racket. Enter pauses the ball machine.',
  },
};
const IDENTITY = [0, 0, 0, 1];
const validQ = q => Array.isArray(q) && q.length === 4 && [0,1,2,3].every(i => Object.hasOwn(q,i) && Number.isFinite(q[i])) && Math.abs(Math.hypot(...q) - 1) < .02;
const validVector = v => Array.isArray(v) && v.length === 3 && [0,1,2].every(i => Object.hasOwn(v,i) && Number.isFinite(v[i]) && Math.abs(v[i]) <= 100);
const frameKey = input => JSON.stringify([input.axes, input.motion?.orientation]);
const directions = {forehand: 'Forehand', backhand: 'Backhand', overhead: 'Overhead', underhand: 'Underhand'};
const DEG = Math.PI / 180;
export {chainMultiplier, LIT_POINTS};

export function create(players, seed, options = {}) {
  if (players.length !== 1) throw new Error('Choose one player.');
  const g = base(definition.id, players, seed), s = g.public;
  Object.assign(s, {
    ready:['gamepad','keyboard'].includes(options.mode), centre:{centred:false}, offCentreSince:null, assistOffset:[0,0,0], phase: 'play', countdown: 0, mode: ['gamepad', 'keyboard'].includes(options.mode) ? options.mode : 'remote',
    paused: false, connected: true, machine: true, nextFeed: 1.1, feedId: 0, hitId: 0, feedSide: 'forehand', nextSide: 'forehand',
    ball: null, firstServe: false, trail: [], lastHit: null, lastSwing: null,
    score: 0, rally: 0, best: 0, streak: 0, bestChain: 0, lit: 1, wallHit: null, outcome: null,
    face: [0, 0], aimFace: [0, 0], aimBase: null, aimPoint: [0, 2.1], aimTarget: 1, aimFault: null,
    aim: [0, 0], orientation: [...IDENTITY], angles: [0, 0, 0],
    motion: {tilt: 'off', receiving: false}, angularSpeed: 0, keys: [],
    hand: createRemoteHand({hand: options.hand || 'right'}), drawPose: null,
    swingAt: -10, swingPower: 0, swingDir: 'forehand', centerAt: -10,
    action: 'Top up, screen to you. Face the TV and find CENTER.', actionAt: 0,
    support: {modes: definition.modes, features: definition.features, instructions: definition.instructions},
  });
  g.secret = {held: {}, aimBias: [0, 0], centerFrame: null, lastInput: null,
    lastT: -1, pendingUntil: -1, accumulator: 0, motionReported: null,
    poses: [], poseClock: null, timedMotion: false};
  return g;
}

function say(g, words) {g.public.action = words; g.public.actionAt = g.public.time;}
function center(g, fromPhone = false) {
  const s = g.public, p = g.secret;
  const motion = s.mode === 'remote' && validQ(p.lastInput?.motion?.orientation);
  p.aimBias = fromPhone ? [0, 0] : [...(p.lastInput?.axes?.slice(0, 2) || [0, 0])];
  // Touch CENTER holds an old pointer frame until the phone sends its reset aim.
  // Sensor poses never wait here: the Remote has already centred their heading.
  const pointerOffset = p.lastInput?.axes?.slice(2, 4).some(v => Math.abs(v) > 1e-6);
  p.centerFrame = !motion && fromPhone && pointerOffset ? frameKey(p.lastInput) : null;
  s.aim = [0, 0];
  s.orientation = motion ? sceneOrientation(p.lastInput.motion.orientation) : [...IDENTITY];
  s.centerAt = s.time;
  if (!motion) s.angles = [0, 0, 0];
  s.swingAt = -10; s.swingPower = 0;
  p.pendingUntil = -1; p.poses = []; p.poseClock = null;
  s.hand = centerRemoteHand(motion ? {...s.hand, orientation:p.lastInput.motion.orientation} : s.hand); s.drawPose = null;
  if (s.mode === 'remote') {s.ball = null; s.trail = [];}
  s.nextSide = s.feedSide = 'forehand'; s.nextFeed = SERVE_DELAY; s.firstServe = true; s.ready = s.mode !== 'remote'; s.assistOffset=[0,0,0];
  s.aimBase = null; p.settled = null; if (s.mode === 'remote') {s.rally = 0; s.streak = 0;}
  say(g, 'Centred. A slow first ball comes to your forehand.');
}
function swing(g, shot, source) {
  const s = g.public;
  s.lastSwing = {speed: shot.speed, power: shot.power, dir: shot.dir, hand: shot.hand, source, at: s.time};
  s.swingAt = s.time; s.swingPower = shot.power; s.swingDir = shot.dir;
  g.secret.pendingUntil = s.time + (source==='button'?ASSIST.keyEarly:ASSIST.early);
  const sourceAt=source==='motion' && g.secret.poseClock!==null ? shot.t/1000+g.secret.poseClock : s.time;
  s.lastSwing.at=sourceAt;
  say(g, source === 'button' ? 'Button swing. Line up the next ball.' : `${directions[shot.dir]} · ${Math.round(shot.speed * 180 / Math.PI)} °/s`);
}
/** Where the next ball should be met: a repeatable, reachable zone on the named side. */
function meetPoint(s, side) {
  const ready = feedPose(side, s.hand.hand), offset = rotateHead(ready.q);
  return s.motion.receiving ? {x:ready.hand[0]+offset[0], y:ready.hand[1]+offset[1], z:ready.hand[2]+offset[2]} : racketPosition(s);
}
function feed(g) {
  const s = g.public;
  if (!s.connected || s.paused || s.mode==='remote' && !s.ready) return;
  s.feedSide = s.nextSide; s.nextSide = s.nextSide === 'forehand' ? 'backhand' : 'forehand';
  const target = meetPoint(s, s.feedSide);
  const flight = s.firstServe ? FIRST_FLIGHT : 1.52, jitter = (g.rng() - .5) * .12;
  s.ball = {x: -.75, y: .88, z: -11.5, vx: (target.x + jitter + .75) / flight,
    vy: (target.y - .88 + 2.75 * flight * flight) / flight, vz: (target.z + 11.5) / flight,
    phase: 'incoming', age: 0, at: s.time};
  s.lastMotionSwing=null; s.outcome=null; s.trail = []; s.feedId++; s.nextFeed = 3.8; s.firstServe = false;
  s.rally = 0; s.streak = 0;
  say(g, `${s.feedSide === 'forehand' ? 'Forehand' : 'Backhand'}. Turn the racket to aim, swing for power.`);
}
const rotateHead = q => {
  // Quaternion-vector product without another game-specific coordinate convention.
  const [x,y,z,w] = q;
  return [2*(x*y-w*z)*HEAD_HEIGHT,(1-2*(x*x+z*z))*HEAD_HEIGHT,2*(y*z+w*x)*HEAD_HEIGHT];
};

export function event(g, id, name, payload = {}) {
  if (id !== g.public.players[0].id) return false;
  const s = g.public, p = g.secret;
  if (name === 'connection' || name === 'retire') {
    s.connected = name !== 'retire' && payload.connected === true;
    delete p.held[id]; p.lastT = -1; p.pendingUntil = -1; p.centerFrame = null;
    s.keys = []; s.motion = {tilt: 'off', receiving: false}; s.angularSpeed = 0;
    p.aimBias = [0, 0]; p.motionReported = null; p.lastInput = null;
    p.poses = []; p.poseClock = null; p.timedMotion = false;
    s.hand = centerRemoteHand(s.hand); s.drawPose = null;
    return true;
  }
  if (name === 'motion-state') {
    if (!['on', 'off', 'needs-permission', 'denied', 'unavailable'].includes(payload.tilt) || typeof payload.receiving !== 'boolean') return false;
    p.motionReported = {...payload}; s.motion = {...payload};
    return true;
  }
  if (name === 'remote-center') {
    if (!Number.isFinite(payload.t) || payload.t < 0) return false;
    center(g, true); return true;
  }
  if (name === 'swing') {
    let shot; try {shot = remoteSwing({event: name, payload});} catch {return false;}
    if (shot.t <= p.lastT || !s.connected) return false;
    p.lastT = shot.t; swing(g, shot, 'motion'); return true;
  }
  if (name === 'flick') {
    if (!['forward', 'up', 'down'].includes(payload.dir) || !Number.isFinite(payload.t) || payload.t < 0 || !Number.isFinite(payload.power) || payload.power < 0 || payload.power > 1) return false;
    say(g, `${payload.dir === 'up' ? 'Up' : payload.dir === 'down' ? 'Down' : 'Forward'} flick received.`);
    return true;
  }
  return false;
}

function recordPose(g, input, time, sourceTime = time * 1000) {
  const p=g.secret;
  if(!validQ(input.motion?.orientation))return;
  g.public.hand = updateRemoteHand(g.public.hand, {input, time: sourceTime});
  const q=sceneOrientation(input.motion.orientation),previous=p.poses.at(-1);
  if(previous && (time<=previous.t || time-previous.t>.25))p.poses=[];
  p.poses.push({t:time,q,hand:sceneHand(g.public.hand.phone,g.public.hand.hand),elbow:sceneHand(g.public.hand.elbow,g.public.hand.hand),velocity:sceneVelocity(g.public.hand.velocity)});
  // Covers jitter without retaining an unbounded history in saved games.
  p.poses=p.poses.filter(pose=>time-pose.t<=.3).slice(-40);
}
function readInput(g, input, dt) {
  const s = g.public, p = g.secret, edge = buttonEdges(g, s.players[0].id, input);
  const motion = s.mode === 'remote' && validQ(input.motion?.orientation);
  s.motion = motion ? {tilt: 'on', receiving: true} : {...(p.motionReported || {tilt: 'off', receiving: false}), receiving: false};
  s.centre=remoteCentre(motion?input.motion:null,s.centre);
  const wasReady=s.ready;
  if(s.centre.centred || !motion && s.mode!=='remote')s.ready=true;
  // The moment the racket is straight, the machine counts down to a slow first ball.
  if(!wasReady && s.ready && s.mode==='remote'){s.nextFeed=SERVE_DELAY;s.firstServe=true;say(g,'Ready. A slow first ball is coming.');}
  if(s.centre.still && s.centre.tiltOff<=12 && !s.centre.centred)s.offCentreSince??=s.time;else s.offCentreSince=null;
  s.angularSpeed = motion && validVector(input.motion.gyro) ? Math.hypot(...input.motion.gyro) : 0;
  if(motion && !p.timedMotion)recordPose(g,input,s.time+p.accumulator+Math.min(dt,.25));
  if(!motion){p.poses=[];p.poseClock=null;p.timedMotion=false;s.hand=centerRemoteHand(s.hand);s.drawPose=null;}
  const names = s.mode === 'remote' ? ['Swing', 'Feed'] : s.mode === 'keyboard' ? ['Space', 'Shift', 'X', 'Y', 'L', 'R', 'Q', 'E', 'R', 'Enter'] : ['A', 'B', 'X', 'Y', 'L', 'R', 'L2', 'R2', 'SELECT', 'START'];
  s.keys = (input.buttons || []).flatMap((v, i) => v > .5 ? [names[i] || ['L stick', 'R stick', 'Up', 'Down', 'Left', 'Right'][i - 10] || `Key ${i + 1}`] : []);
  const centering = !motion && p.centerFrame !== null;
  if (centering && frameKey(input) !== p.centerFrame) {
    p.centerFrame = null;
  }
  if (!centering) {
    const stick = movement(input), useStick = Math.hypot(...stick) > .04;
    const aim = motion ? [0, 0] : useStick ? stick.map((n, i) => n - p.aimBias[i]) : (input.axes?.slice(2, 4) || [0, 0]);
    s.aim = aim.map(n => clamp(Number.isFinite(n) ? n : 0, -1, 1));
    if (motion) {
      p.centerFrame = null;
      s.orientation = sceneOrientation(input.motion.orientation);
      s.angles = handleAngles(s.orientation);
    } else {
      // Touch and physical sticks move and lean the racket without inventing sensor readings.
      const ax = s.aim[1] * .22, az = -s.aim[0] * .27;
      s.orientation = multiplyQuaternion([Math.sin(ax/2), 0, 0, Math.cos(ax/2)], [0, 0, Math.sin(az/2), Math.cos(az/2)]);
      s.angles = [0, 0, 0];
    }
  }
  // Where the strings point on the wall. Rise is measured from the player's own resting lean,
  // learned while the phone is calm, so nobody has to hold it exactly upright.
  const limit = 35 * DEG;
  s.face = motion ? faceAngles(rotateVector(s.orientation, [0, 0, 1])) : [s.aim[0] * 22 * DEG, -s.aim[1] * 32 * DEG];
  if (!motion) s.aimBase = 0;
  else if (s.aimBase === null) {if (s.angularSpeed < 1) s.aimBase = clamp(s.face[1], -limit, limit);}
  else if (s.angularSpeed < 1) s.aimBase += (clamp(s.face[1], -limit, limit) - s.aimBase) * (1 - Math.exp(-Math.min(dt, .25) / 4));
  // The aim is the face as it was last held calmly. A swing whips the phone through every
  // angle, so it is not read for direction at all: it only adds power to the aim already set.
  // A racket taken far back for the swing is not an aim either, so the last one stands.
  const calm = !motion || s.angularSpeed < 1.2;
  if (calm && Math.abs(s.face[0]) <= 45 * DEG) p.settled = {face: [...s.face], at: s.time};
  // A slow backswing is not a new aim either. Clearly wrong held angles still
  // show their fault; only a valid calm face may replace the saved swing aim.
  const heldFault = calm && wallAim(s.face[0], s.face[1], {base:s.aimBase ?? 0}).fault;
  s.aimFace = calm && (Math.abs(s.face[0]) <= 45 * DEG || heldFault) ? [...s.face] : p.settled && s.time - p.settled.at < 1.5 ? [...p.settled.face] : [0, s.aimBase ?? 0];
  const aim = wallAim(s.aimFace[0], s.aimFace[1], {base: s.aimBase, lit: s.lit});
  s.aimPoint = aim.point; s.aimTarget = aim.target; s.aimFault = aim.fault;
  p.lastInput = structuredClone(input);
  if (edge(2)) center(g);
  if (edge(9)) {s.paused = !s.paused; say(g, s.paused ? 'Ball machine paused. Move the racket freely.' : 'Ball machine running.');}
  if(!motion && (edge(0)||edge(1)))s.ready=true;
  if (edge(1)) {feed(g); if (s.paused) say(g, 'Ball machine paused. Resume to feed a ball.');}
  if (edge(0)) swing(g, {speed: 7.5, power: .55, dir: s.aim[0] < -.2 ? 'backhand' : 'forehand', hand: 'right'}, 'button');
}

export function racketPosition(s) {
  return headPosition(s);
}
/** Build the shot for a contact. The face picks the spot, the swing only adds pace. */
function strike(s, point, {normal, headVelocity = [0, 0, 0], source = 'motion', timing = 0, block = false, speed, scatter, aimFace = s.aimFace || s.face, aimBase = s.aimBase ?? 0} = {}) {
  // A block is aimed by the face that met the ball. A swing or a key uses the aim already set.
  const [turn, rise] = block && s.motion.receiving && normal ? faceAngles(normal) : aimFace;
  const measured = speed ?? Math.hypot(...headVelocity);
  const power = block ? .12 : source === 'button' ? .55 : clamp(measured / 8, .2, 1);
  const quality = block ? .3 : source === 'button' ? .8 : clamp(1 - (Math.abs(timing) - .05) / .15, 0, 1);
  const aim = wallAim(turn, rise, {base: aimBase, lit: s.lit, quality, power, scatter});
  const {velocity} = wallShot(point, aim, power), up = lift(rise, aimBase);
  const kind = aim.fault ? {NET: 'Into the net', WIDE: 'Wide', LONG: 'Long'}[aim.fault]
    : block ? 'Block' : power > .8 ? 'Smash' : up > 14 * DEG ? 'Lob' : up < -12 * DEG ? 'Slice'
    : Math.abs(aim.point[0] - point[0]) > 3.2 ? 'Cross' : 'Drive';
  const label = block || source === 'button' ? '' : Math.abs(timing) < .05 ? 'PERFECT' : timing < -.09 ? 'EARLY' : timing > .09 ? 'LATE' : 'GOOD';
  return {velocity, point, elapsed: 0, source, power, shot: kind, label, headVelocity, normal: normal || [0, 0, 1],
    target: [aim.point[0], aim.point[1], COURT.wall], fault: aim.fault, speed: Math.hypot(...velocity) / SCENE_SCALE * 3.6};
}
function endRally(g, kind) {
  const s = g.public;
  const side = kind === 'MISS' ? s.ball?.side ?? null : null;
  s.outcome = {kind, at: s.time, rally: s.rally, chain: s.streak, ...(side ? {side} : {})}; s.rally = 0; s.streak = 0;
  if (s.ball) {s.ball.phase = 'dead'; s.ball.deadAt = s.time;}
  s.nextFeed = Math.min(s.nextFeed, 1.25);
  if (kind !== 'MISS') phoneCue(g, s.players[0].id, 'game.warning', {low: .25, high: 0, durationMs: 90});
  say(g, {NET: 'Into the net. Keep the strings facing the wall.', WIDE: 'Wide. Turn the racket less.', LONG: 'Over the wall. Tip the racket forward a little.', MISS: side ? `Wrong side. The ball came on your ${side}. Move the racket to it.` : 'Missed. A new ball is coming.'}[kind]);
}
/** The ball met the wall: score it, light the next target, and send it back to be met. */
function wallHit(g) {
  const s = g.public, b = s.ball, id = s.players[0].id, found = targetAt(b.x, b.y), wasLit = found.target >= 0 && found.target === s.lit;
  // The lit target chain: every lit target in a row multiplies the next one, up to x4. Any other
  // spot on the wall is safe (the rally goes on) but ends the chain; the light moves after each hit.
  const broken = !wasLit && s.streak >= 2 ? s.streak : 0;
  if (wasLit) s.streak++; else s.streak = 0;
  const chain = wasLit ? chainMultiplier(s.streak) : 1;
  let points = 1;
  if (found.target >= 0) points = (wasLit ? LIT_POINTS * chain : 3) * (found.bull ? 2 : 1);
  s.rally++; s.best = Math.max(s.best, s.rally); s.score += points;
  s.bestChain = Math.max(s.bestChain || 0, s.streak);
  if (wasLit) {
    const others = [0, 1, 2].filter(i => i !== s.lit); s.lit = others[Math.floor(g.rng() * others.length) % others.length];
  }
  s.wallHit = {at: s.time, x: b.x, y: b.y, target: found.target, bull: found.bull, lit: wasLit, points, chain, broken};
  if (found.target >= 0) phoneCue(g, id, found.bull ? 'game.unlock' : 'game.pickup', {low: wasLit ? .55 : .3, high: found.bull ? .8 : .45, durationMs: found.bull ? 150 : 90});
  say(g, found.target < 0 ? `Rally ${s.rally}` : `${found.bull ? 'Bullseye' : wasLit ? 'Lit target' : 'Target'}${chain > 1 ? ` · chain x${chain}` : ''} +${points} · rally ${s.rally}`);
  // Back over the net in one arc, into reach on the other side of the body. Pace rises with
  // the rally and with how hard the ball was hit, and stays within what can be met.
  s.feedSide = s.nextSide; s.nextSide = s.nextSide === 'forehand' ? 'backhand' : 'forehand';
  const meet = meetPoint(s, s.feedSide), spread = Math.min(.9, .25 + s.rally * .05);
  const to = [meet.x + (g.rng() - .5) * spread, clamp(meet.y + (g.rng() - .5) * spread * .6, 1.2, 3.1), ASSIST.plane];
  const pace = clamp((s.lastHit?.power ?? .3) * .45 + Math.min(s.rally, 14) / 14 * .55, 0, 1);
  [b.vx, b.vy, b.vz] = wallReturn([b.x, b.y, COURT.wall], to, pace);
  b.z = COURT.wall; b.phase = 'incoming'; b.age = 0; b.bounces = 0; delete b.arrival;
  s.lastMotionSwing = null; s.trail = []; s.feedId++; s.nextFeed = 4.5;
}
function physics(g, dt) {
  const s = g.public, b = s.ball;
  s.nextFeed -= dt;
  if (!b) {if (s.nextFeed <= 0) feed(g); return;}
  const before = {...b};
  b.age += dt; b.at = s.time; fly(b, dt);
  if (b.phase === 'dead') {
    b.vx *= .985; b.vz *= .985;
    if (s.time - b.deadAt > 1.1 || b.z < -17) {s.ball = null; s.trail = [];}
    return;
  }
  if (b.phase === 'outgoing') {
    if (before.z > COURT.net && b.z <= COURT.net && b.y < COURT.netTop) {
      b.z = COURT.net + .06; b.vz = .5; b.vx *= .15; b.vy = Math.min(b.vy, 0); endRally(g, 'NET');
    } else if (b.z <= COURT.wall) {
      // Score at the wall, not at the end of a step behind it.
      const crossing=(COURT.wall-before.z)/before.vz;
      Object.assign(b,before);fly(b,crossing);b.z=COURT.wall;
      if (Math.abs(b.x) > COURT.wallHalf) endRally(g, 'WIDE');
      else if (b.y > COURT.wallTop) endRally(g, 'LONG');
      else wallHit(g);
      fly(b,dt-crossing);b.at=s.time;
    }
    s.trail.push([b.x, b.y, b.z]); if (s.trail.length > 14) s.trail.shift();
    return;
  }
  assistRacket(s,dt);
  const r = racketPosition(s), a=arrival(b,s.time), pose=poseAt(g.secret.poses,s.time-POSE_DELAY);
  const headVelocity=measuredHead(pose),headSpeed=Math.hypot(...headVelocity);
  const contact=s.motion.receiving ? sweptContact(before,s.time-dt,dt,g.secret.poses,wristPosition(s)) : null;
  let shot=null;
  if(a) {
    const until=a.at-s.time,window=s.lastSwing?.source==='button'?ASSIST.keyLate:ASSIST.late;
    const swing=s.lastSwing && s.lastSwing.at>=a.at-(s.lastSwing.source==='button'?ASSIST.keyEarly:ASSIST.early) && s.lastSwing.at<=a.at+window;
    const live=headSpeed>=1.2 && until<=ASSIST.early && until>=-ASSIST.late;
    if(live && (!s.lastMotionSwing || headSpeed>s.lastMotionSwing.speed))s.lastMotionSwing={at:s.time,speed:headSpeed,headVelocity,normal:rotateVector(pose?.q||s.orientation,[0,0,1]),
      aimFace:s.lastMotionSwing?.aimFace || [...s.aimFace],aimBase:s.lastMotionSwing?.aimBase ?? s.aimBase};
    const measured=s.lastMotionSwing && s.lastMotionSwing.at>=a.at-ASSIST.early && s.lastMotionSwing.at<=a.at+ASSIST.late;
    // Motion: the racket must be on the ball's side (SIDE in racket-assist.mjs) when the ball
    // arrives. A ball that reaches you with the racket on the other side has passed for good.
    const wrongSide=s.motion.receiving && s.arrival && s.arrival.gap>SIDE.miss;
    if(wrongSide && until<=0)b.side??=b.x<r.x?'left':'right';
    const close=!wrongSide && !b.side && (s.arrival?.reach>0 || Math.hypot(b.x-r.x,b.y-r.y)<1.05);
    if(close && until<=0 && until>=-ASSIST.keyLate-dt) {
      const peakReady=measured && (until<=-.12 || headSpeed<s.lastMotionSwing.speed*.75 && s.time-s.lastMotionSwing.at>.02);
      if(swing || peakReady) {
        const button=swing && s.lastSwing.source==='button', stroke=s.lastMotionSwing;
        const eventSpeed=swing && !button?s.lastSwing.speed* .42:0;
        shot=strike(s,a.point,{scatter:[g.rng(),g.rng()],source:button?'button':'motion',headVelocity:stroke?.headVelocity||headVelocity,
          aimFace:button?undefined:stroke?.aimFace,aimBase:button?undefined:stroke?.aimBase,
          normal:button?undefined:stroke?.normal,speed:button?undefined:Math.max(headSpeed,eventSpeed,Math.hypot(...(stroke?.headVelocity||[]))),timing:button?0:(stroke?.at??s.lastSwing.at)-a.at});
      // A racket held still in the ball's way blocks it back. Keys and sticks have to swing.
      } else if(!measured && until<=-ASSIST.late && s.motion.receiving)shot=strike(s,a.point,{scatter:[g.rng(),g.rng()],block:true,headVelocity,source:'motion'});
    }
  }
  if(!shot && contact && headSpeed>=1.2 && !s.arrival?.reach)shot={...strike(s,contact.point,{scatter:[g.rng(),g.rng()],headVelocity:contact.headVelocity,normal:contact.normal}),elapsed:contact.elapsed};
  if(shot) {
    const [x,y,z]=shot.point,remaining=dt-shot.elapsed;
    [b.vx,b.vy,b.vz]=shot.velocity;b.phase='outgoing';b.bounces=0;b.x=x;b.y=y;b.z=z;delete b.arrival;
    fly(b,Math.max(0,remaining));
    s.hitId++;s.lastHit={at:s.time-remaining,x,y,z,speed:Math.round(shot.speed),power:shot.power,shot:shot.shot,source:shot.source,
      assistedHead:[r.x,r.y,r.z],headVelocity:shot.headVelocity||[0,0,0],normal:shot.normal||[0,0,1],label:shot.label,target:shot.target,fault:shot.fault};
    s.lastMotionSwing=null;s.arrival=null;
    phoneCue(g,s.players[0].id,'game.hit',{low:.2+shot.power*.7,high:.15+shot.power*.75,durationMs:Math.round(55+shot.power*85)});
    say(g,`${shot.shot} · power ${Math.round(shot.power*100)}%`);
  }
  s.trail.push([b.x, b.y, b.z]); if (s.trail.length > 14) s.trail.shift();
  if (b.phase === 'incoming' && (b.z > 9 || b.age > 6)) {endRally(g, 'MISS'); s.ball = null; s.trail = []; s.nextFeed = Math.min(s.nextFeed, .8);}
}

export function step(g, inputs, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  const s = g.public;
  if (!s.connected) return;
  readInput(g, inputFor(inputs, s.players[0].id), dt);
  g.secret.accumulator += Math.min(dt, .25);
  while (g.secret.accumulator >= 1 / 120 - 1e-10) {
    s.time += 1 / 120;
    s.drawPose = s.motion.receiving ? poseAt(g.secret.poses, s.time - POSE_DELAY) : null;
    if (!s.paused) physics(g, 1 / 120);
    g.secret.accumulator -= 1 / 120;
  }
  g.revision++;
}

export function view(g, id) {
  const s = g.public, on = s.mode === 'remote' && s.motion.receiving;
  const unavailable = s.motion.tilt === 'unavailable', denied = s.motion.tilt === 'denied', waiting = s.motion.tilt === 'on' && !on;
  const stage = startStage(s);
  const recent=s.lastHit && s.time-s.lastHit.at<3 && !unavailable && !denied;
  const count=n=>String(n).length<=14?String(n):n.toExponential(2);
  const rally=`RALLY ${count(s.rally)}`,score=`SCORE ${count(s.score)}`,tally=`${rally} ${score}`, fault=s.outcome && s.time-s.outcome.at<2.2 ? (s.outcome.side ? 'WRONG SIDE' : {NET:'INTO THE NET',WIDE:'WIDE',LONG:'OVER THE WALL',MISS:'MISSED'}[s.outcome.kind]) : null;
  const struck=s.wallHit && s.time-s.wallHit.at<1.6 && s.wallHit.target>=0 ? (s.wallHit.chain>1?`${s.wallHit.bull?'BULL':'LIT'} CHAIN X${s.wallHit.chain} +${s.wallHit.points}`:`${s.wallHit.bull?'BULLSEYE':'TARGET'} +${s.wallHit.points}`) : null;
  const side = (s.ball ? s.feedSide : s.nextSide).toUpperCase();
  const shot=recent?`${s.lastHit.shot.toUpperCase()} - POWER ${Math.round(s.lastHit.power*100)}`:'';
  const lcd = recent ? [fault || struck || (shot.length<=20?shot:s.lastHit.shot.toUpperCase()),...(tally.length<=20?[tally,fault?(s.outcome.side?'MOVE TO THE BALL':'TURN TO AIM'):side]:[rally,score])] : stage?.stage === 'motion' ? ['STEP 1 OF 2', waiting ? 'MOVE YOUR PHONE' : 'TAP MOTION', 'THEN THE BALLS START'] : stage?.stage === 'touch' ? denied ? ['ALLOW MOTION', 'IN YOUR BROWSER', 'OR SWING TO START'] : ['NO MOTION HERE', 'DRAG THE AIM GLASS', 'SWING TO START'] : stage?.stage === 'pose' ? ['STEP 2 OF 2', 'HOLD THE RACKET', `STRAIGHT ${Math.round(stage.progress * 100)}%`] : stage?.stage === 'serve' ? ['BALL COMING', `${stage.side.toUpperCase()} SIDE`, stage.first ? 'A SLOW ONE FIRST' : 'GET READY'] : [on ? 'MOTION ON' : s.mode === 'remote' ? 'MOTION OFF' : s.mode === 'keyboard' ? 'KEYBOARD CONTROL' : 'STICK CONTROL',
    on ? side : s.mode === 'remote' ? unavailable ? 'DRAG GLASS OR STICK' : denied ? 'ALLOW IN BROWSER' : waiting ? 'MOVE PHONE TO START' : 'TAP MOTION ON PHONE' : s.mode === 'keyboard' ? 'SPACE SWING / SHIFT' : 'A SWING / B FEED',
    s.paused ? 'BALL MACHINE PAUSED' : on ? 'TURN TO AIM, SWING' : side];
  const shared = {id: definition.id, title: definition.name, playerId: id, phase: s.phase, modes: definition.modes, motion: 'remote', labels: 'standard',
    captions: {'face.south':'Swing', 'face.east':'Feed', 'face.west':'Centre', 'menu.start':'Pause'},
    hint: `${HOLD_HINT} ${HAND_HINT} ${on ? 'CENTER sets forward and keeps your tilt.' : unavailable ? 'No motion sensors on this page. Drag the aim glass or use the stick, then tap Swing.' : denied ? 'Allow motion in your browser, then tap MOTION. You can also drag the aim glass and tap Swing.' : waiting ? 'Move your phone to start motion. You can also drag the aim glass and tap Swing.' : 'Tap MOTION on your phone. You can also drag the aim glass and tap Swing.'}`, instruments: {lcd}};
  return s.mode === 'remote' ? {...shared, kind: 'remote', autoCentre:true, ...(stage?.stage==='pose'?{centre:{prompt:'Top up, screen to you. Face the TV.'}}:{}), hand: s.hand.hand, stick: true,
    buttons: [{id: 'face.south', label: 'Swing'}, {id: 'face.east', label: 'Feed'}]} : {...shared, kind: 'gamepad', labels: 'standard', layout: 'full', start: true,
    completeControls: true, hint: definition.instructions[s.mode], faceLabels: {'face.south': 'A', 'face.east': 'B', 'face.west': 'X', 'face.north': 'Y'}};
}

export function connect(host, game, options = {}) {
  game.public.mode = options.modes?.[game.public.players[0].id] || game.public.mode;
  const status = () => {
    const p = host.players.get(game.public.players[0].id);
    if (p?.motion) event(game, p.id, 'motion-state', p.motion);
  };
  // A composed host may retain status without forwarding it. Poll inside the simulation
  // callback so both connectGame's timer and an external tick see the latest status.
  let binding;
  binding = connectGame(host, game, {
    definition,
    step(g, inputs, dt) {status(); step(g, inputs, dt);},
    event(g, id, name, payload) {
      // A CENTER event can arrive between simulation ticks. Use the latest host input,
      // including the phone's rebased pose, rather than the previous tick's cached hold.
      if (name === 'remote-center' && binding?.inputs[id]) g.secret.lastInput = structuredClone(binding.inputs[id]);
      return event(g, id, name, payload);
    }, view,
  }, options);
  // connectGame retains only the latest input. Keep every timestamped sensor pose as
  // well, so two or more phone samples between ticks still sweep the whole face.
  const onInput=({playerId,input,time})=>{
    if(playerId!==game.public.players[0].id || !game.public.connected || game.public.mode!=='remote' || !validQ(input.motion?.orientation) || !Number.isFinite(time))return;
    const p=game.secret,source=time/1000,candidate=game.public.time+1/60-source;
    if(p.poseClock===null || Math.abs(candidate-p.poseClock)>.25){p.poses=[];p.poseClock=candidate;}
    else {
      // Follow a lower latency at once. Follow a host clock that runs ahead of the phone's
      // (a fixed 1/30 s step on a 33 ms timer gains 1%) slowly, at most 5% of the phone time
      // since the previous sample, so late arrivals barely move it but drift never leaves the
      // newest pose behind the contact time.
      const creep=Math.max(0,Math.min(.25,source-(p.clockSource??source)))*.05;
      const next=Math.min(candidate,p.poseClock+creep);
      if(next!==p.poseClock){const shift=next-p.poseClock;for(const pose of p.poses)pose.t+=shift;p.poseClock=next;}
    }
    p.clockSource=source;
    p.timedMotion=true;recordPose(game,input,source+p.poseClock,time);
  };
  const subscription=host.on('input',onInput),close=binding.close;
  binding.close=()=>{if(typeof subscription==='function')subscription();else host.off('input',onInput);close();};
  status();
  binding.setMode = (id, mode, {hand} = {}) => {
    if (id !== game.public.players[0].id || !['remote', 'gamepad', 'keyboard'].includes(mode)) return false;
    if (hand !== undefined && (mode !== 'remote' || !['left', 'right'].includes(hand))) return false;
    if (hand && hand !== game.public.hand.hand) {
      game.public.hand = createRemoteHand({hand, scale: game.public.hand.scale});
      game.secret.poses=[];game.secret.poseClock=null;game.secret.timedMotion=false;game.secret.pendingUntil=-1;game.public.drawPose=null;
      game.public.ball=null;game.public.trail=[];game.public.nextSide=game.public.feedSide='forehand';game.public.nextFeed=.8;
    }
    if(game.public.mode!==mode){game.secret.poses=[];game.secret.poseClock=null;game.secret.timedMotion=false;game.secret.pendingUntil=-1;game.public.hand=centerRemoteHand(game.public.hand);game.public.drawPose=null;}
    game.public.mode = mode; binding.sync(true); return true;
  };
  return binding;
}

const renderers = new WeakMap();
// Hosts that run createScene already have the complete frame and pass it through the fx hook.
export function render(ctx, state, options = {}) {
  if (options.fx?.draw) {options.fx.draw('top', ctx); return;}
  let renderer = renderers.get(ctx.canvas);
  if (!renderer) {renderer = createRacketRenderer(); renderers.set(ctx.canvas, renderer);}
  renderer.render(ctx, state.public || state, options);
}
export function disposeRenderer(canvas) {renderers.get(canvas)?.dispose(); renderers.delete(canvas);}
