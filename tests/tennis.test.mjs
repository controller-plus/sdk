import test from 'node:test';
import assert from 'node:assert/strict';
import * as tennis from '../examples/games/tennis.mjs';
import {createGame, restoreGame} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {multiplyQuaternion} from '../src/remote.mjs';
import {EventEmitter} from 'node:events';
import {validateRemoteView as validateView, validateInstruments} from '../src/protocol.mjs';

const DEG = Math.PI / 180;
const people = n => Array.from({length: n}, (_, i) => ({id: `p${i}`, name: ['Kaan', 'Mina', 'Luca', 'Tess'][i]}));
const fresh = (n = 2, options = {}) => {const g = tennis.create(people(n), 42, options); g.public.phase = 'play'; g.public.countdown = 0; return g;};
const solo = (options = {}) => {const g = tennis.create(people(1), 42, options); g.public.phase = 'play'; g.public.countdown = 0; return g;};
function point(g, team) {g.public.rallyPhase = 'rally'; assert.ok(tennis.scorePoint(g, team));}
function run(g, seconds, inputs = {}) {for (let n = 0; n < Math.round(seconds * 120); n++) tennis.step(g, typeof inputs === 'function' ? inputs(g) : inputs, 1 / 120);}
// Remote world: X right, Y toward the TV, Z up. The ready pose is top up, screen facing you.
const rx = a => [Math.sin(a / 2), 0, 0, Math.cos(a / 2)], rz = a => [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
const pose = (turn = 0, rise = 0) => multiplyQuaternion(rz(-turn), rx(Math.PI / 2 + rise));
function phone({turn = 0, rise = 0, spin = 0, buttons = []} = {}) {
  const input = NEUTRAL(); for (const b of buttons) input.buttons[b] = 1;
  input.motion = {orientation: pose(turn, rise), gyro: [0, 0, spin], accel: [0, 0, 0]};
  return input;
}
function keys(...buttons) {const input = NEUTRAL(); for (const b of buttons) input.buttons[b] = 1; return input;}
/** Serve as the person, then run until the bot's return is on its way to them. */
function rallyToHuman(g, input = () => NEUTRAL()) {
  run(g, .4, {p0: input()});
  run(g, 1 / 120, {p0: keys(0)});
  for (let i = 0; i < 600 && !(g.public.meet?.playerId === 'p0'); i++) tennis.step(g, {p0: input()}, 1 / 120);
  assert.equal(g.public.meet?.playerId, 'p0', 'the bot returned the serve to the person');
  return g.public.meet;
}

test('registered singles, solo bot fill, doubles bot fill and disjoint teams', () => {
  const one = createGame('rally-court', people(1), 3).state;
  assert.equal(one.public.players.length, 2);
  assert.equal(one.public.players[1].bot, true);
  const d = fresh(3);
  assert.equal(d.public.players.length, 4);
  assert.equal(d.public.players[3].bot, true);
  assert.deepEqual(d.public.players.map(p => p.team), [0, 1, 0, 1]);
  assert.equal(fresh(1, {mode: 'doubles'}).public.players.length, 4);
  assert.throws(() => tennis.create([], 1));
});

test('no-ad scoring: 15, 30, 40, a deciding point at 40-40, and the next point wins the game', () => {
  const g = fresh();
  for (const label of ['15', '30', '40']) {point(g, 0); assert.equal(tennis.scoreLabels(g.public)[0], label);}
  for (let i = 0; i < 3; i++) point(g, 1);
  assert.deepEqual(tennis.scoreLabels(g.public), ['40', '40']);
  assert.equal(tennis.decidingPoint(g.public), true);
  assert.equal(g.public.point.deciding, true, 'the TV can say the next point decides the game');
  point(g, 1);
  assert.deepEqual(g.public.games, [0, 1]);
  assert.deepEqual(g.public.points, [0, 0]);
  assert.equal(g.public.point.game, true);
});

test('service changes every game through all four doubles seats; three games win, every teammate wins', () => {
  const g = fresh(4), order = [];
  for (const win of [0, 1, 0, 1, 0]) {
    order.push(tennis.serverFor(g.public));
    for (let i = 0; i < 4; i++) point(g, win);
    if (g.public.phase !== 'end') run(g, 2.3);
  }
  assert.deepEqual(order, ['p0', 'p1', 'p2', 'p3', 'p0']);
  assert.equal(g.public.phase, 'end'); assert.deepEqual(g.public.games, [3, 2]);
  assert.deepEqual(g.public.result.winners, ['p0', 'p2']);
  assert.deepEqual(g.public.points, [0, 0], 'the finished match shows no leftover points');
  assert.equal(tennis.scorePoint(g, 1), false);
});

test('one key serves into the diagonal box; held keys and countdown presses never serve', () => {
  const g = tennis.create(people(1), 42), s = g.public;
  run(g, 1, {p0: keys(0)});
  assert.equal(s.phase, 'countdown');
  run(g, 1.2, {p0: keys(0)});
  assert.equal(s.phase, 'play'); run(g, 1, {p0: keys(0)});
  assert.equal(s.rallyPhase, 'serve', 'a key held from the countdown is not a serve');
  run(g, 1 / 60, {p0: NEUTRAL()}); run(g, 1 / 120, {p0: keys(0)});
  assert.equal(s.rallyPhase, 'rally'); assert.equal(s.lastShot.type, 'serve'); assert.equal(s.lastShot.playerId, 'p0');
  const box = s.meet.landing;
  assert.ok(box[1] < 0 && box[1] > -6.4, 'lands in a far service box');
  assert.ok(box[0] * s.serveSide < 0, 'lands in the diagonal box');
  assert.equal(s.meet.playerId, s.players[1].id, 'the bot is sent to return it');
});

test('a swing of the phone serves; a practice swing during the countdown does not', () => {
  const g = tennis.create(people(1), 42), s = g.public;
  run(g, 1, {p0: phone({spin: 9})});
  run(g, 1.2, {p0: phone()});
  assert.equal(s.rallyPhase, 'serve');
  run(g, .4, {p0: phone()});
  run(g, .2, {p0: phone({spin: 10})});
  assert.equal(s.lastShot?.type, 'serve'); assert.ok(s.lastShot.power > .6, 'a fast swing serves harder');
});

test('a key from 0.65 s before the ball arrives hits it when it arrives; too early or none is explained', () => {
  for (const [lead, hit, detail] of [[.6, true], [.05, true], [-.25, true], [1.1, false, 'early'], [null, false, 'none']]) {
    const g = solo(), s = g.public, meet = rallyToHuman(g), press = lead === null ? Infinity : meet.at - lead;
    let pressed = false;
    run(g, 2, () => {
      if (!pressed && s.time >= press) {pressed = true; return {p0: keys(0)};}
      return {p0: NEUTRAL()};
    });
    const shot = s.effects.find(e => e.type === 'hit' && e.playerId === 'p0' && e.shotType !== 'serve');
    assert.equal(!!shot, hit, `lead ${lead}`);
    if (hit) assert.ok(Math.abs(shot.at - Math.max(meet.at, press)) < .02, 'the hit happens when the ball reaches the player');
    else {assert.equal(s.point.team, 1); assert.equal(s.point.detail, detail); assert.equal(s.point.receiver, 'p0');}
  }
});

test('a phone stroke inside the window hits; its timing names Perfect, Early or Late', () => {
  const labels = {};
  // Timed against the moment the TV shows the ball reaching the player, a tenth of a second later.
  for (const start of [-.4, -.22, -.1, 0, .12, .25, .4]) {
    const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone());
    run(g, 2, () => ({p0: phone({spin: s.time >= meet.at + start && s.time < meet.at + start + .2 ? 10 : 0})}));
    const shot = s.effects.find(e => e.type === 'hit' && e.playerId === 'p0' && e.shotType !== 'serve');
    labels[start] = shot ? shot.quality : 'miss';
  }
  // Outside the window the swing does not count; the racket held in the ball's way blocks it back (Racket Demo).
  assert.deepEqual(labels, {'-0.4': 'Block', '-0.22': 'Early', '-0.1': 'Early', '0': 'Perfect', '0.12': 'Late', '0.25': 'Late', '0.4': 'Block'});
});

