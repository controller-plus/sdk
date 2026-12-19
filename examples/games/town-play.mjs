// Run and Gun Demo in play: the first-person part of the game. The player walks the town square
// with a stick and looks about with the phone: the crosshair stays in the middle of the screen and
// the view follows the phone, turning on while it points past a side of the screen (or with a
// gamepad's right stick, or the arrow keys), and shoots the outlaw boards that flip up all round
// it before they fire, the cans and bottles on the rails, and the tumbleweeds that roll in. Shot
// boards and cans drop stars to walk over. The gun itself (its line-up, its shots and reloads) is
// Shooter Demo's, in shooter.mjs, which calls these functions for this game.
import {clamp, phoneCue} from './common.mjs';
import {CAN, BOTTLE, MENU} from './shooter-range.mjs';
import {START, EYE, FOV, ASPECT, BODY, PITCH, BOUNDS, SPOTS, BOARD, SLOTS, TOWN_CRATE, ENTRIES, TUMBLE, tumbleHeight, eyes, seeFrom, sizeFrom, ray, solidAlong, keepOut} from './town.mjs';

/**
 * The numbers of the town. `speed`: walking, metres a second. `turn`: how fast the view turns,
 * radians a second: `most` with the phone pointed past a side of the screen (full speed `past`
 * screen widths beyond its edge), or with a finger held at a side of the aim glass (from `glass`
 * of its width from the middle); `tilt` up and down, `pad` with a gamepad's right stick at full,
 * `keys` with the arrow keys; `sticky` slows a gamepad over a target and `track` is how quickly
 * the keyboard's view comes round to what is in sight. `board`: an outlaw board is worth `points`, or `quick` when
 * it is shot within `quickTime` seconds of standing up; it stands `stayFirst` seconds at the start
 * of a round and `stayLast` at its end, the last `warn` of them aiming, then fires and costs
 * `cost` points. The first stands `first` seconds into a round; the next follow every `gapFirst`
 * to `gapLast` seconds, never nearer than `near` metres nor steeper than `steep` radians above
 * the eyes. A star is `star` points, lands in `starFall` seconds, lies `starLife` and is taken from
 * `reach` metres. A rail refills `refill` seconds after its can or bottle is gone. A tumbleweed
 * rolls in `weed.first` seconds into a round, then every `weed.every`.
 */
export const TOWN_RULES = Object.freeze({
  round: 90, assist: .03, assistAir: .055, pad: .015, reload: .6, speed: 3.6,
  turn: Object.freeze({past: .3, most: 2.1, glass: .4, tilt: .9, pad: 2.6, keys: 1.75, sticky: .45, track: 6}),
  board: Object.freeze({points: 20, quick: 30, quickTime: 1.2, cost: 5, stayFirst: 5, stayLast: 4, warn: 1.3, rise: .3, first: 1.2, gapFirst: 3, gapLast: 1.6, near: 4.5, steep: .45}),
  star: 10, starFall: .45, starLife: 9, reach: .8, refill: 5, gravity: 6.4,
  weed: Object.freeze({speed: 3, first: 14, every: 7, points: 5, cost: 5, daze: .5, safe: 1.6}),
});
const R = TOWN_RULES, B = TOWN_RULES.board, W = TOWN_RULES.weed;
const say = (g, words) => {g.public.action = words; g.public.actionAt = g.public.time;};
function fx(g, type, data = {}) {
  const s = g.public;
  s.effects.push({id: ++s.effectId, type, at: s.time, ...data});
  if (s.effects.length > 28) s.effects.splice(0, s.effects.length - 28);
}
const turnTo = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const wrapAngle = a => Math.atan2(Math.sin(a), Math.cos(a));
/** The way a point is, as a yaw from where the player stands. */
const bearing = (hero, x, z) => Math.atan2(x - hero.x, -(z - hero.z));

