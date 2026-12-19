// Second pass on the seven older party games: each one gained a mechanic a player chooses to use.
// These scripted players go for that action (and sometimes skip or botch it) through the normal
// input path: pad input on the shared step, or the phone events the private views send. Each
// script reads only what that player could see: the TV's public state and their own phone view.
import {playthrough} from './legacy-tour-fixture.mjs';
import {racerTrack, racerApexes} from '../examples/games/render.mjs';

const wrap = a => Math.atan2(Math.sin(a), Math.cos(a));
const clamp1 = v => Math.max(-1, Math.min(1, v));

/** Bumper Circuit: drives toward the inside of each bend near its yellow apex (`inside` is the share
 *  of the half width), at full gas except where the bend is too tight. inside 0 is the centre line. */
export function apexDriver(inside = .85) {
  const T = racerTrack(), A = racerApexes(T);
  return (s, id) => {
    const c = s.cars.find(c => c.id === id);
    if (!c || s.phase !== 'play') return {gas: s.phase === 'countdown' && s.countdown < .4 ? 1 : 0};
    const k = c.s | 0, ahead = (k + 14 + Math.round(c.speed * .05)) % T.n;
    let off = 0;
    for (const a of A) {const d = ((a.k - ahead) % T.n + T.n) % T.n, near = Math.min(d, T.n - d); if (near < 40) off = a.side * T.half * inside * (1 - near / 40);}
    const err = wrap(Math.atan2(T.y[ahead] + T.ny[ahead] * off - c.y, T.x[ahead] + T.nx[ahead] * off - c.x) - c.angle);
    let bend = 0; for (let i = 4; i < 60; i += 4) bend = Math.max(bend, Math.abs(T.curve[(k + i) % T.n]));
    return {x: clamp1(err * 2.2), gas: c.speed < Math.sqrt(700 / Math.max(bend, 1e-4)) ? 1 : 0, press: c.charge > .6 && bend < .002 ? [0] : []};
  };
}

/** The phone LCD lines of one player, as their controller shows them. */
export const lcdOf = (r, id, options) => r.view(id, options)?.instruments?.lcd || [];

