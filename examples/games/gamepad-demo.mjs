import {base, clamp, movement, inputFor, buttonEdges, phoneCue, connectGame} from './common.mjs';
import {CLASSIC_LABELS, NEUTRAL} from '../../src/controls.mjs';

export const definition = {
  id: 'gamepad-demo', name: 'Gamepad Demo', genre: 'Gamepad test',
  description: 'A sunny island toy for 1 to 4 players. Every button does something you can see, and your controller on the screen lights up as you try each one. Kick the beach ball through an arch.',
  players: '1–4', minPlayers: 1, maxPlayers: 4, duration: 0, privateView: 'gamepad',
  modes: ['gamepad'], renderer: 'gamepad-3d', features: ['rumble', 'lcd', 'sound'],
  controls: {
    move: ['stick.left', 'dpad'], aim: 'stick.right', jump: 'face.south', dash: 'face.east',
    colour: 'face.west', confetti: 'face.north', spin: 'shoulder.left', bubbles: 'shoulder.right',
    jets: ['trigger.left', 'trigger.right'], home: 'menu.select', pause: 'menu.start',
    squish: 'stick.left.press', wave: 'stick.right.press',
  },
  // The same in a few words, for a list beside the game: what to press, and what it does.
  help: {
    gamepad: [['Left stick', 'Move'], ['B', 'Jump, twice for higher'], ['A', 'Dash and kick'], ['Y', 'New colour'], ['X', 'Confetti'], ['L and R', 'Spin, bubbles'], ['L2 and R2', 'Jets'], ['SELECT', 'Back home']],
    keyboard: [['Arrow keys', 'Move'], ['Space', 'Jump, twice for higher'], ['Shift', 'Dash and kick'], ['X', 'New colour'], ['Y', 'Confetti'], ['Q and E', 'Jets'], ['R', 'Back home'], ['Enter', 'Pause']]
  },
  instructions: {
    gamepad: 'Left stick or D-pad: run. B: jump, twice for a double jump. A: dash and kick. Y: new colour. X: confetti where the right stick points. L: spin. R: bubbles. L2 and R2: jets; press both to float, harder to float higher. Press a stick: squish or wave. SELECT: back home. START: pause. On a phone, tap the centre of a stick to press it, or hold the centre to keep it pressed.',
    keyboard: 'Arrows or WASD: run. Space: jump, twice for a double jump. Shift: dash and kick. X: new colour. Y: confetti. Q and E: jets; hold both to float. R: back home. Enter: pause. A phone or gamepad adds both sticks and the shoulder buttons.',
  },
};

export const COLOURS = ['#f18368', '#53b8c2', '#e9bc52', '#ad91d4', '#77bd84', '#ed91b4'];
export const keyNames = p => p.mode === 'keyboard'
  ? {face: ['Space', 'Shift', 'X', 'Y'], home: 'R', pause: 'Enter', triggers: ['Q', 'E']}
  : {face: ['B', 'A', 'Y', 'X'], home: 'SELECT', pause: 'START', triggers: ['L2', 'R2']};
export const ACTIONS = ['Jump', 'Dash', 'Colour', 'Confetti'];
// The controls each player can try, by the inputs that prove them: buttons 0-15, then the four
// stick axes (16-19). A stick counts once it moves any way. A keyboard has fewer keys.
export const CONTROLS = {
  gamepad: [
    ['L', [4]], ['R', [5]], ['L2', [6]], ['R2', [7]], ['up', [12]], ['down', [13]], ['left', [14]], ['right', [15]],
    ['B', [0]], ['A', [1]], ['Y', [2]], ['X', [3]], ['SELECT', [8]], ['START', [9]],
    ['left stick', [16, 17]], ['right stick', [18, 19]], ['L3', [10]], ['R3', [11]],
  ],
  keyboard: [
    ['up', [12]], ['down', [13]], ['left', [14]], ['right', [15]], ['Space', [0]], ['Shift', [1]],
    ['X', [2]], ['Y', [3]], ['Q', [6]], ['E', [7]], ['R', [8]], ['Enter', [9]],
  ],
};
export const triedCount = p => CONTROLS[p.mode === 'keyboard' ? 'keyboard' : 'gamepad'].filter(([, ids]) => ids.some(i => p.tested[i])).length;
export const controlCount = p => CONTROLS[p.mode === 'keyboard' ? 'keyboard' : 'gamepad'].length;

