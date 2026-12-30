// Second pass on the seven older party games: the action each one gained, earned and missed,
// through the same step/event calls a host makes for real input. Deterministic: seeded games and
// scripted players, no clocks.
import test from 'node:test';
import assert from 'node:assert/strict';
import {GAMES, restoreGame} from '../examples/games/index.mjs';
import {racerTrack, racerApexes, APEX_INSIDE} from '../examples/games/render.mjs';
import {playthrough, pad} from './legacy-tour-fixture.mjs';
import {apexDriver, lcdOf} from './second-pass-fixture.mjs';

const json = v => JSON.parse(JSON.stringify(v));

// ---------------------------------------------------------------- Bumper Circuit: apex streak
/** A kart placed a few samples before an apex, `inside` (share of the half width) toward its inside. */
function atApex(index, {inside = .8, speed = 260} = {}) {
  const r = playthrough('bumper-circuit'), T = racerTrack(), a = racerApexes(T)[index], k = (a.k - 3 + T.n) % T.n;
  r.until(s => s.phase === 'play', () => ({}));
  const c = r.public.cars.find(c => c.id === 'h1');
  Object.assign(c, {x: T.x[k] + T.nx[k] * a.side * T.half * inside, y: T.y[k] + T.ny[k] * a.side * T.half * inside, angle: Math.atan2(T.ty[k], T.tx[k]), s: k, speed, nextGate: Math.floor(k / T.n * 4) + 1});
  for (const o of r.public.cars) if (o !== c) Object.assign(o, {x: 40, y: 40 + r.public.cars.indexOf(o) * 40, speed: 0});
  return {r, c, a, T};
}

test('Bumper Circuit: an apex taken on the inside at speed starts a streak and stores boost', () => {
  const {r, c} = atApex(1, {speed: 240});
  const before = c.charge;
  r.run(.2, () => ({gas: 1}));
  assert.equal(c.apex, 1); assert.equal(c.apexHits, 1);
  assert.ok(c.charge > before + .09, 'the first apex stores a tenth of a boost');
  assert.equal(lcdOf(r, 'h1').at(-1), 'APEX! +BOOST');
  assert.ok(r.public.effects.some(e => e.kind === 'apex' && e.id === 'h1' && e.streak === 1), 'the TV gets an apex burst');
});

test('Bumper Circuit: running wide or lifting through the apex misses it and breaks the streak', () => {
  const wide = atApex(1, {inside: -.2, speed: 240});
  wide.c.apex = 2;
  wide.r.run(.2, () => ({gas: 1}));
  assert.equal(wide.c.apex, 0); assert.equal(wide.c.apexMiss.why, 'wide'); assert.equal(wide.c.apexMiss.lost, 2);
  assert.equal(lcdOf(wide.r, 'h1').at(-1), 'STREAK x2 LOST');
  const slow = atApex(1, {inside: .8, speed: 90});
  slow.r.run(.2, () => ({gas: 0}));
  assert.equal(slow.c.apexHits, 0); assert.equal(slow.c.apexMiss.why, 'slow');
  assert.equal(lcdOf(slow.r, 'h1').at(-1), 'APEX: KEEP SPEED', 'the first lap says why');
  // Cutting past the apex onto the grass is not an apex either.
  const grass = atApex(1, {inside: 1.25, speed: 240});
  grass.r.run(.2, () => ({gas: 1}));
  assert.equal(grass.c.apexHits, 0); assert.equal(grass.c.apexMiss.why, 'wide');
});

test('Bumper Circuit: three apexes in a row fire the boost; a race on the apex line beats the centre line', () => {
  const run = inside => {
    const r = playthrough('bumper-circuit'), drive = inside ? apexDriver(inside) : apexDriver(0);
    let fired = false;
    r.until(s => {const c = s.cars.find(c => c.id === 'h1'); if (c.apex === 3 && c.boost > .4) fired = true; return s.phase === 'end';}, drive);
    return {me: r.public.result.scores.find(x => x.id === 'h1'), fired};
  };
  const apex = run(.85), centre = run(0);
  assert.ok(apex.fired, 'the third apex in a row fires a boost');
  assert.ok(apex.me.apexHits >= 16 && apex.me.apexBest >= 5, JSON.stringify(apex.me));
  // The funfair circuit's bends are tight, so a line aimed at the centre still clips some apexes
  // as it cuts across; it never strings three together, and the apex line is faster.
  assert.ok(centre.me.apexBest < 3 && centre.me.apexHits <= apex.me.apexHits - 4, JSON.stringify(centre.me));
  assert.ok(apex.me.time < centre.me.time - .5, `apex line ${apex.me.time} vs centre ${centre.me.time}`);
  assert.equal(racerApexes(racerTrack()).length, 8, 'eight bends, eight apexes a lap');
  assert.ok(APEX_INSIDE > 0 && APEX_INSIDE < 1);
});