test('the racket face picks the spot: turn right goes right, tip back lobs, far players aim from their own side', () => {
  // Held level at rest (the game learns that lean), then turned or tipped as the ball comes.
  const landing = (turn, rise = 0) => {
    const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone());
    run(g, 2, () => ({p0: s.time < meet.at - .6 ? phone() : phone({turn, rise, spin: s.time >= meet.at - .1 && s.time < meet.at + .1 ? 9 : 0})}));
    return s.lastShot.playerId === 'p0' ? s.lastShot : null;
  };
  const right = landing(18 * DEG), left = landing(-18 * DEG), lob = landing(0, 32 * DEG);
  assert.ok(right.target[0] > 1.5 && left.target[0] < -1.5, JSON.stringify({right: right.target, left: left.target}));
  assert.ok(right.target[1] < -6 && left.target[1] < -6, 'both land deep in the far court');
  assert.equal(lob.type, 'lob');
  // The far team faces the TV too: their right is screen right, which is -X from their side.
  const g = fresh(2), s = g.public, far = s.players[1];
  far.aimFace = [18 * DEG, 0];
  const aim = tennis.courtAim(s, far, far.aimFace);
  assert.ok(aim.x < -1.5 && aim.z > 6, JSON.stringify(aim));
});

test('a face held far off is a visible fault with its explanation, never a silent miss', () => {
  // Tipped hard down just before the swing: into the net. (A face turned past 45 degrees and then
  // swung is forgiven, as in the Racket Demo: the swing uses the last calm aim it trusts.)
  const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone());
  run(g, 3, () => ({p0: s.time < meet.at - .5 ? phone() : phone({rise: -55 * DEG, spin: s.time >= meet.at - .1 && s.time < meet.at + .1 ? 9 : 0})}));
  assert.equal(s.lastShot.fault, 'NET'); assert.equal(s.point.reason, 'net'); assert.equal(s.point.detail, 'face');
  const prompt = tennis.promptFor(s, s.players[0], {mode: 'remote', motion: {tilt: 'on', receiving: true}});
  assert.match(prompt.tv, /tip the racket back/); assert.equal(prompt.lcd, 'NET - TIP BACK');
});

