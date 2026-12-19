// Car Demo's optional lane gates. Between each ramp and the next boost pad stand two pairs of
// cones, one pair in each lane, so getting through both means switching lanes in a bend. The
// steering assist only keeps the lane the car is in (it pulls onto pads and ramps, never onto a
// gate), so every gate is the driver's own steering.
//
// Gates in a row build a chain: x1, x2, up to x5. Drifting through a gate doubles it, which is
// the risk: a slide is harder to aim. A gate missed on the road ends the chain and says so; the
// next gate starts a new one. Nothing else changes: driving anywhere else, backwards or off into
// the sand never costs anything, and the drive stays free roam (no timer, finish or result).
//
// Everything is a pure function of the road and the saved JSON state, like car-drive.mjs.
import {phoneCue} from './common.mjs';
import {FEATURES, ROAD, roadX, roadHeading, local, roadU} from './car-drive.mjs';
import {hash} from './demo-world.mjs';

export const GATES = Object.freeze({after: [205, 290], half: 2.1, posts: 2.45, chainMax: 5, points: 100});
const cache = new Map();
/** Gate j (0 or 1) after ramp k: where it stands and which lane it is in. `side` is the sign of the
 *  road offset u; seen from behind the car, negative u is the right-hand lane (the car starts there). */
export function gate(k, j) {
  const id = k * 2 + j;
  let found = cache.get(id);
  if (found) return found;
  const first = hash(k, 7, 11) > .5 ? 1 : -1, side = j ? -first : first, z = FEATURES.first + k * FEATURES.period + GATES.after[j];
  const u = side * ROAD.lane, h = roadHeading(z);
  found = {id, k, j, side, u, x: roadX(z) + u * Math.cos(h), z: z - u * Math.sin(h), heading: h, sin: Math.sin(h), cos: Math.cos(h)};
  if (cache.size > 64) cache.clear();
  cache.set(id, found);
  return found;
}
/** The gates around road distance z, in order along the road. */
export function gatesNear(z, before = 1, after = 2) {
  const k = Math.floor((z - FEATURES.first - GATES.after[1]) / FEATURES.period), list = [];
  for (let i = k - before; i <= k + after; i++) list.push(gate(i, 0), gate(i, 1));
  return list;
}
/** The first gate ahead of the car along the road, with its distance. */
export function nextGate(p) {
  for (const g of gatesNear(p.z, 0, 2)) {
    const [along] = local(g, p.x, p.z);
    if (along < 0) return {gate: g, distance: -along};
  }
  return null;
}
export const laneName = gt => gt.side < 0 ? 'RIGHT' : 'LEFT';
export const chainPoints = (chain, drift) => GATES.points * Math.min(GATES.chainMax, Math.max(1, chain)) * (drift ? 2 : 1);
export const initialGates = () => ({chain: 0, score: 0, best: 0, bestChain: 0, passed: 0, missed: 0, last: {id: 0, kind: null, time: -10, points: 0, chain: 0, lost: 0, gate: null}});

/** Checks the gates the car crossed in one physics step, from `from` = [x, z] to where it is now. */
export function gateStep(g, from) {
  const s = g.public, p = s.vehicle;
  p.gates ??= initialGates();
  const state = p.gates;
  for (const gt of gatesNear(p.z)) {
    const [a0, c0] = local(gt, from[0], from[1]), [a1, c1] = local(gt, p.x, p.z);
    // Only a forward crossing counts; reversing back through a gate is ignored.
    if (!(a0 < 0 && a1 >= 0)) continue;
    const t = a0 / (a0 - a1), across = c0 + (c1 - c0) * t;
    // `across` is measured from the gate's own centre, which already sits in its lane.
    const through = Math.abs(across) <= GATES.half;
    const onRoad = Math.abs(roadU(p.x, p.z)) <= ROAD.shoulder + 2;
    if (through) {
      const drift = !!p.drifting;
      state.chain++; state.passed++;
      const points = chainPoints(state.chain, drift);
      state.score += points; state.best = Math.max(state.best, state.score); state.bestChain = Math.max(state.bestChain, state.chain);
      state.last = {id: state.last.id + 1, kind: drift ? 'drift' : 'gate', time: round(s.time), points, chain: Math.min(GATES.chainMax, state.chain), lost: 0, gate: gt.id};
      phoneCue(g, p.id, 'game.pickup', {low: .25, high: .5 + Math.min(.3, state.chain * .06), durationMs: 90});
    } else if (onRoad || state.chain > 0) {
      // A gate passed by on the road ends the chain. Out in the sand with no chain going,
      // the driver is exploring, not playing the gates: nothing is said.
      const lost = state.chain;
      state.chain = 0; state.missed++;
      state.last = {id: state.last.id + 1, kind: 'miss', time: round(s.time), points: 0, chain: 0, lost, gate: gt.id};
      if (lost > 0) phoneCue(g, p.id, 'game.warning', {low: .2, high: 0, durationMs: 80});
    }
  }
}
const round = n => Math.round(n * 1000) / 1000;

/** Words for the gates: the TV line and the LCD line. `keys` names the steering the way the player's controller does. */
export function gateWords(p, time) {
  const state = p.gates;
  if (!state) return null;
  const last = state.last, age = time - last.time;
  if (last.kind && age >= 0 && age < 1.6) {
    if (last.kind === 'miss') return last.lost > 0 ? {kind: 'miss', text: `GATE MISSED · CHAIN x${Math.min(GATES.chainMax, last.lost)} OVER`, lcd: 'GATE MISSED', at: last.time} : null;
    const word = last.kind === 'drift' ? 'DRIFT GATE' : 'GATE';
    return {kind: last.kind, text: `${word} x${last.chain}  +${last.points}`, lcd: `${word} X${last.chain} +${last.points}`.slice(0, 20), at: last.time};
  }
  return null;
}
/** The next gate as a short instruction, when one is coming up on the road ahead. */
export function gateAhead(p) {
  if (!p.started || p.speed < 3 || Math.abs(roadU(p.x, p.z)) > ROAD.shoulder + 6) return null;
  const next = nextGate(p);
  if (!next || next.distance > 260) return null;
  if (Math.cos(p.yaw + (p.drift || 0) - roadHeading(p.z)) < .5) return null;
  const lane = laneName(next.gate), metres = Math.max(0, Math.round(next.distance / 10) * 10);
  const chain = p.gates?.chain || 0, worth = chainPoints(chain + 1, false);
  return {lane, metres, worth, chain: Math.min(GATES.chainMax, chain), gate: next.gate,
    lcd: `GATE ${lane} ${metres}M`, tv: `Next gate: ${lane.toLowerCase()} lane · ${metres} m · +${worth}`, inLane: Math.abs(roadU(p.x, p.z) - next.gate.u) <= GATES.half};
}