const HOME = [[-2, 1.4], [2, 1.4], [-2, -1.6], [2, -1.6]];
// Three arches are the goals: two at the back of the island and one at the front. The ball must
// pass between the posts.
export const GOALS = [{x: -6.2, z: -2.8, half: .9}, {x: 6.2, z: -2.8, half: .9}, {x: 0, z: 3.9, half: .9}];
export const ARCH_NAMES = ['left', 'right', 'front'];
// The arch run, once someone has tried every button or scored: the three arches lit in an order,
// to score through one after another. Everyone on the island shares the one ball and the one run.
// A goal through the lit first arch starts the clock; each next arch must come within RUN.wait
// seconds or the run stops and waits at arch 1 again. A wrong arch is still a goal and costs only
// time. Finishing names the time against the best; then a new order is lit.
export const RUN = Object.freeze({wait: 30});
export const BALL = {radius: .55, home: [0, -.4]};
const ISLAND = [8.3, 6.2];
const BODY = .45;
const raw = input => ({
  axes: Array.from({length: 4}, (_, i) => clamp(Number.isFinite(input.axes?.[i]) ? input.axes[i] : 0, -1, 1)),
  buttons: Array.from({length: 16}, (_, i) => clamp(Number.isFinite(input.buttons?.[i]) ? input.buttons[i] : 0, 0, 1)),
});

export function create(players, seed) {
  const g = base(definition.id, players, seed), s = g.public;
  s.phase = 'play'; s.countdown = 0; s.renderer = definition.renderer; s.effectId = 0; s.effects = [];
  s.actors = s.players.map((p, i) => ({
    ...p, mode: players[i].source === 'keyboard' || p.id === 'keyboard' ? 'keyboard' : 'gamepad',
    x: HOME[i % 4][0], z: HOME[i % 4][1], y: 0, vy: 0, heading: 0, aim: 0,
    aimX: 0, aimY: 0, colour: i % COLOURS.length, home: i % 4, moving: 0, jumps: 0,
    dash: 0, dashX: 0, dashZ: 1, dashWait: 0, spin: 0, wave: 0, squish: 0, kx: 0, kz: 0, dizzy: 0,
    bubbleAt: 0, notice: 'Try every button', noticeUntil: 4, input: NEUTRAL(),
    connected: true, retired: false, paused: false, tested: Array(20).fill(false), complete: false, completeAt: null,
  }));
  s.ball = {x: BALL.home[0], z: BALL.home[1], y: 0, vx: 0, vz: 0, vy: 0, roll: 0, rollX: 0, rollZ: 1, touch: null, resetAt: 0, goals: 0};
  s.run = initialRun(g);
  return g;
}
function shuffle(g) {
  const order = [0, 1, 2];
  for (let i = 2; i > 0; i--) {const j = Math.floor(g.rng() * (i + 1)) % (i + 1); [order[i], order[j]] = [order[j], order[i]];}
  return order;
}
export const initialRun = g => ({open: false, live: false, order: shuffle(g), step: 0, startedAt: 0, lastAt: 0, best: null, finished: 0, last: null});
/** The arch the run wants next, or null while the run is not open. */
export const nextArch = run => run?.open ? run.order[run.step] : null;
// Notices also fill the phone LCD, which takes printable ASCII only.
function runNotice(g, line, cue, rumble) {
  for (const p of g.public.actors) if (p.connected && !p.retired) notice(g, p, line, cue, rumble);
}
// A goal through arch i, scored by `scorer` (or nobody). Returns true when it moved the run on.
function runGoal(g, i, scorer) {
  const s = g.public, run = s.run;
  if (!run.open) return false;
  if (run.order[run.step] !== i) {
    if (run.live && scorer) notice(g, scorer, `Wrong arch: go ${ARCH_NAMES[run.order[run.step]]}`, 'ui.cancel', {low: .15, high: 0, durationMs: 60});
    return false;
  }
  run.step++; run.lastAt = s.time;
  if (run.step === 1) {
    run.live = true; run.startedAt = s.time;
    runNotice(g, `Arch run! Go ${ARCH_NAMES[run.order[1]]}`, 'game.ready', {low: .3, high: .3, durationMs: 120});
    return true;
  }
  if (run.step < 3) {
    runNotice(g, `${run.step} of 3! Go ${ARCH_NAMES[run.order[run.step]]}`, 'game.pickup', {low: .35, high: .45, durationMs: 120});
    return true;
  }
  const seconds = Math.round((s.time - run.startedAt) * 10) / 10, record = run.best === null || seconds < run.best;
  run.last = {seconds, record, previous: run.best, at: s.time};
  if (record) run.best = seconds;
  run.finished++;
  effect(g, scorer, 'complete', 40, {x: GOALS[i].x, z: GOALS[i].z, y: .6});
  runNotice(g, record ? `${seconds.toFixed(1)} s! New best!` : `${seconds.toFixed(1)} s, best ${run.best.toFixed(1)}`, 'game.win', {low: .7, high: .8, durationMs: 380});
  Object.assign(run, {live: false, step: 0, order: shuffle(g)});
  return true;
}
function runStep(g) {
  const s = g.public;
  s.run ??= initialRun(g);
  const run = s.run;
  // The run opens once the island has been played with: every button tried, or a goal scored.
  if (!run.open && (s.ball.goals > 0 || s.actors.some(p => p.complete && !p.retired))) run.open = true;
  if (run.live && s.time - run.lastAt > RUN.wait) {
    Object.assign(run, {live: false, step: 0, last: {seconds: null, stopped: true, at: s.time}});
    runNotice(g, `Run over. Go ${ARCH_NAMES[run.order[0]]}`, 'game.warning', {low: .2, high: 0, durationMs: 90});
  }
}