test('Bumper Circuit: a race saved before apexes existed resumes and counts them', () => {
  const {r, c} = atApex(0, {speed: 260});
  for (const key of ['apex', 'apexBest', 'apexHits', 'apexMiss']) delete c[key];
  const saved = json(r.state), mod = GAMES['bumper-circuit'];
  const restored = restoreGame('bumper-circuit', saved).state;
  for (let i = 0; i < 12; i++) mod.step(restored, {h1: pad({gas: 1})}, 1 / 60);
  const car = restored.public.cars.find(x => x.id === 'h1');
  assert.equal(car.apexHits, 1); assert.equal(car.apex, 1);
});

// ---------------------------------------------------------------- Sky Slalom: red dare rings
/** The pilot a little before ring `i`, `lateral` units to the side of the gold ring's centre
 *  (toward the red ring when positive in its direction), level and heading straight through. */
function beforeRing(i, lateral, back = 70) {
  const r = playthrough('sky-slalom');
  r.until(s => s.phase === 'play' && s.time > 6, () => ({}));
  const s = r.public, g = s.gates[i], p = s.pilots.find(p => p.id === 'h1'), side = g.dare?.side || 1;
  const lx = Math.cos(g.h), lz = -Math.sin(g.h), nx = Math.sin(g.h), nz = Math.cos(g.h);
  Object.assign(p, {x: g.x + lx * lateral * side - nx * back, z: g.z + lz * lateral * side - nz * back, y: g.y, yaw: g.h, pitch: 0, roll: 0, speed: 150, next: i, prevD: null, penalty: 0, missed: 0, passed: 0, popped: 0, notice: null, lastGate: null});
  return {r, p, g};
}
const level = () => ({gas: .6});

test('Sky Slalom: every fourth ring has a red dare ring beside it, the course otherwise unchanged', () => {
  const s = playthrough('sky-slalom').public, dares = s.gates.filter(g => g.dare);
  assert.deepEqual(dares.map(g => g.i), [2, 6, 10, 14, 18, 22]);
  for (const g of dares) {
    assert.equal(Math.round(Math.hypot(g.dare.x - g.x, g.dare.z - g.z)), 42);
    assert.equal(g.dare.r, 8); assert.equal(g.dare.y, g.y);
  }
  assert.equal(s.gates.length, 24); assert.equal(s.drones.length > 10, true);
});

test('Sky Slalom: threading the red ring counts the ring and takes 2 seconds off', () => {
  const {r, p} = beforeRing(2, 42);
  const seconds = () => {const [m, sec] = lcdOf(r, 'h1')[0].split(/\s+/).at(-1).split(':'); return +m * 60 + +sec;};
  assert.equal(lcdOf(r, 'h1')[2], 'RED RING = -2S', 'the phone says what the fork is worth');
  const before = seconds(), start = r.public.time;
  r.run(1, level);
  assert.equal(p.lastGate.result, 'dare'); assert.equal(p.dared, 1); assert.equal(p.passed, 1); assert.equal(p.missed, 0);
  assert.ok(Math.abs(seconds() - (before + (r.public.time - start) - 2)) < .11, `the phone clock drops 2 s: ${before} -> ${seconds()}`);
  assert.ok(r.public.effects.some(e => e.kind === 'dare') || p.notice.text === 'RED RING -2S!');
});

test('Sky Slalom: flying between the gold and the red ring misses both (+3 s); the gold ring still counts', () => {
  // Ring 14 is radius 21: between its edge (25 with the pass margin) and the red ring's (32.5).
  const between = beforeRing(14, 29, 6);
  between.r.run(.5, level);
  assert.equal(between.p.lastGate.result, 'miss'); assert.equal(between.p.penalty, 3); assert.equal(between.p.dared, 0);
  const gold = beforeRing(2, 0);
  gold.r.run(1, level);
  assert.equal(gold.p.lastGate.result, 'pass'); assert.equal(gold.p.dared, 0);
  // Drifting toward the red ring from the gold side: the assist follows the pilot's choice.
  const drift = beforeRing(2, 30);
  drift.r.run(1, level);
  assert.equal(drift.p.lastGate.result, 'dare');
});