/** The fields this game adds to Shooter Demo's state. */
export function setup(s) {
  Object.assign(s, {hero: {x: START.x, z: START.z, yaw: START.yaw, pitch: START.pitch, base: START.yaw, tilt: 0, vx: 0, vz: 0, wy: 0, wp: 0, hurtAt: -10},
    boards: [], stars: [], weeds: [], spotAt: {}, refill: {}, boardAt: null, weedAt: null, grabbed: 0, outlaws: 0, bangs: 0, lock: null});
}
/** The player's eyes now. */
export const look = s => eyes(s.hero);
/** Where the middle of a board is, standing; and its head, which shows over what it hides behind. */
export const boardMiddle = spot => [spot.x, spot.y + BOARD.height / 2, spot.z];
const boardHead = spot => [spot.x, spot.y + BOARD.height * .82, spot.z];
const standing = (s, slot, delay) => {
  // About one in three is a bottle.
  const at = SLOTS[slot], type = (slot + s.nextId) % 3 === 0 ? 'bottle' : 'can';
  return {id: s.nextId++, type, phase: 'rise', born: s.time + delay, slot, x: at.x, y: at.top + (type === 'can' ? CAN.height : BOTTLE.height) / 2, z: at.z,
    vx: 0, vy: 0, vz: 0, turn: 0, spin: 0, axis: [0, 0, 1], hits: 0, look: (s.nextId * 7 + slot) % 5};
};

export function newRound(g) {
  const s = g.public;
  Object.assign(s, {boards: [], stars: [], weeds: [], spotAt: {}, refill: {}, grabbed: 0, outlaws: 0, bangs: 0, crate: true,
    boardAt: s.time + B.first, weedAt: s.time + W.first, targets: SLOTS.map((_, slot) => standing(s, slot, slot * .05))});
  s.hero.hurtAt = -10;
}
export function endRound(g) {
  const s = g.public;
  for (const b of s.boards) if (b.phase === 'up') {b.phase = 'gone'; b.hitAt = s.time;}
  s.weeds = []; s.stars = [];
}

const TAN_TALL = Math.tan(FOV * Math.PI / 360), TAN_WIDE = TAN_TALL * ASPECT;
/**
 * Where the view looks with the phone pointed at (u, v) of the screen, as the line-up measured it
 * (past its edges too). The crosshair stays in the middle of the screen and the view comes to the
 * phone: pointed at a spot of the screen, the view turns until what was at that spot is in the
 * middle (`yaw` from the player's heading, `pitch` from level). Pointed past the left or right
 * edge, the heading itself turns that way, `turn` radians a second, faster the further past. With
 * `glass` (the aim glass, which has no beyond) the turning starts at `turn.glass` of its width
 * from the middle.
 */
export function lookFrom([u, v], glass = false) {
  const T = R.turn, x = (clamp(u, 0, 1) - .5) * 2 * TAN_WIDE, off = Math.abs(u - .5);
  const k = glass ? clamp((off - T.glass) / (.485 - T.glass), 0, 1) : clamp((off - .5) / T.past, 0, 1);
  return {yaw: glass ? 0 : Math.atan(x), pitch: glass ? 0 : clamp(Math.atan2((.5 - v) * 2 * TAN_TALL, Math.hypot(1, x)), PITCH.down, PITCH.up), turn: Math.sign(u - .5) * k * k * (3 - 2 * k) * T.most};
}
/** The keyboard has no hand to aim with: the view comes round by itself to what is in sight that
 *  is most pressing (a board, then a tumbleweed, then a can), so that it is under the crosshair.
 *  Returns [yaw, pitch] radians a second, within the keys' own turning speeds. */