export const TOURS = {
  async 'midnight-table'(shot) {
    const r = playthrough('midnight-table', {seed: 4}), id = 'h1', s = r.public;
    // Day 1: Ada questions the guest across the table, then reads the answer under her role.
    r.run(3);
    const target = s.alive.filter(x => x !== id)[1];
    r.event(id, 'select', {}); r.event(id, 'ask', {target, round: 1, phase: 'day'}); r.run(1.2);
    await shot(r, 'question', {phone: r.view(id, {mode: 'surface'})});
    const refused = !r.event(id, 'ask', {target: s.alive.filter(x => x !== id)[0], round: 1, phase: 'day'});
    r.run(.1, () => ({press: [1]}));
    await shot(r, 'answer', {lcd: lcdOf(r, id, {mode: 'gamepad'}), refused});
    // She points at whoever avoided her eyes, else the guest she questioned.
    const told = (r.state.secret.asked[id] || []).filter(a => a.tell).at(-1)?.target || target;
    r.event(id, 'accuse', {target: told, round: 1, phase: 'day'});
    for (let i = 0; i < 80 && s.phase !== 'end'; i++) {
      const others = s.alive.filter(x => x !== id);
      if (s.alive.includes(id) && s.phase === 'day' && !r.state.secret.askedToday?.[id]) r.event(id, 'ask', {target: others[0], round: s.round, phase: 'day'});
      if (s.alive.includes(id) && s.phase === 'day' && !s.points[id]) r.event(id, 'accuse', {target: (r.state.secret.asked[id] || []).filter(a => a.tell && s.alive.includes(a.target)).at(-1)?.target || others[0], round: s.round, phase: 'day'});
      if (s.alive.includes(id) && s.phase === 'night') r.event(id, 'choose', {target: others[0], round: s.round, phase: 'night'});
      r.run(2);
    }
    r.run(3); await shot(r, 'result');
  },
  async 'ink-heist'(shot) {
    const r = playthrough('ink-heist'), id = 'h1';
    r.run(9);
    // Inky's drawing is hard to read: Ada spends the lens, then guesses with its letter.
    const used = r.event(id, 'lens', {round: 1}); r.run(.6);
    await shot(r, 'lens', {phone: r.view(id, {mode: 'surface'}), lcd: lcdOf(r, id, {mode: 'gamepad'}), used});
    r.run(3); r.event(id, 'guess', {text: r.state.secret.prompt}); r.run(1);
    await shot(r, 'lens-guess', {phone: r.view(id, {mode: 'surface'})});
    r.until(s => s.phase === 'end', () => ({}), 600); r.run(2);
    await shot(r, 'result');
  },
  async 'signal-vault'(shot) {
    const r = playthrough('signal-vault'), id = 'h1';
    let seen = null;
    const watch = s => {if (s.signal?.glyphs) seen = s.signal.glyphs; return {};};
    // What the phone's own screen says (the surface view's LCD text): "MOON 3  STAR 1 ...".
    const numbers = () => Object.fromEntries(JSON.stringify(r.view(id, {mode: 'surface'})).match(/"text":"([A-Z]+ \d(?: {2}[A-Z]+ \d)*)"/)[1].split(/\s{2}/).map(x => x.split(' ')).map(([glyph, digit]) => [glyph, +digit]));
    const type = (skip = -1) => {
      const book = numbers(), order = r.public.twist === 'reverse' ? [...seen].reverse() : seen;
      order.forEach((glyph, i) => {if (i !== skip) r.event(id, 'dial', {lock: r.public.locks, index: i, value: book[glyph]});});
    };
    r.until(s => {watch(s); return !!seen;}, watch, 20); r.run(2, watch);
    await shot(r, 'scan-ready', {phone: r.view(id, {mode: 'surface'})});
    // Unsure of the last symbol: type the first three, tap dial 4, then SCAN it.
    type(3);
    r.event(id, 'select', {lock: 0, index: 3});
    r.event(id, 'scan', {lock: 0, index: 3}); r.run(.4, watch);
    await shot(r, 'scanned', {phone: r.view(id, {mode: 'surface'}), lcd: lcdOf(r, id, {mode: 'gamepad'})});
    const again = r.event(id, 'scan', {lock: 0, index: 0}); r.run(.3, watch);
    await shot(r, 'scan-refused', {refused: !again});
    r.event(id, 'submit', {lock: 0});
    for (let lock = 1; lock < 3 && r.public.phase !== 'end'; lock++) {
      r.until(s => s.phase !== 'sync', () => ({press: [0]}), 20);
      seen = null; r.until(s => {watch(s); return !!seen;}, watch, 20);
      type(); r.event(id, 'submit', {lock});
    }
    r.run(2.5, watch);
    await shot(r, 'result');
  },
  async 'rally-court'(shot) {
    const r = playthrough('rally-court'), hit = starHitter(1);
    // A rally under way, the bot's shot coming, Ada's gold ring lit on the far court.
    r.until(s => s.rallyPhase === 'rally' && s.lastShot?.playerId === 'rally-bot-1' && s.rally >= 2 && !s.stars[0] && s.time - s.lastShot.at > .3, hit);
    await shot(r, 'star-ring', {lcd: lcdOf(r, 'h1')});
    r.until(s => s.effects.some(e => e.type === 'star' && e.playerId === 'h1' && s.time - e.at < .05), hit);
    const starLcd = lcdOf(r, 'h1'); r.run(.35, hit);
    await shot(r, 'star', {lcd: starLcd});
    r.until(s => s.lastShot?.fireball && s.lastShot.playerId === 'h1' && s.time - s.lastShot.at > .2, hit);
    await shot(r, 'fireball', {lcd: lcdOf(r, 'h1')});
    r.until(s => s.phase === 'end', hit, 400); r.run(1.5, hit);
    await shot(r, 'result');
  },
  async 'orbit-crew'(shot) {
    const r = playthrough('orbit-crew'), crew = orbitCrew('link');
    r.until(s => (s.callouts || []).some(c => c.kind !== 'blast' && c.id === 'h1' && c.life > 1), crew);
    const parryLcd = lcdOf(r, 'h1'); r.run(.2, crew);
    await shot(r, 'parry', {lcd: parryLcd});
    r.until(s => (s.links || []).some(l => l.charge > .5 && !l.resting), crew);
    await shot(r, 'link-charging', {lcd: lcdOf(r, 'h1')});
    r.until(s => (s.callouts || []).some(c => c.kind === 'blast' && c.count >= 2 && c.life > 1), crew);
    const blastLcd = lcdOf(r, 'h1'); r.run(.25, crew);
    await shot(r, 'blast', {lcd: blastLcd});
    r.until(s => s.phase === 'end', crew, 400); r.run(1.5, crew);
    await shot(r, 'result');
  },
  async 'sky-slalom'(shot) {
    // Steers for the gap side of each fork: the dare assist takes it into some red rings and
    // the overshoots miss both rings at others.
    const r = playthrough('sky-slalom'), fly = darePilot(.7), me = () => r.public.pilots.find(p => p.id === 'h1');
    r.run(1.2, fly); await shot(r, 'countdown');
    r.until(() => me().lastGate?.result === 'miss' && me().lastGate.i % 4 === 2, fly); r.run(.25, fly);
    await shot(r, 'dare-missed', {lcd: lcdOf(r, 'h1')});
    // Ring 7 has a red ring beside it.
    r.until(() => me().next === 6 && Math.hypot(r.public.gates[6].x - me().x, r.public.gates[6].z - me().z) < 260, fly);
    await shot(r, 'dare-ahead', {lcd: lcdOf(r, 'h1')});
    r.until(() => me().lastGate?.result === 'dare', fly);
    const dareLcd = lcdOf(r, 'h1'); r.run(.3, fly);
    await shot(r, 'dare-through', {lcd: dareLcd});
    r.until(s => s.phase === 'end', fly); r.run(1.5, fly);
    await shot(r, 'result');
  },
  async 'bumper-circuit'(shot) {
    const r = playthrough('bumper-circuit'), drive = apexDriver(.85), me = () => r.public.cars.find(c => c.id === 'h1');
    r.until(s => s.phase === 'play' && s.time > 8, drive);
    await shot(r, 'apex-hint');
    // The moment a streak of three or more grows (the TV still shows its burst).
    r.until(() => me().apex >= 3 && r.public.effects.some(e => e.kind === 'apex' && e.id === 'h1' && e.life > .85), drive);
    const streakLcd = lcdOf(r, 'h1'); r.run(.25, drive);
    await shot(r, 'apex-streak', {lcd: streakLcd});
    // Lap 2: the script drifts wide through one bend and loses its streak.
    const wide = apexDriver(0);
    r.until(() => me().lap >= 1 && me().apexMiss, (s, id) => (me().lap >= 1 ? wide : drive)(s, id));
    await shot(r, 'apex-lost', {lcd: lcdOf(r, 'h1')});
    r.until(s => s.phase === 'end', drive); r.run(1.5, drive);
    await shot(r, 'result');
  },
};