test('Sky Slalom: a race saved before dare rings existed runs to its finish with plain rings', () => {
  const r = playthrough('sky-slalom');
  r.run(1);
  const saved = json(r.state);
  for (const g of saved.public.gates) delete g.dare;
  for (const p of saved.public.pilots) delete p.dared;
  const game = restoreGame('sky-slalom', saved).state, mod = GAMES['sky-slalom'];
  let t = 0;
  while (game.public.phase !== 'end' && t++ < 60 * 160) mod.step(game, {h1: pad({gas: .8})}, 1 / 60);
  assert.equal(game.public.phase, 'end');
  for (const row of game.public.result.scores) assert.ok(row.time === null || Number.isFinite(row.time), JSON.stringify(row));
});

// ---------------------------------------------------------------- Orbit Crew: parry and link blast
/** Wave 1 under way with no enemies of its own: the test places what it needs. */
function quietOrbit({mate: helping = false} = {}) {
  const r = playthrough('orbit-crew');
  r.until(s => s.phase === 'play' && s.time > .5, () => ({}));
  r.state.queue = []; r.public.enemies = []; r.public.bolts = [];
  const me = r.public.ships.find(p => p.id === 'h1'), mate = r.public.ships.find(p => p.bot);
  // Down and to the left, clear of the reactor, which would take a shot from above first.
  Object.assign(me, {x: 220, y: 500, vx: 0, vy: 0, charge: 100, shield: false, shieldAt: null});
  // The CPU crewmate starts across the reactor, or is down (and out of the way) for 99 s.
  Object.assign(mate, helping ? {x: 260, y: 230, vx: 0, vy: 0, charge: 100} : {hp: 0, respawn: 99});
  return {r, me, mate};
}
/** A gunship up the screen and its shot falling on the ship at (x, y). */
function shotAt(r, x, y, from = 300) {
  const s = r.public, e = {id: 900, kind: 'gunship', x, y: y - from, vx: 0, vy: 0, hp: 5, max: 5, state: 'orbit', timer: 99, orbit: 0, dir: 1, aim: Math.PI / 2, charging: 0, target: null, spawnAt: 0, seed: 0};
  s.enemies.push(e);
  s.bolts.push({id: 901, x, y: y - from + 30, vx: 0, vy: 165, owner: 900, reflected: false, by: null, life: 9});
  return e;
}
const eta = (s, me) => {const b = s.bolts.find(b => b.id === 901); return b && !b.reflected ? (me.y - b.y - 51) / 165 : -1;};

test('Orbit Crew: a shield raised just as a shot arrives is a perfect parry: a gold shot back for double damage', () => {
  const {r, me} = quietOrbit(), gunship = shotAt(r, me.x, me.y);
  me.charge = 70;
  r.until(s => eta(s, me) < .15, () => ({press: [7]}), 5);
  r.until(s => s.bolts.find(b => b.id === 901)?.reflected, () => ({press: [1]}), 2);
  const bolt = r.public.bolts.find(b => b.id === 901);
  assert.equal(bolt.power, true); assert.equal(me.parries, 1);
  assert.ok(me.charge > 70, 'a parry gives shield charge back');
  assert.equal(lcdOf(r, 'h1')[2], 'PERFECT PARRY!');
  r.until(() => gunship.hp <= 0 || !r.public.enemies.includes(gunship), () => ({press: [1]}), 3);
  assert.ok(gunship.hp <= 0, 'six damage breaks a five-point gunship in one shot');
});

test('Orbit Crew: a shield held up early still blocks, but no parry and it costs charge', () => {
  const {r, me} = quietOrbit(), gunship = shotAt(r, me.x, me.y);
  r.until(s => eta(s, me) < .9, () => ({}), 3);
  assert.equal(lcdOf(r, 'h1')[2], 'SHIELD AS IT HITS', 'the phone says when to raise it');
  r.until(s => s.bolts.find(b => b.id === 901)?.reflected, () => ({press: [1]}), 3);
  const bolt = r.public.bolts.find(b => b.id === 901);
  assert.equal(bolt.reflected, true); assert.equal(bolt.power, undefined); assert.equal(me.parries, 0);
  assert.equal(me.blocks, 1);
  r.until(() => gunship.hp < 5, () => ({press: [1]}), 3);
  assert.equal(gunship.hp, 2, 'a plain block hits for three');
});