function effect(g, p, type, count = 1, extra = {}) {
  g.public.effects.push({id: ++g.public.effectId, type, playerId: p?.id ?? null, x: p?.x ?? 0, y: p?.y ?? 0, z: p?.z ?? 0, colour: p ? COLOURS[p.colour] : '#ffffff', at: g.public.time, count, ...extra});
  if (g.public.effects.length > 48) g.public.effects.shift();
}
function notice(g, p, line, cue = 'ui.confirm', rumble = {low: .22, high: .12, durationMs: 80}) {
  p.notice = line; p.noticeUntil = g.public.time + 1.7;
  if (cue) phoneCue(g, p.id, cue, rumble);
}
function home(p) {
  [p.x, p.z] = HOME[p.home]; p.y = p.vy = p.dash = p.moving = p.kx = p.kz = 0;
}
// Aimed effects follow the right stick when it is pushed, else the way the character faces.
const aimAngle = p => Math.hypot(p.aimX, p.aimY) > .3 ? p.aim : p.heading;

export function step(g, inputs, dt) {
  if (!Number.isFinite(dt) || dt <= 0) return;
  if (dt > 1 / 60 + 1e-8) {
    for (let left = Math.min(dt, .25); left > 1e-8; left -= 1 / 60) step(g, inputs, Math.min(left, 1 / 60));
    return;
  }
  const s = g.public;
  s.time += dt;
  s.effects = s.effects.filter(e => s.time - e.at < 2.4);
  for (const p of s.actors) {
    const input = p.connected && !p.retired ? raw(inputFor(inputs, p.id)) : NEUTRAL();
    p.input = input;
    const before = triedCount(p);
    input.buttons.forEach((v, i) => {if (v > .02) p.tested[i] = true;});
    input.axes.forEach((v, i) => {if (Math.abs(v) > .12) p.tested[16 + i] = true;});
    const now = triedCount(p);
    if (now > before && !p.complete) {
      if (now >= controlCount(p)) {
        p.complete = true; p.completeAt = s.time; effect(g, p, 'complete', 40);
        notice(g, p, `All ${controlCount(p)} work!`, 'game.win', {low: .6, high: .8, durationMs: 420});
      } else phoneCue(g, p.id, 'ui.tap', {low: .05, high: .35, durationMs: 35});
    }
    const edge = buttonEdges(g, p.id, input), keys = keyNames(p);
    if (edge(9)) {p.paused = !p.paused; notice(g, p, p.paused ? `${keys.pause} to keep playing` : 'Here we go!');}
    if (!p.connected || p.retired || p.paused) {p.moving = 0; continue;}
    p.dashWait = Math.max(0, p.dashWait - dt); p.dizzy = Math.max(0, p.dizzy - dt);
    p.wave = Math.max(0, p.wave - dt); p.squish = Math.max(0, p.squish - dt);
    let [mx, mz] = movement(input);
    const length = Math.hypot(mx, mz); if (length > 1) {mx /= length; mz /= length;}
    p.moving = Math.min(1, length);
    if (p.moving > .03) p.heading = Math.atan2(mx, mz);
    p.aimX = input.axes[2]; p.aimY = input.axes[3];
    if (Math.hypot(p.aimX, p.aimY) > .06) p.aim = Math.atan2(p.aimX, p.aimY);
    // B jumps, and once more in the air.
    if (edge(0) && p.jumps < 2) {
      p.vy = p.jumps ? 6.4 : 7.2; p.jumps++;
      if (p.jumps === 2) effect(g, p, 'double');
      notice(g, p, p.jumps === 2 ? `${keys.face[0]}: double jump!` : `${keys.face[0]}: jump!`, 'game.jump');
    }
    if (edge(1) && !p.dashWait) {
      p.dash = .22; p.dashWait = .6;
      p.dashX = p.moving > .03 ? mx : Math.sin(p.heading); p.dashZ = p.moving > .03 ? mz : Math.cos(p.heading);
      effect(g, p, 'dash'); notice(g, p, `${keys.face[1]}: dash!`, 'game.boost');
    }
    if (edge(2)) {p.colour = (p.colour + 1) % COLOURS.length; effect(g, p, 'colour'); notice(g, p, `${keys.face[2]}: new colour!`);}
    if (edge(3)) {effect(g, p, 'confetti', 26, {dir: aimAngle(p)}); notice(g, p, `${keys.face[3]}: confetti!`, 'game.unlock');}
    if (edge(4)) notice(g, p, 'L: spin!');
    if (input.buttons[4] > .5) p.spin = (p.spin + dt * 10) % (Math.PI * 2);
    else {
      // Return by the shortest arc; even half a turn settles within .25 seconds.
      const offset = Math.atan2(Math.sin(p.spin), Math.cos(p.spin));
      p.spin = Math.sign(offset) * Math.max(0, Math.abs(offset) - dt * Math.PI / .25);
    }
    if (input.buttons[5] > .5 && s.time >= p.bubbleAt) {p.bubbleAt = s.time + .14; effect(g, p, 'bubble', 3, {dir: aimAngle(p)});}
    if (edge(5)) notice(g, p, 'R: bubbles!', 'game.charge');
    if (edge(6) || edge(7)) notice(g, p, `${keys.triggers[0]} + ${keys.triggers[1]}: jets!`, 'game.boost', {low: .3, high: .2, durationMs: 90});
    if (edge(8)) {home(p); effect(g, p, 'home'); notice(g, p, `${keys.home}: home`);}
    if (edge(10)) {p.squish = .6; notice(g, p, 'Squish!');}
    if (edge(11)) {p.wave = 1.4; notice(g, p, 'Hello!');}
    const dash = p.dash > 0, speed = p.dizzy > 0 ? 1.8 : 3.9;
    p.x += ((dash ? p.dashX * 13 : mx * speed) + p.kx) * dt;
    p.z += ((dash ? p.dashZ * 13 : mz * speed) + p.kz) * dt;
    const fade = Math.exp(-6 * dt); p.kx *= fade; p.kz *= fade;
    p.dash = Math.max(0, p.dash - dt);
    const radius = Math.hypot(p.x / ISLAND[0], p.z / ISLAND[1]);
    if (radius > 1) {p.x /= radius; p.z /= radius;}
    // The triggers are jets. Both together lift the character; the harder they are pressed, the higher.
    const l = input.buttons[6], r = input.buttons[7], lift = Math.min(l, r) * 1.8 + Math.max(l, r) * .2;
    p.vy -= 19 * dt;
    if (lift > .05) p.vy = Math.max(p.vy, (lift - p.y) * 7);
    p.y = Math.max(0, p.y + p.vy * dt);
    if (!p.y) {p.vy = 0; p.jumps = 0;}
  }
  bump(g, dt);
  stepBall(g, dt);
  runStep(g);
  g.revision++;
}