/** Sky Slalom: lines up on the next ring's approach (a point before the ring that slides onto it
 *  as the plane closes in), as a person flying by eye does. Where a gate has a red dare ring it
 *  steers for a point `toward` of the way from the gold ring's centre to the red one's
 *  (1: the red ring, 0: the gold ring, about .7: the gap between them). */
export function darePilot(toward = 1) {
  return (s, id) => {
    const p = s.pilots.find(p => p.id === id), gate = s.gates[Math.min(p?.next ?? 0, s.gates.length - 1)];
    if (!p || !gate) return {};
    const d = gate.dare, ring = d ? {x: gate.x + (d.x - gate.x) * toward, y: gate.y + (d.y - gate.y) * toward, z: gate.z + (d.z - gate.z) * toward} : gate;
    const nx = Math.sin(gate.h), nz = Math.cos(gate.h), along = (p.x - ring.x) * nx + (p.z - ring.z) * nz, back = Math.max(0, Math.min(110, -along * .45));
    const ax = ring.x - nx * back, az = ring.z - nz * back;
    const err = wrap(Math.atan2(ax - p.x, az - p.z) - p.yaw), flat = Math.hypot(ax - p.x, az - p.z);
    const pitch = Math.atan2(ring.y - p.y, Math.max(30, flat));
    return {x: clamp1(err * 2.6), y: clamp1(pitch / .74 * 1.8), gas: .8};
  };
}

