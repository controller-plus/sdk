// A waiting game that plays itself. While nobody has joined, the shared screen shows the game being
// played by computer players behind its title, as an arcade machine does (see createScene).
//
// Games with computer players of their own simply start with four of them. The others get a pilot here:
// a function that looks at the game like a player looks at the screen, and answers with controller input.
// Nothing leaves this file: no room, no seat, no sound, no phone cue.
import {GAMES, createGame} from './index.mjs';
import {roadX, roadHeading} from './car-drive.mjs';
import {project} from './shooter-range.mjs';
import {SPOTS, BOARD, TOWN_RULES as RULES} from './town-play.mjs';
import {EYE} from './town.mjs';
import {arrival} from './racket-assist.mjs';
import {GOALS, BALL} from './gamepad-demo.mjs';

const STEP = 1 / 60;
const CAST = [['Mira', '#ef6b42'], ['Tomo', '#2f9fd0'], ['Pip', '#f2c94c'], ['Nova', '#8f6be0'], ['Bea', '#4fb477'], ['Rex', '#e0589a']];
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const pad = (axes = [0, 0, 0, 0], held = {}) => ({axes, buttons: Array.from({length: 16}, (_, i) => held[i] || 0)});
/** How calmly the first-person view moves in a waiting game: turning and tilting (radians a second), how quickly a
 *  turn starts and stops (radians a second, each second), walking (metres a second), and how far to a side of the
 *  saloon it ever looks (radians). */
const CALM = Object.freeze({turn: .3, tilt: .2, start: .5, walk: .7, wide: .85});
// The stick position that gives a wanted speed (0 to 1), past the game's own dead zone and curve (shooter.mjs, readInput).
const push = (x, y) => {const size = Math.hypot(x, y); return size < .004 ? [0, 0] : [x, y].map(n => n / size * (.12 + .78 * Math.min(1, size)));};
const fine = n => Math.sign(n) * Math.min(1, Math.abs(n)) ** (1 / 1.6);
/** The same small random stream every time, so a lobby always opens on the same good moment. */
const dice = seed => () => {seed = seed * 1664525 + 1013904223 >>> 0; return seed / 4294967296;};