test('every ordinary shot clears the net and lands in, from any meeting point and power', () => {
  for (let i = 0; i < 300; i++) {
    const g = solo(), s = g.public, p = s.players[0];
    Object.assign(s.ball, {x: (i % 7 - 3) * 1.2, y: .4 + (i % 5) * .5, z: 13.3 - (i % 4), targetTeam: 0, lastTeam: 1, serve: false});
    p.aimFace = [((i * 37) % 41 - 20) * DEG, ((i * 13) % 21 - 10) * DEG]; p.aimBase = 0;
    s.rallyPhase = 'rally'; s.meet = {playerId: 'p0', at: s.time, x: s.ball.x, y: s.ball.y, z: s.ball.z, standX: p.x, standZ: p.z, landing: [0, 9], missed: false};
    const m = {base: 0, settled: null, seg: null, last: null, press: {at: g.secret.clock, lob: false, used: false}};
    g.secret.motion.p0 = m;
    tennis.step(g, {p0: NEUTRAL()}, 1 / 120);
    assert.equal(s.lastShot?.playerId, 'p0', `shot ${i}`);
    run(g, 3);
    assert.notEqual(s.point?.reason, 'net', `shot ${i} cleared the net`);
    assert.ok(!['wide', 'long'].includes(s.point?.reason) || s.point.team !== 1, `shot ${i} landed in`);
  }
});

test('a faster swing hits a faster ball', () => {
  const pace = spin => {
    const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone());
    run(g, 1.5, () => ({p0: phone({spin: s.time >= meet.at - .1 && s.time < meet.at + .1 ? spin : 0})}));
    return s.lastShot;
  };
  const soft = pace(4.5), hard = pace(12);
  assert.ok(hard.power > soft.power + .4, JSON.stringify({soft: soft.power, hard: hard.power}));
});