export function track(g) {
  const s = g.public, T = R.turn, best = pressing(s, look(s));
  if (!best) return [0, 0];
  const x = (best.u - .5) * 2 * TAN_WIDE, yaw = Math.atan(x), pitch = Math.atan2((.5 - best.v) * 2 * TAN_TALL, Math.hypot(1, x));
  return [clamp(yaw * T.track, -T.keys, T.keys), clamp(pitch * T.track, -T.tilt, T.tilt)];
}
/** Walking and looking about, during a count and a round. `move` is the stick: x to the right,
 *  y down (back). On a Remote with motion the phone points the view (`look`, where it points on
 *  the screen; lookFrom); on its aim glass a finger drags the view (`drag`, radians) and turns it
 *  held at a side (`glassTurn`); `turn` is a gamepad's or the keys' turning, radians a second. */
export function move(g, h) {
  const s = g.public, p = g.secret, hero = s.hero;
  if (!['countdown', 'play'].includes(s.stage) || s.connected === false) {hero.vx = hero.vz = hero.wy = hero.wp = 0; p.drag = null; return;}
  if (s.mode === 'remote') {
    // The crosshair stays in the middle; the view follows the phone, or the finger on the glass.
    const pointing = s.pointing && s.calibrated, at = pointing ? lookFrom(p.look || [.5, .5]) : {yaw: 0, pitch: 0, turn: p.glassTurn || 0};
    const [dragYaw, dragPitch] = pointing ? [0, 0] : p.drag || [0, 0];
    p.drag = null;
    if (pointing) hero.tilt = 0;
    hero.base = wrapAngle(hero.base + at.turn * h + dragYaw); hero.tilt = clamp(hero.tilt + dragPitch, PITCH.down, PITCH.up);
    hero.yaw = wrapAngle(hero.base + at.yaw); hero.pitch = clamp(hero.tilt + at.pitch, PITCH.down, PITCH.up);
    hero.wy = at.turn; hero.wp = 0;
  } else {
    let [wy, wp] = p.turn || [0, 0];
    // A gamepad's turning slows over a target, so that the stick can stop on it.
    if (s.mode === 'gamepad' && s.lock) {wy *= R.turn.sticky; wp *= R.turn.sticky;}
    hero.wy = wy; hero.wp = wp;
    hero.yaw = wrapAngle(hero.yaw + wy * h); hero.pitch = clamp(hero.pitch + wp * h, PITCH.down, PITCH.up);
    // Picked up on a Remote again, the view starts from here.
    hero.base = hero.yaw; hero.tilt = hero.pitch;
  }
  const dazed = s.time - hero.hurtAt < W.daze, [mx, my] = dazed ? [0, 0] : p.move || [0, 0];
  const sin = Math.sin(hero.yaw), cos = Math.cos(hero.yaw), want = [(cos * mx - sin * my) * R.speed, (sin * mx + cos * my) * R.speed];
  const k = 1 - Math.exp(-h * (dazed ? 4 : 14));
  hero.vx += (want[0] - hero.vx) * k; hero.vz += (want[1] - hero.vz) * k;
  const [x, z] = keepOut(hero.x + hero.vx * h, hero.z + hero.vz * h, BODY, s.crate ? [{box: [TOWN_CRATE.x - .34, TOWN_CRATE.x + .34, TOWN_CRATE.z - .24, TOWN_CRATE.z + .24]}] : []);
  // What it walked into takes the speed off that way: it slides along walls.
  hero.vx = (x - hero.x) / h; hero.vz = (z - hero.z) / h; hero.x = x; hero.z = z;
}
/** A finger moved on the aim glass from `from` to `to` (its -1 to 1 across and down): the view
 *  turns as far as the finger went across the picture, [yaw, pitch] radians. */
export function glassDrag(from, to) {
  return [(to[0] - from[0]) * Math.atan(TAN_WIDE), -(to[1] - from[1]) * Math.atan(TAN_TALL)];
}
/** Where a shot judged at an earlier pose lands on the screen as it is now: the phone pointed at
 *  (u, v) then, so the view looked there; the point of today's view in that direction. */