// Each pilot: start(state) may return a memory; play(state, memory, time, random) returns {playerId: input}.
const PILOTS = {
  // Keeps to the lane by looking a little ahead, slides through the bends and spends the nitro on the straights.
  'car-demo': {players: 1, play({public: s}, m) {
    const p = s.vehicle, look = 16 + Math.abs(p.speed) * .55, aim = wrap(Math.atan2(roadX(p.z + look) - 2.9 - p.x, look) - p.yaw - p.drift);
    const bend = Math.abs(wrap(roadHeading(p.z + 70) - roadHeading(p.z)));
    if (bend > .3 && p.speed > 26) m.slide = s.time + .9;
    const slide = s.time < (m.slide ?? 0) && Math.abs(aim) > .05, straight = bend < .14 && Math.abs(aim) < .08;
    if (straight && p.nitro > .75) m.burn = true; else if (!straight || p.nitro < .02) m.burn = false;
    return {[p.id]: pad([slide ? clamp(-aim * 5, -1, 1) : Math.abs(aim) < .06 ? 0 : clamp(-aim * 2.6, -1, 1), 0, 0, 0], {7: 1, 2: slide ? 1 : 0, 0: m.burn ? 1 : 0})};
  }},
  // Steers at the next ring; now and then a roll, a burst of speed or fireworks.
  'plane-demo': {players: 1, play({public: s}, m, time, random) {
    const p = s.vehicle, ring = p.rings?.list?.[0], dx = ring ? ring.x - p.x : 0, dz = ring ? ring.z - p.z : 1, far = Math.hypot(dx, dz);
    const side = ring ? wrap(Math.atan2(dx, dz) - p.yaw) : 0, held = {7: .75};
    m.next ??= time + 5;
    if (time > m.next && Math.abs(side) < .12) {m.next = time + 6 + random() * 4; m.act = ['roll', 'fire', 'boost'][m.turn = ((m.turn ?? -1) + 1) % 3]; m.until = time + (m.act === 'roll' ? .1 : 1.6);}
    if (time < (m.until ?? 0)) {if (m.act === 'roll' && far > 170) held[5] = 1; if (m.act === 'fire') held[0] = Math.floor(time * 3) % 2; if (m.act === 'boost') held[3] = 1;}
    return {[p.id]: pad([clamp(-side * 1.7, -.8, .8), 0, 0, 0], held)};
  }},
  // Flies the race as one long line: it steers for a point on the way through the next two rings, high above the roofs,
  // and moves the stick slowly, because the camera hangs behind this plane. The others fly by themselves.
  'sky-slalom': {players: 4, bots: 3, play({public: s}, m) {
    const p = s.pilots[0], way = s.gates.slice(p.next, p.next + 3); if (!way.length) return {[p.id]: pad([0, 0, 0, 0], {7: .3})};
    let from = p, left = 170, to = way[0];
    for (const ring of way) {to = ring; const d = Math.hypot(ring.x - from.x, ring.z - from.z); if (d >= left) break; left -= d; from = ring;}
    const d = Math.hypot(to.x - from.x, to.z - from.z) || 1, k = clamp(left / d, 0, 1), x = from.x + (to.x - from.x) * k, y = from.y + (to.y - from.y) * k, z = from.z + (to.z - from.z) * k;
    const side = wrap(Math.atan2(x - p.x, z - p.z) - p.yaw), up = Math.atan2(y - p.y, Math.hypot(x - p.x, z - p.z)), soft = (n, want) => n + (want - n) * .05;
    m.x = soft(m.x ?? 0, clamp(side * 1.9, -.7, .7)); m.y = soft(m.y ?? 0, clamp(up / .74, -.5, .5));
    return {[p.id]: pad([m.x, m.y, 0, 0], {7: .45})};
  }},
  // Brings the crosshair to the nearest can or bottle and fires when it is there.
  'shooter-demo': {players: 1, options: {mode: 'gamepad'}, play({public: s}, m, time) {
    const id = s.players[0].id, shot = t => project([t.x + t.vx * .09, t.y + t.vy * .09, t.z + t.vz * .09]);
    const up = s.targets.filter(t => t.phase === 'rest' || t.phase === 'air' && t.vy > -4), near = up.map(t => [t, shot(t)]).sort((a, b) =>
      Math.hypot(a[1][0] - s.aim[0], a[1][1] - s.aim[1]) - (a[0].phase === 'air' ? .2 : 0) - Math.hypot(b[1][0] - s.aim[0], b[1][1] - s.aim[1]) + (b[0].phase === 'air' ? .2 : 0))[0];
    if (!near) return {[id]: pad([clamp((.5 - s.aim[0]) * 2, -.3, .3), clamp((.45 - s.aim[1]) * 2, -.3, .3), 0, 0])};
    const dx = near[1][0] - s.aim[0], dy = near[1][1] - s.aim[1], on = Math.hypot(dx * 1.78, dy) < .03 && s.ammo > 0 && !s.reload && time - (m.at ?? 0) > .34;
    if (on) m.at = time;
    const size = Math.hypot(dx, dy) || 1, pace = clamp(size * 9, 0, 1);
    return {[id]: pad([dx / size * pace, dy / size * pace, 0, 0], {0: on ? 1 : 0})};
  }},
  // Moves like a slow film camera: it strolls in front of the saloon, picks one target, brings the view round to it
  // gently, shoots, and only then looks for the next. A gamepad's stick, since keys turn at full speed or not at all.
  'run-and-gun-demo': {players: 1, options: {mode: 'gamepad'}, play({public: s}, m, time, random) {
    const id = s.players[0].id, hero = s.hero, bearing = o => Math.atan2(o.x - hero.x, hero.z - o.z), off = o => wrap(bearing(o) - hero.yaw);
    // Only what the camera sees is staged. Tumbleweeds roll at the player and would shake the picture.
    const ahead = o => Math.abs(wrap(bearing(o))) < CALM.wide;
    s.weedAt = null;
    if (s.boards.some(b => !ahead(SPOTS[b.spot]))) {s.boards = s.boards.filter(b => ahead(SPOTS[b.spot])); s.boardAt = time + .4;}
    const open = [...s.boards.filter(b => b.phase === 'up').map(b => ({id: b.id, x: SPOTS[b.spot].x, y: SPOTS[b.spot].y + BOARD.height * .55, z: SPOTS[b.spot].z, first: 0, left: b.until - s.time})),
      ...s.targets.filter(t => t.phase === 'rest').map(t => ({id: t.id, x: t.x, y: t.y, z: t.z, first: 1, left: 9}))].filter(o => ahead(o) && Math.abs(off(o)) / CALM.turn + .8 < o.left);
    let goal = open.find(o => o.id === m.goal);
    if (!goal && time > (m.rest ?? 0)) {goal = open.sort((p, q) => p.first - q.first || Math.abs(off(p)) - Math.abs(off(q)))[0]; m.goal = goal?.id;}
    const yaw = goal ? off(goal) : wrap(-hero.yaw) * .25, pitch = (goal ? Math.atan2(goal.y - EYE, Math.hypot(goal.x - hero.x, goal.z - hero.z)) : .04) - hero.pitch;
    // Eased: slower the nearer it is, never faster than CALM, and never starting or stopping with a jerk.
    const ease = (now, wrong, most) => now + clamp(clamp(wrong * 2.6, -most, most) - now, -CALM.start * STEP, CALM.start * STEP);
    m.wy = ease(m.wy ?? 0, yaw, CALM.turn); m.wp = ease(m.wp ?? 0, pitch, CALM.tilt);
    const on = !!goal && !!s.lock && Math.abs(yaw) < .035 && Math.abs(pitch) < .035 && time - (m.at ?? 0) > .9;
    if (on) {m.at = time; m.rest = time + .8;}
    // The walk: to a star that fell in front of the saloon, else somewhere new, slower than a stroll.
    const star = s.stars.find(o => s.time - o.at > .6 && o.z > -4), spot = star || m.walk;
    if (!star && (!m.walk || Math.hypot(m.walk.x - hero.x, m.walk.z - hero.z) < .5 || time > m.next)) {m.walk = {x: (random() - .5) * 6, z: 1 + random() * 4.5}; m.next = time + 9;}
    const dx = spot ? spot.x - hero.x : 0, dz = spot ? spot.z - hero.z : 0, far = Math.hypot(dx, dz) || 1, pace = Math.min(CALM.walk, far * .8);
    for (const [axis, want] of [['vx', dx / far * pace], ['vz', dz / far * pace]]) m[axis] = (m[axis] ?? 0) + clamp(want - (m[axis] ?? 0), -.9 * STEP, .9 * STEP);
    const sin = Math.sin(hero.yaw), cos = Math.cos(hero.yaw), steady = s.lock ? RULES.turn.sticky : 1;
    return {[id]: pad([...push((cos * m.vx + sin * m.vz) / RULES.speed, (cos * m.vz - sin * m.vx) / RULES.speed),
      ...push(fine(m.wy / steady / RULES.turn.pad), -fine(m.wp / steady / (RULES.turn.tilt * 1.4)))], {0: on ? 1 : 0})};
  }},
  // Meets every ball and turns the strings towards the lit target.
  'racket-demo': {players: 1, options: {mode: 'gamepad'}, play({public: s}, m) {
    const id = s.players[0].id, a = arrival(s.ball, s.time), left = a ? a.at - s.time : 9, target = [-3.8, 0, 3.8][s.lit ?? 1] ?? 0;
    // Turn towards the target as the ball comes in, and back to the middle while it flies.
    const want = left < .75 ? clamp(target / 3.8 * .62, -.62, .62) : 0;
    m.aim = (m.aim ?? 0) + (want - (m.aim ?? 0)) * .09;
    const hit = left < .09 && m.ball !== s.feedId;
    if (hit) m.ball = s.feedId;
    return {[id]: pad([m.aim, 0, 0, 0], {0: hit ? 1 : 0})};
  }},
  // Four friends on the island: some run after the ball and shoot at an arch, the others play with every button.
  'gamepad-demo': {players: 4, play({public: s}, m, time, random) {
    const out = {}, b = s.ball;
    s.actors.forEach((p, i) => {
      const mine = m[p.id] ||= {next: .4 + i * .35, x: p.x, z: p.z, held: 0, until: 0}, held = {};
      if (time > mine.next) {
        mine.next = time + .9 + random() * 1.5; mine.x = (random() - .5) * 11; mine.z = (random() - .5) * 7;
        mine.held = [0, 3, 2, 1, 5, 4, 0, 7][Math.floor(random() * 8)]; mine.until = time + ([4, 5, 7].includes(mine.held) ? .9 : .12); mine.again = mine.held === 0 && random() < .6 ? time + .32 : 0;
      }
      let tx = mine.x, tz = mine.z;
      if (i < 2 && !b.resetAt) {
        // Behind the ball, seen from the arch, then through it.
        const goal = GOALS[(b.goals + i) % GOALS.length], gx = goal.x - b.x, gz = goal.z - b.z, n = Math.hypot(gx, gz) || 1, bx = b.x - gx / n * 1.15, bz = b.z - gz / n * 1.15;
        const ready = Math.hypot(bx - p.x, bz - p.z) < .55 || mine.shoot > time;
        if (Math.hypot(bx - p.x, bz - p.z) < .55 && !(mine.shoot > time)) mine.shoot = time + .7;
        [tx, tz] = ready ? [b.x + gx / n * BALL.radius, b.z + gz / n * BALL.radius] : [bx, bz];
        if (ready && Math.hypot(b.x - p.x, b.z - p.z) < 1.35) held[1] = 1;
      } else if (time < mine.until || mine.again && time > mine.again && time < mine.again + .1) {held[mine.held] = mine.held === 7 ? .8 : 1; if (mine.held === 7) held[6] = .8;}
      const dx = tx - p.x, dz = tz - p.z, d = Math.hypot(dx, dz), k = d > .25 ? Math.min(1, d / .9) / d : 0;
      out[p.id] = pad([dx * k, dz * k, 0, 0], held);
    });
    return out;
  }},
  // A crew of three turns one dial at a time to its digit, slips once in a while, and opens each lock together.
  'signal-vault': {players: 3, play(g, m, time, random) {
    const s = g.public, out = {}, answer = g.secret.answer;
    if (s.phase === 'sync') {for (const p of s.players) out[p.id] = pad([0, 0, 0, 0], {0: 1}); m.wait = time + 1; return out;}
    if (time < (m.wait ?? 1.2)) return out;
    const i = s.dials.findIndex((value, k) => value !== answer[k] && m.slip !== `${s.locks}:${k}`), id = s.players[(i + s.locks + s.players.length) % s.players.length].id;
    m.wait = time + .24 + random() * .16;
    if (i < 0) {GAMES['signal-vault'].event(g, s.players[s.locks % s.players.length].id, 'submit', {lock: s.locks}); m.slip = null; m.wait = time + 1.4; return out;}
    if (!m.tried?.includes(s.locks) && i === 2) {(m.tried ||= []).push(s.locks); if (s.locks % 2 === 0) {m.slip = `${s.locks}:2`; return out;}}
    const up = (answer[i] - s.dials[i] + 10) % 10 <= 5;
    GAMES['signal-vault'].event(g, id, 'dial', {index: i, value: (s.dials[i] + (up ? 1 : 9)) % 10});
    if (s.dials[i] === answer[i]) m.wait = time + .55;
    return out;
  }},
};
// Games with computer players of their own: how many take part.
const TABLES = {'bumper-circuit': 6, 'orbit-crew': 4, 'midnight-table': 6, 'ink-heist': 5, 'rally-court': 4};
// Where a round starts to be worth watching (skip, seconds), how long its end stays (rest, seconds; hold
// stops on the last moment before it instead), how far the picture moves up to clear the title (lift, of its height),
// and how quickly the shown plane's nose follows (ease, per second), because the camera hangs on it.
const SHOW = {
  'racket-demo': {skip: 3, lift: .1}, 'gamepad-demo': {skip: 1, lift: .1}, 'shooter-demo': {skip: 5, rest: 1.5, lift: .08}, 'plane-demo': {skip: 1.5, lift: .1},
  'car-demo': {skip: 5, lift: .06}, 'run-and-gun-demo': {skip: 5, rest: 1.5, lift: .17}, 'bumper-circuit': {skip: 6, rest: 2}, 'sky-slalom': {skip: 6, rest: 1.5, lift: .08, ease: 3},
  'orbit-crew': {skip: 16, rest: 1.5, lift: .11}, 'midnight-table': {skip: 6, rest: 5, lift: .03}, 'ink-heist': {skip: 9, hold: true, lift: .09}, 'signal-vault': {skip: 2, rest: 4}, 'rally-court': {skip: 6, rest: 1, lift: .1},
};
const FADE = .45;