test('bots never miss the opening shots, miss more when their person is behind, and finish every match', () => {
  const g = solo(), s = g.public, bot = s.players[1];
  s.hits = 2; assert.equal(tennis.botErrorChance(s, bot), 0, 'a new player always gets a rally');
  s.hits = 20; s.rally = 4;
  const even = tennis.botErrorChance(s, bot);
  s.games = [0, 2]; s.points = [0, 2];
  assert.ok(tennis.botErrorChance(s, bot) > even + .15, 'catch-up for the person who is behind');
  for (const difficulty of ['easy', 'normal', 'hard']) for (const n of [2, 4]) {
    const match = tennis.create(people(n).map(p => ({...p, bot: true})), 42, {difficulty});
    let best = 0; const hitters = new Set();
    for (let k = 0; k < 40000 && match.public.phase !== 'end'; k++) {
      tennis.step(match, {}, 1 / 30); best = Math.max(best, match.public.rally);
      if (match.public.lastShot) hitters.add(match.public.lastShot.playerId);
    }
    assert.equal(match.public.phase, 'end', `${difficulty}, ${n} seats`);
    assert.ok(best >= 4, `${difficulty} rallies (${best})`); assert.equal(hitters.size, n, 'every seat takes shots');
    assert.equal(Math.max(...match.public.games), 3);
  }
});

test('a person who is behind gets a wider timing window', () => {
  const late = trail => {
    const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone());
    if (trail) s.games = [0, 1];
    run(g, 2, () => ({p0: phone({spin: s.time >= meet.at + .36 && s.time < meet.at + .5 ? 10 : 0})}));
    return s.effects.find(e => e.type === 'hit' && e.playerId === 'p0' && e.shotType !== 'serve')?.shotType;
  };
  assert.equal(late(false), 'block', 'level: a stroke starting 0.36 s late is too late; the still racket only blocks');
  assert.equal(late(true), 'drive', 'a game behind: the same stroke is a real swing');
  assert.equal(tennis.catchUp({games: [1, 0], points: [0, 0]}, 0), 0);
});

test('the first rally starts within ten seconds of pressing Play', () => {
  const g = tennis.create(people(1), 7), s = g.public;
  let pressed = false, clock = 0, firstReturn = null;
  for (let i = 0; i < 12 * 120 && firstReturn === null; i++) {
    clock += 1 / 120;
    let input = NEUTRAL();
    if (s.phase === 'play' && s.rallyPhase === 'serve' && !pressed && s.serveAge > .5) {pressed = true; input = keys(0);}
    if (s.meet?.playerId === 'p0' && Math.abs(s.meet.at - .3 - s.time) < .005) input = keys(0);
    tennis.step(g, {p0: input}, 1 / 120);
    if (s.lastShot?.playerId === 'p0' && s.lastShot.type !== 'serve') firstReturn = clock;
  }
  assert.ok(firstReturn !== null && firstReturn < 10, `first return at ${firstReturn}s`);
});

test('fixed-step physics is reproducible and survives JSON restore including held strokes and keys', () => {
  const a = fresh(), b = fresh();
  for (let k = 0; k < 300; k++) tennis.step(a, {}, 1 / 30);
  for (let k = 0; k < 600; k++) tennis.step(b, {}, 1 / 60);
  assert.deepEqual(a.public, b.public);
  const c = solo(); rallyToHuman(c, () => phone()); run(c, .05, {p0: phone({spin: 8})});
  const restored = restoreGame('rally-court', JSON.parse(JSON.stringify(c))).state;
  run(c, 2, {p0: phone()}); run(restored, 2, {p0: phone()}); assert.deepEqual(c.public, restored.public);
});