export function seenNow(s, [u, v]) {
  const hero = s.hero, at = lookFrom([u, v]), then = eyes({...hero, yaw: wrapAngle(hero.base + at.yaw), pitch: clamp(hero.tilt + at.pitch, PITCH.down, PITCH.up)});
  const far = [then.eye[0] + then.forward[0] * 20, then.eye[1] + then.forward[1] * 20, then.eye[2] + then.forward[2] * 20], [su, sv, depth] = seeFrom(eyes(hero), far);
  return depth > 0 ? [su, sv] : [.5, .5];
}

/** The town in a round: the boards, the rails, the stars and the tumbleweeds. */
export function advance(g, h) {
  const s = g.public;
  fly(g, h);
  if (s.stage !== 'play') return;
  boards(g, h); rails(g); stars(g); weeds(g, h);
}
function fly(g, h) {
  const s = g.public;
  for (let i = s.targets.length - 1; i >= 0; i--) {
    const t = s.targets[i];
    if (t.phase === 'rise') {if (s.time - t.born >= .32) t.phase = 'rest';}
    else if (t.phase === 'air') {
      t.vy -= R.gravity * h; t.x += t.vx * h; t.y += t.vy * h; t.z += t.vz * h; t.turn += t.spin * h;
      // A wall stops it.
      const [x, z] = keepOut(t.x, t.z, .1);
      if (x !== t.x) t.vx *= -.3; if (z !== t.z) t.vz *= -.3; t.x = x; t.z = z;
      if (t.y <= CAN.radius && t.vy < 0) {
        t.y = CAN.radius;
        if (t.vy < -1.4) {fx(g, 'land', {x: t.x, z: t.z, hard: Math.min(1, -t.vy / 6)}); t.vy *= -.3; t.vx *= .55; t.vz *= .55; t.spin *= .45;}
        else {t.phase = 'down'; t.downAt = s.time; t.vx = t.vy = t.vz = t.spin = 0;}
      }
    } else if (t.phase === 'down' && s.time - t.downAt > 1.2) {s.targets.splice(i, 1); if (t.slot >= 0) s.refill[t.slot] = s.time + R.refill;}
  }
}
function rails(g) {
  const s = g.public;
  for (const [slot, at] of Object.entries(s.refill)) {
    if (s.time < at) continue;
    delete s.refill[slot];
    if (!s.targets.some(t => t.slot === Number(slot) && t.phase !== 'air')) {s.targets.push(standing(s, Number(slot), 0)); fx(g, 'refill', {slot: Number(slot)});}
  }
}

/** Where a new board can stand: in front of the player and not too close or steep, ahead of it
 *  for the first, then sometimes behind it or to a side, so that the player has to turn. */