// A dash into another player knocks them aside; anyone else is just nudged apart.
function bump(g) {
  const list = g.public.actors.filter(p => p.connected && !p.retired && !p.paused);
  for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
    const a = list[i], b = list[j], dx = b.x - a.x, dz = b.z - a.z, d = Math.hypot(dx, dz);
    if (d >= BODY * 2 || Math.abs(a.y - b.y) > 1.1) continue;
    const nx = d > 1e-6 ? dx / d : 1, nz = d > 1e-6 ? dz / d : 0, push = (BODY * 2 - d) / 2;
    a.x -= nx * push; a.z -= nz * push; b.x += nx * push; b.z += nz * push;
    for (const [hitter, hit, sign] of [[a, b, 1], [b, a, -1]]) {
      if (!(hitter.dash > 0) || hit.dizzy > 0) continue;
      hit.kx = nx * sign * 9; hit.kz = nz * sign * 9; hit.vy = Math.max(hit.vy, 4.5); hit.dizzy = .5;
      effect(g, hit, 'bonk'); notice(g, hit, 'Bonk!', 'game.hit', {low: .5, high: .3, durationMs: 140});
      phoneCue(g, hitter.id, 'game.hit', {low: .3, high: .2, durationMs: 90});
    }
  }
}

function stepBall(g, dt) {
  const s = g.public, b = s.ball;
  if (b.resetAt) {
    if (s.time < b.resetAt) return;
    Object.assign(b, {x: BALL.home[0], z: BALL.home[1], y: 2.5, vx: 0, vz: 0, vy: 0, touch: null, resetAt: 0});
    effect(g, null, 'ball', 1, {x: b.x, z: b.z, y: 1});
  }
  b.vy -= 19 * dt; b.y += b.vy * dt;
  if (b.y <= 0) {b.y = 0; b.vy = b.vy < -1.5 ? -b.vy * .5 : 0;}
  const drag = Math.exp(-(b.y > .01 ? .25 : 1.05) * dt); b.vx *= drag; b.vz *= drag;
  const px = b.x, pz = b.z;
  b.x += b.vx * dt; b.z += b.vz * dt;
  const speed = Math.hypot(b.vx, b.vz);
  if (speed > .05) {b.roll += speed * dt / BALL.radius; b.rollX = b.vx / speed; b.rollZ = b.vz / speed;}
  // The island's rim bounces it back.
  const rx = ISLAND[0] - .8, rz = ISLAND[1] - .8, edge = Math.hypot(b.x / rx, b.z / rz);
  if (edge > 1) {
    let nx = b.x / (rx * rx), nz = b.z / (rz * rz); const n = Math.hypot(nx, nz); nx /= n; nz /= n;
    const into = b.vx * nx + b.vz * nz;
    if (into > 0) {b.vx -= 1.7 * into * nx; b.vz -= 1.7 * into * nz;}
    b.x /= edge; b.z /= edge;
  }
  // Players kick it: running pushes, a dash or a spin sends it flying.
  for (const p of s.actors) {
    if (!p.connected || p.retired || p.paused || p.y > b.y + 1.3) continue;
    const dx = b.x - p.x, dz = b.z - p.z, d = Math.hypot(dx, dz), reach = BODY + BALL.radius;
    if (d >= reach) continue;
    const nx = d > 1e-6 ? dx / d : Math.sin(p.heading), nz = d > 1e-6 ? dz / d : Math.cos(p.heading);
    b.x = p.x + nx * reach; b.z = p.z + nz * reach;
    const spinning = p.input.buttons[4] > .5, run = p.moving * 3.9;
    const kick = p.dash > 0 ? 12.5 : spinning ? 9 : Math.max(1.6, run * 1.35);
    const along = b.vx * nx + b.vz * nz;
    if (along < kick) {b.vx += (kick - along) * nx; b.vz += (kick - along) * nz;}
    if (spinning) {b.vx += -nz * 3; b.vz += nx * 3;}
    if (p.dash > 0 || spinning) {
      b.vy = Math.max(b.vy, p.dash > 0 ? 4.8 : 3);
      if (b.touch !== p.id || s.time - (b.kickAt || 0) > .3) {effect(g, p, 'kick', 10, {x: b.x, z: b.z}); phoneCue(g, p.id, 'game.hit', {low: .45, high: .35, durationMs: 110});}
      b.kickAt = s.time;
    }
    b.touch = p.id;
    // Landing on top of the ball bounces the player up.
    if (p.vy < 0 && p.y > .5) {p.vy = 8.5; p.jumps = 1; effect(g, p, 'boing'); notice(g, p, 'Boing!', 'game.jump');}
  }
  // Through an arch, between its posts: a goal for whoever touched it last.
  for (const [i, goal] of GOALS.entries()) {
    const crossed = (pz - goal.z) * (b.z - goal.z) <= 0 && pz !== b.z;
    if (!crossed) continue;
    const t = (goal.z - pz) / (b.z - pz), x = px + (b.x - px) * t;
    if (Math.abs(x - goal.x) > goal.half || b.y > 1.4) continue;
    const scorer = s.actors.find(p => p.id === b.touch);
    b.goals++; b.resetAt = s.time + 1.4;
    effect(g, scorer, 'goal', 40, {x: goal.x, z: goal.z, y: .6, goal: i});
    if (scorer) {scorer.score++; notice(g, scorer, 'GOAL!', 'game.win', {low: .7, high: .6, durationMs: 300});}
    runGoal(g, i, scorer);
    break;
  }
}