test('untrusted, repeated and spectator swings are refused; a reloaded phone swings at once', () => {
  const g = solo(), swing = (t, extra = {}) => ({dir: 'forehand', power: .8, speed: 9, hand: 'right', t, ...extra});
  for (const payload of [swing(1, {power: NaN}), swing(1, {power: 1.1}), swing(1, {dir: 'sideways'}), swing(1, {hand: 'other'}), swing(-1), swing(1, {speed: Infinity})]) assert.equal(tennis.event(g, 'p0', 'swing', payload), false);
  assert.equal(tennis.event(g, 'spectator', 'swing', swing(5)), false);
  assert.equal(tennis.event(g, g.public.players[1].id, 'swing', swing(5)), false, 'bots take no phone events');
  assert.equal(tennis.event(g, 'p0', 'swing', swing(3800)), true);
  assert.equal(tennis.event(g, 'p0', 'swing', swing(456)), false, 'an older swing from the same page is refused');
  tennis.resetInput(g, 'p0');
  assert.equal(tennis.event(g, 'p0', 'swing', swing(456)), true, 'a reloaded page starts a new stream');
  g.public.players[0].aimFace = [.3, 0];
  assert.ok(tennis.event(g, 'p0', 'remote-center', {t: 500})); assert.deepEqual(g.public.players[0].aimFace, [0, 0]);
});

test('waiting to serve never loses points to a hidden clock', () => {
  const g = solo(); run(g, 65, {p0: phone()});
  assert.equal(g.public.rallyPhase, 'serve'); assert.deepEqual(g.public.points, [0, 0]);
});

test('a key press shows on the TV at once, even during the countdown', () => {
  const g = tennis.create(people(1), 42), p = g.public.players[0];
  run(g, .5, {p0: NEUTRAL()}); run(g, 1 / 120, {p0: keys(0)});
  assert.equal(g.public.phase, 'countdown'); assert.ok(p.pressAt < 0 && p.pressAt > -2, 'stamped on the countdown clock');
  run(g, 2, {p0: NEUTRAL()}); run(g, 1 / 120, {p0: keys(1)});
  assert.equal(g.public.phase, 'play'); assert.ok(Math.abs(p.pressAt - g.public.time) < .01);
});

test('motion turns the racket from the first second, before any serve', () => {
  const g = tennis.create(people(1), 42), p = g.public.players[0];
  tennis.step(g, {p0: phone({turn: 15 * DEG})}, 1 / 60);
  assert.equal(g.public.phase, 'countdown'); assert.equal(p.motionOn, true);
  assert.equal(p.racket.length, 4);
  // You serve first: the ring is the serve's spot in its box, and it moves the way the racket turns.
  const right = p.aim[0];
  tennis.step(g, {p0: phone({turn: -15 * DEG})}, 1 / 60);
  assert.ok(right - p.aim[0] > 1, `the serve's spot follows the turned racket: ${right} then ${p.aim[0]}`);
  assert.ok(p.aim[1] < 0 && p.aim[1] > -6.4, 'and stays in the service box');
  tennis.step(g, {p0: NEUTRAL()}, 1 / 60);
  assert.equal(p.motionOn, false); assert.equal(p.racket, null);
  const preview = tennis.inputPreview(phone());
  assert.equal(preview.motionOn, true); assert.equal(preview.racket.length, 4);
});