/** Whether a game can play itself. */
export const canAttract = id => !!GAMES[id] && !!(PILOTS[id] || TABLES[id]);

/**
 * A round of `id` that plays itself, for ever.
 *   step(dt)   moves it on
 *   picture()  the public state to draw. Its first player counts as a person, so that the picture follows them.
 */
export function createAttract(id, seed = 11) {
  if (!canAttract(id)) throw new Error('This game cannot play itself.');
  const game = GAMES[id], pilot = PILOTS[id], count = pilot?.players || TABLES[id], {skip = 0, rest = 0, hold = false, lift = 0, ease = 0} = SHOW[id] || {};
  let state, memory, random, time, nose, rounds = 0, left = 0, since = 0, owed = 0;
  function begin() {
    const players = CAST.slice(0, count).map(([name, color], i) => ({id: `demo-${i + 1}`, name, color, ...(pilot && i < count - (pilot.bots || 0) ? {source: 'gamepad', controllerMode: 'gamepad'} : {bot: true})}));
    ({state} = createGame(id, players, seed + rounds * 97, pilot?.options));
    memory = {}; random = dice(seed + rounds * 31); time = 0; left = 0; nose = 0; rounds++;
    for (let t = 0; t < skip; t += STEP) tick();
    since = 0;
  }
  const ended = s => s.phase === 'end' || s.stage === 'over';
  function tick() {
    time += STEP; since += STEP;
    if (left && hold) {left += STEP; return;}
    const before = hold ? structuredClone(state.public) : null;
    game.step(state, pilot ? pilot.play(state, memory, time, random) : {}, STEP);
    if (state.secret?.feedback) state.secret.feedback.length = 0;
    if (ease) nose += (state.public.pilots[0].pitch - nose) * (1 - Math.exp(-ease * STEP));
    if (ended(state.public)) {left += STEP; if (before && !ended(before)) state.public = before;}
  }
  begin();
  return {
    id,
    step(dt) {
      owed = Math.min(owed + dt, .25);
      while (owed >= STEP) {tick(); owed -= STEP;}
      if (left > rest + FADE) begin();
    },
    picture() {
      const s = structuredClone(state.public);
      if (ease) s.pilots[0].pitch = nose;
      if (!pilot) for (const list of [s.players, s.cars, s.pilots, s.ships]) if (list?.[0]) delete list[0].bot;
      return s;
    },
    /** How dark the picture is, 0 to 1: rounds change behind a short fade. */
    get dark() {return clamp(Math.max((left - rest) / FADE, 1 - since / FADE), 0, 1);},
    lift,
    get state() {return state;},
    get rounds() {return rounds;},
  };
}