test('Orbit Crew: a parry beside the reactor is a reactor save', () => {
  const {r, me} = quietOrbit();
  Object.assign(me, {x: 480, y: 250});
  shotAt(r, me.x, me.y, 260);
  r.until(s => eta(s, me) < .12, () => ({}), 5);
  r.until(s => s.bolts.find(b => b.id === 901)?.reflected, () => ({press: [1]}), 2);
  assert.ok(r.public.callouts.some(c => c.kind === 'save' && c.id === 'h1'));
  assert.equal(lcdOf(r, 'h1')[2], 'REACTOR SAVE!');
});

test('Orbit Crew: holding SHIELD calls the CPU crewmate; held together, the link blasts the swarm', () => {
  const {r, me, mate} = quietOrbit({mate: true});
  // Chargers winding up hold still: a swarm about to rush, inside the blast's reach.
  const swarm = [0, 1, 2].map(i => ({id: 950 + i, kind: 'charger', x: me.x - 110 + i * 110, y: me.y + 60, vx: 0, vy: 0, hp: 2, max: 2, state: 'windup', timer: 99, orbit: 0, dir: 1, aim: 0, charging: 0, target: null, spawnAt: 0, seed: 0}));
  r.public.enemies.push(...swarm);
  r.until(s => s.links.length, () => ({press: [1]}), 4);
  assert.ok(Math.hypot(mate.x - me.x, mate.y - me.y) <= 220, 'the crewmate came to link');
  assert.match(lcdOf(r, 'h1')[2], /^LINK \d+% HOLD ON$/);
  r.until(s => s.blasts, () => ({press: [1]}), 3);
  assert.equal(r.public.blasts, 1);
  assert.ok(r.public.linkKills >= 3, 'the blast breaks the chargers around the pair: ' + r.public.linkKills);
  assert.equal(me.linkKills, mate.linkKills);
  assert.match(lcdOf(r, 'h1')[2], /^LINK BLAST x\d$/);
});

test('Orbit Crew: letting go of a link early loses its charge, with no blast', () => {
  const {r, me} = quietOrbit({mate: true});
  r.until(s => s.links.length, () => ({press: [1]}), 4);
  r.run(.6, () => ({press: [1]}));
  const charged = r.public.links[0].charge;
  assert.ok(charged > .3 && charged < 1);
  r.run(1.5, () => ({}));
  assert.equal(r.public.blasts, 0); assert.equal(r.public.links.length, 0);
  assert.deepEqual(r.public.linkCharge, {}, 'the charge drains away');
  assert.equal(me.linkKills, 0);
});

test('Orbit Crew: a match saved before parries and links resumes', () => {
  const r = playthrough('orbit-crew');
  r.run(5);
  const saved = json(r.state);
  for (const key of ['links', 'callouts', 'linkKills', 'blasts', 'linkCharge', 'calloutId']) delete saved.public[key];
  for (const p of saved.public.ships) for (const key of ['shieldAt', 'parries', 'linkKills']) delete p[key];
  const game = restoreGame('orbit-crew', saved).state, mod = GAMES['orbit-crew'];
  for (let i = 0; i < 600; i++) mod.step(game, {h1: pad({press: [1, 7]})}, 1 / 60);
  assert.ok(Array.isArray(game.public.links) && Array.isArray(game.public.callouts));
  assert.equal(game.public.phase === 'play' || game.public.phase === 'end', true);
});

// ---------------------------------------------------------------- Rally Court: star ring and fireball
import {botErrorChance, STAR} from '../examples/games/tennis.mjs';
import {rallyHitter} from './legacy-tour-fixture.mjs';
import {starHitter} from './second-pass-fixture.mjs';