function chooseSpot(g) {
  const s = g.public, hero = s.hero, used = new Set(s.boards.map(b => b.spot)), ahead = [], around = [];
  for (const spot of SPOTS) {
    if (used.has(spot.id) || s.time - (s.spotAt[spot.id] ?? -99) < 4) continue;
    const dx = spot.x - hero.x, dz = spot.z - hero.z, far = Math.hypot(dx, dz);
    if (far < B.near || Math.atan2(spot.y + BOARD.height / 2 - EYE, far) > B.steep) continue;
    // Its painted side towards the player.
    if (-dx * Math.sin(spot.face) + dz * Math.cos(spot.face) < .2 * far) continue;
    (Math.abs(turnTo(bearing(hero, spot.x, spot.z), hero.yaw)) < 1.05 ? ahead : around).push(spot);
  }
  const first = !s.outlaws && !s.bangs && !s.boards.length;
  const list = ahead.length && (first || !around.length || g.rng() < .55) ? ahead : around;
  return list.length ? list[Math.floor(g.rng() * list.length)] : null;
}
function boards(g) {
  const s = g.public, id = s.players[0].id, k = clamp(1 - s.clock / R.round, 0, 1);
  for (const b of s.boards) {
    if (b.phase !== 'up' || s.time < b.until) continue;
    // Too slow: it fires. Its flag says BANG, and it costs a little.
    const lost = Math.min(s.score, B.cost), spot = SPOTS[b.spot];
    b.phase = 'bang'; b.bangAt = s.time; s.bangs++; s.score -= lost;
    fx(g, 'bang', {x: spot.x, y: spot.y + BOARD.height * .6, z: spot.z, board: b.id, points: lost ? -lost : 0});
    phoneCue(g, id, 'game.warning', {low: .75, high: .35, durationMs: 170});
    say(g, lost ? `Bang! That outlaw was quicker: -${lost}.` : 'Bang! That outlaw was quicker.');
  }
  s.boards = s.boards.filter(b => b.phase === 'up' || s.time - (b.phase === 'bang' ? b.bangAt : b.hitAt) < (b.phase === 'bang' ? 1.3 : .7));
  const most = s.clock > R.round - 15 ? 1 : s.clock > R.round - 50 ? 2 : 3;
  if (s.boardAt === null || s.time < s.boardAt || s.boards.filter(b => b.phase === 'up').length >= most) return;
  const spot = chooseSpot(g);
  if (!spot) {s.boardAt = s.time + .4; return;}
  const stay = B.stayFirst + (B.stayLast - B.stayFirst) * k;
  s.boards.push({id: s.nextId++, spot: spot.id, phase: 'up', at: s.time, until: s.time + stay, hitAt: null, bangAt: null});
  s.spotAt[spot.id] = s.time; s.boardAt = s.time + B.gapFirst + (B.gapLast - B.gapFirst) * k;
  fx(g, 'board', {spot: spot.id});
  if (s.outlaws + s.bangs === 0 && s.boards.length === 1) say(g, 'An outlaw! Shoot it before it shoots.');
}

/** A star where something was hit: it falls on the ground on the player's side of it. */
function dropStar(g, from) {
  const s = g.public, hero = s.hero, dx = hero.x - from[0], dz = hero.z - from[2], far = Math.hypot(dx, dz) || 1, out = clamp(far - 1.6, 0, 2.6);
  const [x, z] = keepOut(from[0] + dx / far * out + (g.rng() - .5) * .8, from[2] + dz / far * out + (g.rng() - .5) * .8, .3);
  s.stars.push({id: s.nextId++, x, z, at: s.time, from: [...from]});
  if (s.stars.length > 8) s.stars.shift();
}
function stars(g) {
  const s = g.public, hero = s.hero, id = s.players[0].id;
  for (let i = s.stars.length - 1; i >= 0; i--) {
    const star = s.stars[i], age = s.time - star.at;
    if (age > R.starLife) {s.stars.splice(i, 1); continue;}
    if (age < R.starFall || Math.hypot(star.x - hero.x, star.z - hero.z) > R.reach) continue;
    s.stars.splice(i, 1); s.score += R.star; s.grabbed++;
    fx(g, 'grab', {x: star.x, z: star.z, points: R.star}); phoneCue(g, id, 'game.pickup', {low: .2, high: .6, durationMs: 50}); say(g, `Star +${R.star}`);
  }
}

/** Tumbleweeds come in at a corner or the open end, preferably one the player is looking at,
 *  hop over the edge of the square and roll straight at where the player stood. */