test('every word names the keys this phone shows: Play, Serve, Swing, Lob; A and B; Space and Shift', () => {
  const g = solo(), s = g.public, p = s.players[0];
  for (const view of [tennis.lobbyView(), tennis.lobbyView(true), tennis.lobbyView(false, {motion: {tilt: 'on', receiving: true}})]) {
    validateView(view); validateInstruments(view.instruments);
    assert.match(view.buttons[0].label, /^Play/); assert.equal(view.buttons[1].label, 'Lob');
    assert.doesNotMatch(view.hint + view.instruments.lcd.join(' '), /\bA\b|\bB\b|Space/);
  }
  const remote = (phase, motion) => {
    s.rallyPhase = phase; p.motionOn = motion.receiving;
    const view = tennis.view(g, 'p0', {mode: 'remote', motion}); validateView(view); validateInstruments(view.instruments);
    assert.equal(view.buttons[1].label, 'Lob');
    for (const line of view.instruments.lcd) assert.ok(line.length <= 20 && /^[\x20-\x7e]*$/.test(line), line);
    assert.doesNotMatch(view.hint + view.instruments.lcd.join(' '), /\bA\b|\bB\b|Space|Shift/);
    return view;
  };
  assert.equal(remote('serve', {tilt: 'on', receiving: true}).buttons[0].label, 'Serve');
  assert.match(tennis.promptFor(s, p, {mode: 'remote', motion: {tilt: 'on', receiving: true}}).tv, /swing your phone/);
  assert.equal(remote('rally', {tilt: 'on', receiving: true}).buttons[0].label, 'Swing');
  const off = remote('serve', {tilt: 'off', receiving: false});
  assert.match(off.hint, /tap Serve/); assert.doesNotMatch(tennis.promptFor(s, p, {mode: 'remote', motion: {tilt: 'off'}}).tv, /swing your phone/i);
  assert.match(remote('rally', {tilt: 'denied', receiving: false}).instruments.lcd.join(' '), /ALLOW BROWSER MOTION/);
  for (const [mode, hit, lob] of [['gamepad', 'A', 'B'], ['keyboard', 'Space', 'Shift']]) {
    p.controllerMode = mode; s.rallyPhase = 'serve';
    const view = tennis.view(g, 'p0', {mode}); assert.equal(view.kind, 'gamepad');
    assert.match(tennis.promptFor(s, p, {mode}).tv, new RegExp(`press ${hit}`));
    s.phase = 'countdown';
    assert.equal(tennis.promptFor(s, p, {mode}).tv, mode === 'gamepad' ? 'The left stick aims, A hits, B lobs' : 'The arrows aim, Space hits, Shift lobs');
    s.phase = 'play';
    assert.doesNotMatch(view.hint, /MOTION|CENTER|Swing|Serve on/); assert.match(view.hint, new RegExp(lob));
  }
  p.controllerMode = 'remote';
  s.phase = 'end'; s.result = {team: 0};
  const end = remote('point', {tilt: 'on', receiving: true});
  assert.equal(end.buttons[0].label, 'Play again'); assert.equal(end.instruments.lcd[1], 'MATCH WON');
});

test('the standard binding delivers strokes, rumbles only the hitter, and resets rejoined streams', () => {
  class Host extends EventEmitter {
    players = new Map([['p0', {id: 'p0', connected: true, input: NEUTRAL()}]]);
    views = new Map(); effects = []; sounds = [];
    setView(id, view) {this.views.set(id, view);}
    rumble(id, effect) {this.effects.push({id, effect});}
    feedback(id, cue) {this.sounds.push({id, cue});}
  }
  const g = solo(), host = new Host(), binding = tennis.connect(host, g, {autoStart: false});
  host.emit('input', {playerId: 'p0', input: phone()}); binding.tick(.25); binding.tick(.25);
  host.emit('input', {playerId: 'p0', input: phone({spin: 10})}); binding.tick(.2);
  assert.equal(g.public.lastShot?.type, 'serve');
  assert.ok(host.effects.length >= 1 && host.effects.every(e => e.id === 'p0'));
  assert.deepEqual(host.sounds.filter(s => s.cue === 'game.hit'), [{id: 'p0', cue: 'game.hit'}], 'only the person who hit hears the cue');
  binding.sync(true); binding.sync(true);
  assert.equal(host.sounds.filter(s => s.cue === 'game.hit').length, 1, 'view refreshes never replay the sound');
  g.secret.lastT.p0 = 9999; g.secret.held.p0 = {a: true, b: true};
  host.emit('leave', {playerId: 'p0'}); host.emit('join', {playerId: 'p0'});
  assert.equal(g.secret.lastT.p0, undefined); assert.equal(g.secret.held.p0, undefined);
  host.emit('status', {playerId: 'p0', motion: {tilt: 'denied', receiving: false}});
  assert.match(host.views.get('p0').hint, /browser settings/);
  binding.close(); assert.equal(host.listenerCount('input'), 0); assert.equal(host.listenerCount('status'), 0);
  assert.deepEqual(tennis.feedback(g.public, g.public), []);
});