test('Rally Court: a shot that lands in the gold ring earns a star and a fireball; the tennis score is untouched', () => {
  const r = playthrough('rally-court'), hit = starHitter(1);
  r.until(s => s.stars?.[0] >= 1, hit, 120);
  const s = r.public, me = s.players.find(p => p.id === 'h1'), star = s.effects.findLast(e => e.type === 'star');
  assert.equal(s.stars[0], 1); assert.equal(me.stars, 1); assert.equal(me.fireball, true);
  assert.equal(star.playerId, 'h1');
  assert.equal(s.starRest[0], STAR.rest, 'the ring rests for two shots');
  assert.deepEqual(s.points, [0, 0], 'a star is not a point');
  assert.equal(lcdOf(r, 'h1')[2], 'STAR! FIREBALL NEXT');
  // The ring has moved to the other corner.
  assert.equal(Math.sign(s.starTargets[0][0]), -Math.sign(star.x));
  r.until(s => s.lastShot?.playerId === 'h1' && s.lastShot.fireball, hit, 20);
  assert.ok(s.lastShot.power >= STAR.power); assert.equal(me.fireball, false);
  assert.equal(lcdOf(r, 'h1')[2], 'FIREBALL!');
});

test('Rally Court: aiming away from the ring, or straight, earns no stars', () => {
  for (const hitter of [starHitter(-1), rallyHitter]) {
    const r = playthrough('rally-court');
    r.until(s => s.games[0] + s.games[1] >= 1, hitter, 200);
    assert.equal(r.public.stars[0], 0);
    assert.equal(r.public.players.find(p => p.id === 'h1').stars, 0);
  }
});

test('Rally Court: a fireball is harder for the CPU to return; the star corner changes every point', () => {
  const r = playthrough('rally-court');
  r.until(s => s.hits >= 8 && s.rallyPhase === 'rally', starHitter(1), 200);
  const s = r.public, bot = s.players.find(p => p.bot);
  const plain = botErrorChance({...s, lastShot: {...s.lastShot, fireball: false}}, bot), fire = botErrorChance({...s, lastShot: {...s.lastShot, fireball: true}}, bot);
  assert.ok(fire >= plain + .2, `${plain} -> ${fire}`);
  r.until(s => s.rallyPhase === 'point', starHitter(1), 60);
  const side = [...s.starSide];
  r.until(s => s.rallyPhase === 'serve', starHitter(1), 60);
  assert.deepEqual(r.public.starSide, side.map(x => -x));
  assert.deepEqual(r.public.starRest, [0, 0]);
});

test('Rally Court: a match saved before the star ring resumes and gains it at the next point', () => {
  const r = playthrough('rally-court');
  r.run(3, rallyHitter);
  const saved = json(r.state);
  for (const key of ['stars', 'starSide', 'starRest', 'starTargets']) delete saved.public[key];
  for (const p of saved.public.players) {delete p.stars; delete p.fireball;}
  const game = restoreGame('rally-court', saved).state, mod = GAMES['rally-court'];
  for (let i = 0; i < 60 * 30 && game.public.phase !== 'end'; i++) mod.step(game, {h1: pad(starHitter(1)(game.public, 'h1'))}, 1 / 60);
  assert.ok(Array.isArray(game.public.starTargets));
  assert.ok(game.public.stars[0] >= 0);
});

// ---------------------------------------------------------------- Signal Vault: SCAN
import {SCAN} from '../examples/games/heist.mjs';
/** A control in a phone view, by id (searched through the whole surface tree). */
export function control(view, id) {
  let found = null;
  JSON.stringify(view, (key, value) => {if (!found && value && typeof value === 'object' && value.id === id) found = value; return value;});
  return found;
}
const keysIn = view => JSON.stringify(control(view, 'scan') || {});

test('Signal Vault: SCAN shows one dial to the crew and sets it, for an alarm light and ten seconds', () => {
  const r = playthrough('signal-vault', {humans: 2}), s = r.public, answer = r.state.secret.answer;
  r.run(1);
  assert.match(keysIn(r.view('h1', {mode: 'surface'})), /"label":"SCAN 1"/, 'the phone has a SCAN key for the selected dial');
  r.event('h2', 'select', {lock: 0, index: 2});
  const timer = s.timer;
  assert.equal(r.event('h2', 'scan', {lock: 0, index: 2}), true);
  assert.equal(s.alarms, SCAN.alarms); assert.ok(Math.abs(timer - s.timer - SCAN.seconds) < 1e-6);
  assert.equal(s.dials[2], answer[2]);
  assert.deepEqual({index: s.scan.index, digit: s.scan.digit, by: s.scan.by}, {index: 2, digit: answer[2], by: 'h2'});
  // Both phones show it; the key is spent for this lock.
  for (const id of ['h1', 'h2']) {
    const view = r.view(id, {mode: 'surface'});
    assert.match(keysIn(view), /"label":"SCANNED".*"disabled":true|"disabled":true.*"label":"SCANNED"/);
    assert.match(JSON.stringify(view), new RegExp(`Dial 3 is ${answer[2]}`));
  }
});