function weeds(g, h) {
  const s = g.public, hero = s.hero, id = s.players[0].id;
  if (s.weedAt !== null && s.time >= s.weedAt) {
    const scored = ENTRIES.map(([x, z]) => ({x, z, off: Math.abs(turnTo(bearing(hero, x, z), hero.yaw))})).sort((a, b) => a.off - b.off);
    const seen = scored.filter(e => e.off < .9), from = seen.length ? seen[Math.floor(g.rng() * seen.length)] : scored[0];
    const dx = hero.x - from.x, dz = hero.z - from.z, far = Math.hypot(dx, dz);
    s.weeds.push({id: s.nextId++, x: from.x, z: from.z, vx: dx / far * W.speed, vz: dz / far * W.speed, rolled: 0, length: far, roll: 0});
    s.weedAt = s.time + W.every; fx(g, 'weedin', {x: from.x, z: from.z});
    say(g, 'A tumbleweed! Shoot it or step aside.');
  }
  for (let i = s.weeds.length - 1; i >= 0; i--) {
    const w = s.weeds[i];
    w.x += w.vx * h; w.z += w.vz * h; w.rolled += W.speed * h; w.roll += W.speed * h / TUMBLE.radius;
    if (w.rolled > w.length + 12 || Math.abs(w.x) > 16 || w.z > 18 || w.z < -16) {s.weeds.splice(i, 1); continue;}
    if (s.time - hero.hurtAt < W.daze + W.safe || tumbleHeight(w.rolled) > 1.1 || Math.hypot(w.x - hero.x, w.z - hero.z) > TUMBLE.radius + BODY) continue;
    const lost = Math.min(s.score, W.cost);
    s.weeds.splice(i, 1); s.score -= lost; hero.hurtAt = s.time; hero.vx = w.vx * .6; hero.vz = w.vz * .6;
    fx(g, 'ouch', {x: hero.x, z: hero.z, points: lost ? -lost : 0, from: Math.atan2(w.vx, -w.vz)});
    phoneCue(g, id, 'game.warning', {low: .8, high: .4, durationMs: 220});
    say(g, lost ? `A tumbleweed got you: -${lost}. Shoot them or step aside.` : 'A tumbleweed got you. Shoot them or step aside.');
  }
}

/** How far outside an oval a point is, in playfield heights (0 inside), and how far across it. */
function reach(u, v, cu, cv, rx, ry) {
  const dx = (u - cu) * 16 / 9, dy = v - cv, n = Math.hypot(dx / rx, dy / ry), far = Math.hypot(dx, dy);
  return {gap: n <= 1 ? 0 : far * (1 - 1 / n), n, across: clamp(dx / rx, -1, 1)};
}
const placeAt = (t, ago) => t.phase !== 'air' || !ago ? [t.x, t.y, t.z] : [t.x - t.vx * ago, t.y - t.vy * ago - R.gravity * ago * ago / 2, t.z - t.vz * ago];
/** Whether a point is in sight from the eyes, nothing solid in between. */
function inSight(sight, point) {
  const d = [0, 1, 2].map(i => point[i] - sight.eye[i]), far = Math.hypot(...d);
  return solidAlong(sight.eye, d.map(n => n / far), far).far >= far - .12;
}
/** What a shot at a point of the playfield would hit: the nearest thing in sight under it, with
 *  the help of the assist. `ago`: the moment the shot is judged at, for cans in flight. */
