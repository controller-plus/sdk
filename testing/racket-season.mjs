// Seeded players use the real game and existing physical-swing fixtures. These are
// synthesized sensor streams, not recordings from a person or a physical phone.
import {writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import * as racket from '../examples/games/racket.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {multiplyQuaternion} from '../src/remote.mjs';
import {AIM} from '../examples/games/racket-assist.mjs';
import {physicalSwing, input, rx} from '../tests/racket-hand-fixture.mjs';

export const SEASON_PLAYERS = ['keys-lit', 'held-phone', 'phone-left', 'phone-centre', 'phone-right'];
export function aimedPhone(turn = 0, rise = 0, gyro = [0, 0, 0]) {
  const yaw = [0, -Math.sin(turn / 2), 0, Math.cos(turn / 2)];
  return input(multiplyQuaternion(yaw, rx(rise)), gyro);
}
const inverse = q => [-q[0], -q[1], -q[2], q[3]];

export function playSeason(kind, {seconds = 600, hz = 100, seed = 117, hand = 'right', onFrame} = {}) {
  const keys = kind === 'keys-lit', fixed = {'phone-left': 0, 'phone-centre': 1, 'phone-right': 2}[kind];
  const game = racket.create([{id: 'p', name: 'Player'}], seed, {mode: keys ? 'keyboard' : 'remote', hand});
  const totals = {player: kind, seconds, hz, seed, hand, swings: 0, hits: 0, blocks: 0, wallHits: 0,
    targets: 0, litTargets: 0, bullseyes: 0, aimedSwings: 0, aimedTargetHits: 0,
    faults: {NET: 0, WIDE: 0, LONG: 0, MISS: 0}, rallies: [], score: 0, best: 0};
  let feed = -1, plan = null, swung = false, lastHit = 0, lastWall = null, lastOutcome = null, targetAtHit = -1;
  for (let i = 0; i < seconds * hz; i++) {
    const s = game.public, target = keys ? s.lit : fixed ?? 1, turn = (target - 1) * AIM.side;
    let p = keys ? NEUTRAL() : aimedPhone(i < hz ? 0 : turn);
    if (keys) {
      // Actual arrow/D-pad buttons, not direct writes to the game's aim.
      p.buttons[target === 0 ? 14 : 15] = target === 1 ? 0 : 1;
    }
    if (s.feedId !== feed) {feed = s.feedId; plan = null; swung = false;}
    if (s.ball?.phase === 'incoming' && s.arrival) {
      if (keys && !swung && s.arrival.remaining < .12) {
        p.buttons[0] = 1; swung = true; totals.swings++; totals.aimedSwings++;
      } else if (fixed !== undefined) {
        if (!plan) {
          const arrival = s.arrival.at, speed = 12, duration = 3.75 / speed;
          const path = physicalSwing({side: s.feedSide, hand, speed, arrival});
          // Rotate the complete fixture path so its resting face aims at the chosen target. A
          // backhand rests with the phone turned over, so it stays on the backhand side. Device-frame gyro and acceleration stay intact.
          const rest = s.feedSide === 'backhand' ? multiplyQuaternion(p.motion.orientation, [0, 1, 0, 0]) : p.motion.orientation;
          const correction = multiplyQuaternion(rest, inverse(path(0).motion.orientation));
          plan = {arrival, duration, path, correction};
        }
        const start = plan.arrival - plan.duration / 2, end = plan.arrival + plan.duration / 2;
        if (s.time >= start && s.time <= end) {
          p = plan.path(s.time);
          p.motion.orientation = multiplyQuaternion(plan.correction, p.motion.orientation);
          if (!swung) {swung = true; totals.swings++; totals.aimedSwings++;}
        }
      }
    }
    racket.step(game, {p}, 1 / hz);
    if (s.hitId !== lastHit) {
      lastHit = s.hitId; totals.hits++; totals.blocks += s.lastHit.shot === 'Block' ? 1 : 0;
      targetAtHit = target;
      validateInstruments(racket.view(game,'p').instruments);
    }
    if (s.wallHit && s.wallHit.at !== lastWall) {
      lastWall = s.wallHit.at; totals.wallHits++;
      totals.targets += s.wallHit.target >= 0 ? 1 : 0;
      totals.litTargets += s.wallHit.lit ? 1 : 0;
      totals.bullseyes += s.wallHit.bull ? 1 : 0;
      if (s.wallHit.target === targetAtHit && s.lastHit.shot !== 'Block') totals.aimedTargetHits++;
      validateInstruments(racket.view(game,'p').instruments);
    }
    if (s.outcome && s.outcome.at !== lastOutcome) {
      lastOutcome = s.outcome.at; totals.faults[s.outcome.kind]++; totals.rallies.push(s.outcome.rally);
    }
    onFrame?.(game, totals);
    // Feedback normally drains through connect(); a pure simulation has no host.
    if (game.secret.feedback) game.secret.feedback.length = 0;
  }
  totals.openRally = game.public.rally;
  totals.pendingShot = game.public.ball?.phase === 'outgoing' ? 1 : 0;
  totals.score = game.public.score; totals.best = game.public.best;
  totals.targetRate = totals.aimedSwings ? totals.aimedTargetHits / totals.aimedSwings : null;
  return totals;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const results = SEASON_PLAYERS.map(player => playSeason(player));
  const report = {fixture: 'tests/racket-hand-fixture.mjs: physicalSwing (synthetic)', results};
  if (process.env.RACKET_SEASON_OUTPUT) await writeFile(process.env.RACKET_SEASON_OUTPUT, JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify(report, null, 2));
  if (results.some(r => Object.values(r.faults).some(n => n) || r.targetRate !== null && r.targetRate <= .85)) process.exitCode = 1;
}