test('Signal Vault: one SCAN per lock, never the alarm that seals the vault; a new lock brings it back', () => {
  const r = playthrough('signal-vault'), s = r.public;
  r.run(1);
  assert.equal(r.event('h1', 'scan', {lock: 0, index: 0}), true);
  assert.equal(r.event('h1', 'scan', {lock: 0, index: 1}), false);
  assert.equal(s.alarms, 1); assert.equal(s.lastAction, 'This lock has been scanned already.');
  // Open the lock; the next one can be scanned again.
  r.state.secret.answer.forEach((value, index) => r.event('h1', 'dial', {lock: 0, index, value}));
  r.event('h1', 'submit', {lock: 0});
  r.until(st => st.phase === 'play' && st.locks === 1, () => ({press: [0]}), 10);
  assert.equal(s.scan, null);
  s.alarms = s.maxAlarms - 1;
  assert.equal(r.event('h1', 'scan', {lock: 1, index: 0}), false, 'a scan cannot be the fifth alarm');
  assert.equal(s.alarms, s.maxAlarms - 1); assert.equal(s.phase, 'play');
  assert.match(keysIn(r.view('h1', {mode: 'surface'})), /"disabled":true/);
});

test('Signal Vault on a gamepad: a tap of NEXT moves on; held a second it scans the dial it was on', () => {
  const r = playthrough('signal-vault', {options: {controller: 'gamepad'}}), s = r.public;
  r.run(1);
  r.run(.1, () => ({press: [1]})); r.run(.2);
  assert.equal(s.selections.h1, 1); assert.equal(s.alarms, 0, 'a tap is only NEXT');
  r.run(.5, () => ({press: [1]}));
  assert.equal(lcdOf(r, 'h1')[0], 'HOLD: SCAN DIAL 2');
  r.run(.6, () => ({press: [1]}));
  assert.equal(s.scan?.index, 1, 'the dial NEXT was pressed on'); assert.equal(s.alarms, 1);
  assert.equal(lcdOf(r, 'h1')[0], `SCAN: DIAL 2 IS ${r.state.secret.answer[1]}`);
});

test('Signal Vault: a game saved before SCAN resumes with it', () => {
  const r = playthrough('signal-vault');
  r.run(1);
  const saved = json(r.state);
  delete saved.public.scan; delete saved.scanHold;
  const game = restoreGame('signal-vault', saved).state, mod = GAMES['signal-vault'];
  assert.match(keysIn(mod.view(game, 'h1', {mode: 'surface'})), /"label":"SCAN 1"/);
  assert.equal(mod.event(game, 'h1', 'scan', {lock: 0, index: 0}), true);
  mod.step(game, {h1: pad({press: [1]})}, 1 / 60);
  assert.equal(game.public.alarms, 1);
});

// ---------------------------------------------------------------- Ink Heist: the lens
import {LENS} from '../examples/games/drawing.mjs';

test('Ink Heist: the lens shows one more letter on your phone only, costs the table 6 s, and caps your guess at 60', () => {
  const plain = playthrough('ink-heist'), used = playthrough('ink-heist');
  for (const r of [plain, used]) r.run(9);
  const word = used.state.secret.prompt, timer = used.public.timer;
  assert.equal(used.event('h1', 'lens', {round: 1}), true);
  const {index, letter} = used.state.secret.lens.h1;
  assert.equal(letter, word[index]); assert.equal(used.public.hint[index], '', 'the board does not show it');
  assert.ok(Math.abs(timer - used.public.timer - LENS.seconds) < 1e-6);
  assert.match(JSON.stringify(used.view('h1', {mode: 'surface'})), new RegExp(`Your lens: [A-Z_ ]*${letter.toUpperCase()}`));
  assert.equal(control(used.view('h1', {mode: 'surface'}), 'lens').disabled, true, 'one lens a round');
  assert.ok(!JSON.stringify(used.public).includes(`"${letter}"`) || used.public.hint.includes(letter), 'the public state does not carry the letter');
  for (const r of [plain, used]) {r.event('h1', 'guess', {text: r.state.secret.prompt}); r.run(.2);}
  assert.equal(used.public.earned.h1, LENS.points);
  assert.ok(plain.public.earned.h1 > 100, 'without the lens the time bonus counts: ' + plain.public.earned.h1);
});