function aimAt(s, u, v, ago = 0, sight = look(s)) {
  const help = s.assist ? R.assist + (s.mode === 'gamepad' ? R.pad : 0) : 0;
  let best = null;
  const offer = (kind, target, point, half, margin, check = point) => {
    const [cu, cv, depth] = seeFrom(sight, point);
    if (depth < .3) return;
    const r = reach(u, v, cu, cv, sizeFrom(sight, half[0], depth), sizeFrom(sight, half[1], depth));
    if (r.gap > margin || (best && r.n >= best.n) || !inSight(sight, check)) return;
    best = {...r, kind, target, depth};
  };
  if (s.crate) offer('crate', null, [TOWN_CRATE.x, TOWN_CRATE.y, TOWN_CRATE.z], TOWN_CRATE.half, help);
  for (const b of s.boards) {
    if (b.phase !== 'up' || s.time - b.at < B.rise * .7) continue;
    const spot = SPOTS[b.spot], dx = s.hero.x - spot.x, dz = s.hero.z - spot.z;
    // Seen at an angle, a board is narrower.
    const facing = Math.max(.3, Math.abs(dx * Math.sin(spot.face) - dz * Math.cos(spot.face)) / (Math.hypot(dx, dz) || 1));
    offer('outlaw', b, boardMiddle(spot), [BOARD.width / 2 * facing, BOARD.height / 2], help, boardHead(spot));
  }
  for (const t of s.targets) {
    if (!['rest', 'air'].includes(t.phase) && !(t.phase === 'rise' && s.time - t.born > .22)) continue;
    const air = t.phase === 'air', times = air && s.assist ? [ago, ago + .05, Math.max(0, ago - .05)] : [ago];
    for (const when of times) {
      const half = air ? [t.type === 'can' ? .15 : .19, t.type === 'can' ? .15 : .19] : t.type === 'can' ? [CAN.radius * 1.15, CAN.height / 2] : [BOTTLE.radius * 1.2, BOTTLE.height / 2];
      offer(t.type, t, placeAt(t, when), half, !s.assist ? 0 : air ? R.assistAir : help);
    }
  }
  for (const w of s.weeds) offer('weed', w, [w.x, tumbleHeight(w.rolled), w.z], [TUMBLE.radius, TUMBLE.radius], help);
  return best;
}
/** What a shot from where the crosshair is now would hit, for a crosshair that shows it. */
export function lockAt(s) {
  if (s.stage !== 'play' || s.reload > 0 || s.ammo <= 0) return null;
  return aimAt(s, s.aim[0], s.aim[1])?.kind || null;
}

/**
 * A shot at a point of the playfield. Boards, cans, bottles and tumbleweeds are dealt with here;
 * the crate is the gun's (the caller gives the gatling gun). Returns what was hit, if anything,
 * and where the shot landed: {kind, surface, point}. `gat`: a round of the gatling gun, which hits
 * one target at most every `cool` seconds.
 */