export function event(g, id, name, payload = {}) {
  const p = g.public.actors.find(p => p.id === id);
  if (!p || p.retired) return false;
  if (name === 'connection' && typeof payload.connected === 'boolean') {
    p.connected = payload.connected; p.input = NEUTRAL(); p.moving = 0; g.revision++; return true;
  }
  if (name === 'retire') {p.retired = true; p.connected = false; p.input = NEUTRAL(); p.moving = 0; g.revision++; return true;}
  return false;
}

export function view(g, id) {
  const p = g.public.actors.find(p => p.id === id);
  if (!p) return {kind: 'waiting', title: definition.name, text: 'Join the next game to play.'};
  const keys = keyNames(p), total = controlCount(p), tried = triedCount(p), run = g.public.run, arch = nextArch(run);
  const runLine = arch === null ? null : run.live ? `${run.step}/3 GO ${ARCH_NAMES[arch].toUpperCase()} ${Math.floor(g.public.time - run.startedAt)}S` : `KICK: ${ARCH_NAMES[arch].toUpperCase()} ARCH`;
  return {
    kind: 'gamepad', title: definition.name, phase: 'play', labels: 'classic', faceLabels: CLASSIC_LABELS,
    modes: definition.modes, completeControls: true, start: true,
    hint: definition.instructions[p.mode || 'gamepad'],
    captions: {'face.south': 'Jump', 'face.east': 'Dash', 'face.west': 'Colour', 'face.north': 'Confetti', 'stick.left': 'Run', 'stick.right': 'Aim',
      'dpad': 'Run', 'shoulder.left': 'Spin', 'shoulder.right': 'Bubbles', 'trigger.left': 'Jet', 'trigger.right': 'Jet', 'menu.select': 'Home', 'menu.start': 'Pause'},
    instruments: {lcd: [
      `TRIED ${tried}/${total} GOALS ${p.score}`,
      `${keys.triggers[0]} ${Math.round(p.input.buttons[6] * 100)}%  ${keys.triggers[1]} ${Math.round(p.input.buttons[7] * 100)}%`,
      !p.connected ? 'RECONNECT TO PLAY' : p.paused ? `${keys.pause.toUpperCase()} TO KEEP GOING` : p.noticeUntil > g.public.time ? p.notice.toUpperCase() : runLine && (p.complete || run.live) ? runLine : p.complete ? `ALL ${total} WORK!` : 'TRY EVERY BUTTON',
    ].map(line => line.slice(0, 20))},
  };
}
/** The shared scene draws between two snapshots (scene.mjs): the beach ball rolls smoothly from
 *  one to the next, and snaps when a goal resets it or it jumps 3 m or more. */