test('Ink Heist: at a table, nobody else ever sees a lens letter, and the artist hears that it was used', () => {
  const r = playthrough('ink-heist', {humans: 3});
  r.until(s => s.phase === 'pick', () => ({}), 5); r.event(r.public.artist, 'pick', {index: 0}); r.run(2);
  const artist = r.public.artist, [looker, other] = ['h1', 'h2', 'h3'].filter(id => id !== artist);
  assert.equal(r.event(looker, 'lens', {round: 1}), true);
  const {letter, index} = r.state.secret.lens[looker], mark = `letter ${index + 1} is ${letter.toUpperCase()}`;
  assert.match(JSON.stringify(r.view(looker, {mode: 'surface'})), new RegExp(`Letter ${index + 1}: ${letter.toUpperCase()}`));
  for (const id of [other, artist]) for (const mode of ['surface', 'gamepad']) {
    const seen = JSON.stringify(r.view(id, {mode}));
    assert.ok(!seen.includes(mark) && !seen.includes('Your lens'), `${id} ${mode} must not see the lens letter`);
  }
  assert.match(JSON.stringify(r.view(artist, {mode: 'surface'})), /used the lens \(−6 s\)/);
  assert.ok(r.public.lensUsed.includes(looker) && r.public.chatter.at(-1).lens);
  // The artist cannot use it; nor can a guesser late in the round.
  assert.equal(r.event(artist, 'lens', {round: 1}), false);
  r.public.timer = LENS.late - .5;
  assert.equal(r.event(other, 'lens', {round: 1}), false);
  assert.equal(r.state.secret.feedback[other], 'Too late for the lens.');
});

test('Ink Heist on a gamepad: LENS is the west key while guessing', () => {
  const r = playthrough('ink-heist');
  r.run(9);
  assert.ok(JSON.stringify(r.view('h1', {mode: 'gamepad'})).includes('"label":"LENS"'));
  r.run(.1, () => ({press: [2]})); r.run(.1);
  assert.ok(r.state.secret.lens.h1, 'the west key used the lens');
  assert.match(lcdOf(r, 'h1', {mode: 'gamepad'})[1], /[A-Z]/);
  assert.ok(!JSON.stringify(r.view('h1', {mode: 'gamepad'})).includes('"label":"LENS"'), 'the key is gone once used');
});

test('Ink Heist: a round saved before the lens resumes with it', () => {
  const r = playthrough('ink-heist');
  r.run(9);
  const saved = json(r.state);
  delete saved.public.lensUsed; delete saved.secret.lens;
  const game = restoreGame('ink-heist', saved).state, mod = GAMES['ink-heist'];
  assert.equal(mod.event(game, 'h1', 'lens', {round: 1}), true);
  assert.deepEqual(game.public.lensUsed, ['h1']);
});

// ---------------------------------------------------------------- Midnight Table: questions
import {TELL} from '../examples/games/vampire.mjs';
const roleOf = (r, id) => r.state.secret.roles[id];

test('Midnight Table: ASK, once a day; the table hears who, only the asker learns the answer', () => {
  const r = playthrough('midnight-table', {seed: 4, humans: 2}), s = r.public;
  r.run(1);
  const target = s.alive.find(id => id !== 'h1' && id !== 'h2');
  assert.equal(control(r.view('h1', {mode: 'surface'}), 'ask').label, 'ASK');
  assert.equal(r.event('h1', 'ask', {target, round: 1, phase: 'day'}), true);
  assert.equal(r.event('h1', 'ask', {target: 'h2', round: 1, phase: 'day'}), false, 'once a day');
  assert.deepEqual(s.questions.map(x => [x.by, x.target]), [['h1', target]]);
  assert.ok(!JSON.stringify(s).match(/meet your eyes|answered calmly|"tell"/), 'no answer in public state');
  const mine = JSON.stringify(r.view('h1', {mode: 'surface'})), theirs = JSON.stringify(r.view('h2', {mode: 'surface'}));
  assert.match(mine, /(would not meet your eyes|answered calmly) \(day 1\)/);
  assert.ok(!/meet your eyes|answered calmly/.test(theirs), 'the other phone never sees it');
  assert.equal(control(r.view('h1', {mode: 'surface'}), 'ask').disabled, true);
  assert.match(mine, /You questioned \w+\. Hold your role screen for the answer\./);
  // A new day brings the question back.
  r.until(st => st.phase === 'day' && st.round === 2 || st.phase === 'end', () => ({}), 200);
  if (s.phase === 'day' && s.alive.includes('h1')) assert.equal(control(r.view('h1', {mode: 'surface'}), 'ask').disabled, undefined);
});