/** Orbit Crew: the legacy gunner, plus a shield habit. 'parry' taps SHIELD when an enemy shot is
 *  a fifth of a second from the ship; 'early' raises it as soon as a shot is within 200 px (it
 *  blocks, but never in the parry window); 'link' also holds SHIELD while a swarm of drones closes
 *  in, which calls the CPU crewmate to link shields. */
export function orbitCrew(habit = 'parry') {
  return (s, id) => {
    const p = s.ships.find(p => p.id === id); if (!p) return {};
    const base = orbitGunnerInput(s, p);
    const incoming = (s.bolts || []).filter(b => !b.reflected).map(b => {
      const dx = p.x - b.x, dy = p.y - b.y, d = Math.hypot(dx, dy), closing = (b.vx * dx + b.vy * dy) / (d || 1);
      return {d, eta: closing > 0 ? (d - 50) / closing : Infinity};
    });
    let shield = false;
    if (habit === 'early') shield = incoming.some(b => b.d < 200);
    else shield = incoming.some(b => b.eta < .2 && b.eta > -.05);
    if (habit === 'link') {
      const swarm = s.enemies.filter(e => e.kind !== 'mother' && Math.hypot(e.x - p.x, e.y - p.y) < 260).length;
      if (swarm >= 3 && p.charge > 30) shield = true;
    }
    return shield ? {...base, press: [1]} : base;
  };
}
function orbitGunnerInput(s, p) {
  let best = null, bd = Infinity;
  for (const e of s.enemies) {const d = Math.hypot(e.x - p.x, e.y - p.y); if (d < bd) {bd = d; best = e;}}
  if (!best) return {x: (s.core.x - p.x) / 300, y: (s.core.y - p.y) / 300};
  const gx = (s.core.x * .55 + best.x * .45) - p.x, gy = (s.core.y * .55 + best.y * .45) - p.y, a = Math.atan2(best.y - p.y, best.x - p.x);
  return {x: clamp1(gx / 120), y: clamp1(gy / 120), rx: Math.cos(a), ry: Math.sin(a), press: [7]};
}

/** Rally Court on a gamepad: rallyHitter's timing, plus the stick turned toward this side's gold
 *  star ring (`aim` 1), away from it (-1) or straight (0). */
export function starHitter(aim = 1) {
  return (s, id) => {
    const p = s.players.find(p => p.id === id), base = rallyHitterInput(s, id);
    return p && s.starSide ? {...base, x: aim * s.starSide[p.team]} : base;
  };
}
function rallyHitterInput(s, id) {
  if (s.phase !== 'play') return {};
  if (s.rallyPhase === 'serve' && s.server === id) return {press: s.serveAge > .8 && s.serveAge < .9 ? [0] : []};
  const m = s.meet;
  return {press: m && m.playerId === id && Math.abs(m.at - s.time) < .04 ? [0] : []};
}