export function interpolate(v, A, B, t) {
  const a = A.ball, b = B.ball;
  if (!a || !b) return v;
  v.ball = Math.hypot(b.x - a.x, b.z - a.z) < 3 && !a.resetAt === !b.resetAt
    ? {...a, x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t} : {...a};
  return v;
}
export function connect(host, g, options = {}) {
  for (const p of g.public.actors) {
    const mode = options.modes?.[p.id];
    if (['keyboard', 'gamepad'].includes(mode)) p.mode = mode;
    else if (host.players.get(p.id)?.source === 'keyboard') p.mode = 'keyboard';
  }
  const binding = connectGame(host, g, {definition, step, event, view}, options);
  binding.setMode = (id, mode) => {
    const p = g.public.actors.find(p => p.id === id);
    if (!p || !['keyboard', 'gamepad'].includes(mode)) return false;
    p.mode = mode; binding.sync(true); return true;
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
    entry.ready = import('./gamepad-scene.mjs').then(m => {entry.renderer = m.createRenderer();}).catch(error => {entry.error = error;});
  }
  if (entry.renderer) {entry.renderer.draw(ctx, state?.public || state, options); return;}
  ctx.fillStyle = '#edf3e4'; ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.fillStyle = '#24473e'; ctx.font = '600 24px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(entry.error ? 'Turn on WebGL in your browser, then reload.' : 'Opening the playground…', ctx.canvas.width / 2, ctx.canvas.height / 2);
}