test('Midnight Table: the vampire mostly avoids your eyes, others mostly answer calmly', () => {
  let vampireTells = 0, otherTells = 0, vampireAsks = 0, otherAsks = 0;
  for (let seed = 1; seed <= 60; seed++) {
    const r = playthrough('midnight-table', {seed});
    r.run(.5);
    const vamp = r.public.alive.find(id => roleOf(r, id) === 'vampire'), other = r.public.alive.find(id => id !== 'h1' && roleOf(r, id) !== 'vampire');
    if (vamp === 'h1') continue;
    const askVamp = seed % 2 === 0;
    r.event('h1', 'ask', {target: askVamp ? vamp : other, round: 1, phase: 'day'});
    const tell = r.state.secret.asked.h1[0].tell;
    if (askVamp) {vampireAsks++; vampireTells += tell;} else {otherAsks++; otherTells += tell;}
  }
  assert.ok(vampireAsks >= 20 && otherAsks >= 20);
  // Seeded, so fixed: about TELL.vampire and TELL.other, with room for 25 samples each.
  assert.ok(vampireTells / vampireAsks >= .6, `vampire avoided your eyes ${vampireTells} of ${vampireAsks} (TELL ${TELL.vampire})`);
  assert.ok(otherTells / otherAsks <= .35, `others avoided your eyes ${otherTells} of ${otherAsks} (TELL ${TELL.other})`);
});

test('Midnight Table: question the vampire and it comes for you at night (from night 2 when alone)', () => {
  for (let seed = 1; seed <= 30; seed++) {
    const r = playthrough('midnight-table', {seed}), s = r.public, q = r.state.secret;
    const vamp = s.alive.find(id => roleOf(r, id) === 'vampire');
    if (vamp === 'h1') continue;
    // Skip to day 2 with everyone alive (the test sets it), then ask the vampire.
    r.until(st => st.phase === 'day' && st.round === 2 || st.phase === 'end', () => ({}), 200);
    if (s.phase !== 'day' || !s.alive.includes('h1') || !s.alive.includes(vamp)) continue;
    q.claims = [];
    r.event('h1', 'ask', {target: vamp, round: 2, phase: 'day'});
    assert.equal(q.hunted[vamp][0], 'h1');
    r.until(st => st.phase === 'night' || st.phase === 'end', () => ({}), 80);
    if (s.phase !== 'night' || !s.alive.includes(vamp)) continue;
    q.claims = [];
    r.until(() => q.actions[vamp], () => ({}), 20);
    assert.equal(q.actions[vamp], 'h1', 'seed ' + seed);
    return;
  }
  assert.fail('no seed reached a second night with the vampire and Ada alive');
});

test('Midnight Table on a gamepad: ASK is the west key by day; hold ROLE for the answer', () => {
  const r = playthrough('midnight-table', {seed: 4});
  r.run(1);
  assert.ok(JSON.stringify(r.view('h1', {mode: 'gamepad'})).includes('"label":"Ask"'));
  r.run(.1, () => ({press: [2]})); r.run(.1);
  assert.equal(r.state.secret.asked.h1.length, 1);
  r.run(.1, () => ({press: [1]}));
  assert.match(lcdOf(r, 'h1', {mode: 'gamepad'}).join('|'), /ASKED [A-Z]+\|(AVOIDED YOUR EYES|ANSWERED CALMLY)/);
});

test('Midnight Table: a game saved before questions resumes with them', () => {
  const r = playthrough('midnight-table', {seed: 4});
  r.run(1);
  const saved = json(r.state);
  delete saved.public.questions; for (const key of ['asked', 'askedToday', 'hunted']) delete saved.secret[key];
  const game = restoreGame('midnight-table', saved).state, mod = GAMES['midnight-table'];
  const target = game.public.alive.find(id => id !== 'h1');
  assert.equal(mod.event(game, 'h1', 'ask', {target}), true);
  for (let i = 0; i < 120; i++) mod.step(game, {}, 1 / 30);
  assert.equal(game.public.questions.length >= 1, true);
});