test('between snapshots the ball follows the game physics through its bounce, and the racket turns', () => {
  const g = solo(), s = g.public; rallyToHuman(g, () => phone({turn: -.3}));
  // Find two snapshots 50 ms apart around a bounce.
  let A = null, B = null;
  for (let i = 0; i < 400; i++) {
    const before = structuredClone(s), bounces = s.ball.bounces;
    run(g, .05, {p0: phone({turn: .3})});
    if (s.ball.bounces > bounces && before.rallyPhase === 'rally' && s.rallyPhase === 'rally') {A = before; B = structuredClone(s); break;}
  }
  assert.ok(A && B, 'found a bounce between snapshots');
  let lowest = Infinity;
  for (let k = 0; k <= 10; k++) {
    const t = k / 10, v = tennis.interpolate({...A}, A, B, t, (B.time - A.time) * t);
    lowest = Math.min(lowest, v.ball.y);
    if (k === 5) assert.notDeepEqual(v.players[0].racket, A.players[0].racket);
  }
  assert.ok(lowest < .2, `the drawn ball touches the court (lowest ${lowest.toFixed(3)} m)`);
});

/** A real forehand, sampled at 120 Hz: the phone turns about its screen axis and the head speeds up
 *  to a peak and slows down again, with the face turned the way the player aimed before swinging. */
function stroke(at, turn, peakSpin, length = .22) {
  return time => {
    const k = (time - at) / length;
    const spin = k < 0 || k > 1 ? 0 : peakSpin * Math.sin(Math.PI * k);
    return phone({turn: k < 0 ? turn : turn + spin * .004, spin});
  };
}
test('scripted swing: the assisted forehand lands where the face aimed, with power from the head speed', () => {
  const results = [];
  for (const [turn, peak] of [[16 * DEG, 14], [-16 * DEG, 14], [0, 6], [0, 22]]) {
    const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone({turn}));
    // Start the swing so its middle meets the ball as the TV shows it.
    const swing = stroke(meet.at + tennis.SEEN - .11, turn, peak);
    let landed = null, bounce = null;
    for (let i = 0; i < 480 && !landed; i++) {
      tennis.step(g, {p0: swing(s.time)}, 1 / 120);
      const shot = s.lastShot;
      if (shot?.playerId === 'p0' && shot.type !== 'serve') {
        bounce ||= s.effects.find(e => e.type === 'bounce' && e.at > shot.at);
        if (bounce) landed = {shot, bounce};
      }
    }
    assert.ok(landed, `turn ${turn}: the swing hit and the ball landed`);
    const {shot, bounce: at} = landed;
    assert.equal(shot.source, 'motion'); assert.equal(shot.fault, null);
    assert.ok(['Perfect', 'Good'].includes(shot.quality), `a swing through the ball is on time: ${shot.quality}`);
    assert.ok(at.z < 0 && at.z > -tennis.COURT.baseline && Math.abs(at.x) < s.court.halfWidth, `lands in: ${JSON.stringify(at)}`);
    if (turn > 0) assert.ok(at.x > 1, 'turned right lands right'); if (turn < 0) assert.ok(at.x < -1, 'turned left lands left');
    results.push(shot.power);
  }
  assert.ok(results[3] > results[2] + .4, `a faster swing hits harder: ${results}`);
});

test('a still racket blocks one ball back softly; the next one needs a swing', () => {
  const g = solo(), s = g.public, meet = rallyToHuman(g, () => phone());
  let first = null;
  for (let i = 0; i < 1200 && s.rallyPhase === 'rally'; i++) {
    tennis.step(g, {p0: phone()}, 1 / 120);
    first ||= s.effects.find(e => e.type === 'hit' && e.playerId === 'p0' && e.shotType === 'block');
  }
  assert.ok(first && first.at >= meet.at, 'the held racket blocked the first ball');
  assert.ok(first.power < .2, 'a block is soft');
  assert.equal(s.rallyPhase, 'point', 'the next still ball was not blocked: the point ended');
  if (s.point.team === 1) assert.ok(['none', 'face', null].includes(s.point.detail), JSON.stringify(s.point));
});