export function shoot(g, u, v, ago = 0, gat = null) {
  const s = g.public, sight = look(s), found = aimAt(s, u, v, ago, sight), id = s.players[0].id;
  const hit = found && (!gat || found.kind === 'crate' || s.time - (found.target?.hitAt ?? -1) >= gat.cool) ? found : null;
  if (hit?.target) hit.target.hitAt = s.time;
  if (!hit) {const at = solidAlong(sight.eye, ray(sight, u, v)); return {kind: null, surface: at.surface, point: at.point};}
  if (hit.kind === 'crate') return {kind: 'crate', surface: 'crate', point: [TOWN_CRATE.x, TOWN_CRATE.y, TOWN_CRATE.z]};
  s.hits++;
  if (hit.kind === 'outlaw') {
    const b = hit.target, spot = SPOTS[b.spot], quick = s.time - b.at <= B.rise + B.quickTime, points = gat ? 10 : quick ? B.quick : B.points, at = boardMiddle(spot);
    b.phase = 'shot'; s.outlaws++; s.score += points; dropStar(g, at);
    fx(g, 'outlaw', {x: at[0], y: at[1], z: at[2], board: b.id, points, quick: quick && !gat});
    phoneCue(g, id, 'game.pickup', {low: .35, high: .8, durationMs: 80});
    say(g, quick && !gat ? `Quick draw! +${points}` : `Outlaw +${points}`);
    return {kind: 'outlaw', surface: 'board', point: at};
  }
  if (hit.kind === 'weed') {
    const w = hit.target, at = [w.x, tumbleHeight(w.rolled), w.z];
    s.weeds.splice(s.weeds.indexOf(w), 1); s.score += W.points;
    fx(g, 'weed', {x: at[0], y: at[1], z: at[2], points: W.points}); phoneCue(g, id, 'game.pickup', {low: .3, high: .5, durationMs: 60});
    say(g, `Tumbleweed +${W.points}`);
    return {kind: 'weed', surface: 'weed', point: at};
  }
  const t = hit.target, at = placeAt(t, 0);
  if (t.type === 'bottle') {
    s.targets.splice(s.targets.indexOf(t), 1); s.score += 15; dropStar(g, at); if (t.slot >= 0) s.refill[t.slot] = s.time + R.refill;
    fx(g, 'bottle', {x: t.x, y: t.y, z: t.z, look: t.look, points: 15}); phoneCue(g, id, 'game.pickup', {low: .25, high: .7, durationMs: 70});
    say(g, 'Bottle +15');
    return {kind: 'bottle', surface: 'bottle', point: at};
  }
  t.hits++; s.streak = Math.max(s.streak, t.hits);
  if (t.hits === 1) dropStar(g, at);
  const flying = t.phase === 'air', points = gat ? 5 * Math.min(t.hits, 6) : 10 * t.hits;
  s.score += points;
  // Knocked away from the player, to the side the shot was off, and up.
  const dx = t.x - sight.eye[0], dz = t.z - sight.eye[2], far = Math.hypot(dx, dz) || 1, away = [dx / far, dz / far], side = [-away[1], away[0]];
  const push = (flying ? .5 : .9) + g.rng() * .4, sway = -hit.across * 1.2 + (g.rng() - .5) * .6;
  Object.assign(t, {phase: 'air', vx: (flying ? t.vx * .35 : 0) + away[0] * push + side[0] * sway, vz: (flying ? t.vz * .35 : 0) + away[1] * push + side[1] * sway, vy: 3.5 + g.rng() * .6,
    spin: (hit.across >= 0 ? -1 : 1) * (6 + g.rng() * 7), axis: flying ? t.axis : [g.rng() * .5, 0, 1]});
  fx(g, 'can', {x: t.x, y: t.y, z: t.z, n: t.hits, points, target: t.id});
  phoneCue(g, id, 'game.pickup', {low: .3, high: Math.min(.95, .45 + t.hits * .1), durationMs: 60});
  say(g, t.hits > 1 ? `In the air ×${t.hits}  +${points}` : `Can +${points}`);
  return {kind: 'can', surface: 'can', point: at};
}
/** Where a shot at a point of the playfield lands, hitting nothing (the results screen). */
export function landAt(s, u, v) {
  const sight = look(s), at = solidAlong(sight.eye, ray(sight, u, v));
  return {surface: at.surface, point: at.point};
}
/** What is in sight that is most pressing, as a point of the screen: a board first, then a
 *  tumbleweed, then a can; the one nearest the middle of the screen among equals. */
function pressing(s, sight) {
  let best = null;
  const offer = (point, rank) => {
    const [u, v, depth] = seeFrom(sight, point);
    if (depth < .5 || u < .06 || u > .94 || v < .06 || v > .94 || !inSight(sight, point)) return;
    const score = rank + Math.hypot(u - .5, v - .5);
    if (!best || score < best.score) best = {u, v, score};
  };
  if (s.stage === 'play') {
    for (const b of s.boards) if (b.phase === 'up') offer(boardMiddle(SPOTS[b.spot]), 0);
    for (const w of s.weeds) if (tumbleHeight(w.rolled) < 1.1) offer([w.x, tumbleHeight(w.rolled), w.z], 1);
    for (const t of s.targets) if (t.phase === 'rest' || t.phase === 'air') offer([t.x, t.y, t.z], 2);
  }
  return best;
}
/** On the results screen the keyboard's crosshair glides to the star that starts a round. */
export function seek(g, from, dt) {
  const s = g.public, [u, v] = s.stage === 'over' ? [MENU.star.u, MENU.star.v] : [.5, .5], k = 1 - Math.exp(-dt * 10);
  return [from[0] + (u - from[0]) * k, from[1] + (v - from[1]) * k];
}
/** Where things are, for the picture: the boards' spots and the player's view. */
export {SPOTS, BOARD, BOUNDS};
