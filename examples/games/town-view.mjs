// How Run and Gun Demo's view follows the phone, between the phone's samples. Phones on Wi-Fi
// (and relays) deliver their samples late and in bursts: drawn from whatever had arrived, the view
// stood still and then jumped. Here the pose is drawn a little in the past, as far as the newest
// sample has lately been late (up to 40 ms), so that there are samples on both sides of it and the
// view moves smoothly between them; past the newest sample (a longer gap) it is carried on by how
// fast the phone was turning, for at most 50 ms, so a stop is not overshot. Measured in the game on
// simulated routes (tests/run-and-gun.test.mjs): with Wi-Fi bursts every 60 ms the view is about
// seven times smoother than before, steady Wi-Fi 6 ms quicker, and a quick stop overshoots by under
// half a degree.
import {multiplyQuaternion} from '../../src/remote.mjs';
import {poseAt} from './racket-contact.mjs';

const conjugate = ([x, y, z, w]) => [-x, -y, -z, w];

/**
 * How fast the phone is turning, from its newest samples ({t, q}, oldest first, on one clock):
 * the rotation over about the last `span` seconds, as an axis times radians a second (the same
 * frame as the samples' quaternions; turn() applies it). [0, 0, 0] without two samples within
 * 120 ms of each other (a rate over a longer pause says nothing about now); at most 12 radians a
 * second (a jump between two close samples is not a turn).
 */
export function turningOf(samples, span = .03) {
  const newest = samples.at(-1);
  if (!newest || samples.length < 2) return [0, 0, 0];
  let from = samples[samples.length - 2];
  for (let i = samples.length - 2; i >= 0; i--) {from = samples[i]; if (newest.t - samples[i].t >= span) break;}
  const dt = newest.t - from.t;
  if (!(dt > 1e-4) || dt > .12) return [0, 0, 0];
  let d = multiplyQuaternion(newest.q, conjugate(from.q));
  if (d[3] < 0) d = d.map(v => -v);
  const s = Math.hypot(d[0], d[1], d[2]);
  if (s < 1e-9) return [0, 0, 0];
  const rate = Math.min(12, 2 * Math.atan2(s, d[3]) / dt);
  return [d[0] / s * rate, d[1] / s * rate, d[2] / s * rate];
}
// A short estimate is useful only on a clearly slowing turn. Keep the longer
// estimate for slow, noisy or sparse motion. Never carry a reversal past a stop.
export function predictionRate(samples) {
  const mean = turningOf(samples);
  if (samples.length < 4 || Math.hypot(...mean) < .12) return mean;
  const dt = samples.at(-1).t - samples.at(-2).t;
  if (dt < .006 || dt > .022) return mean;
  const recent = turningOf(samples,.006);
  const earlier = turningOf(samples.slice(-3,-1),.006);
  const speed = Math.hypot(...recent);
  if (speed >= Math.hypot(...earlier) || speed >= Math.hypot(...mean)) return mean;
  const dot = mean.reduce((n,v,i)=>n+v*recent[i],0);
  // Project some of the measured braking into the gap, never past zero.
  const gain = speed > .001 ? Math.max(0, 1 - .6*(Math.hypot(...earlier)/speed-1)) : 0;
  return dot > 0 ? recent.map(n=>n*gain) : [0,0,0];
}

/** `q` turned on by `omega` (axis times radians a second, from turningOf) for `seconds`. */
export function turn(q, omega, seconds) {
  const rate = Math.hypot(...omega), angle = rate * seconds;
  if (!(angle > 1e-9)) return q;
  const h = Math.sin(angle / 2) / rate;
  return multiplyQuaternion([omega[0] * h, omega[1] * h, omega[2] * h, Math.cos(angle / 2)], q);
}

/**
 * The phone's pose to aim and draw with at game time `time`, from its samples ({t, q} on the
 * game's clock, oldest first). `state` is kept between calls (pass the same object each step) and
 * `dt` is the time since the previous call. Returns {q, omega} or null without samples.
 * `cap`: the most the pose is drawn in the past; `most`: the most it is carried on past the newest.
 * Past the newest sample the pose is carried on while the gap is short (a burst on its way) and
 * comes back to the newest sample as the gap grows to twice `most` (the hand has stopped, or the
 * link has paused), so a pause never leaves the view beyond where the phone last was.
 */
export function followPose(samples, time, state, dt, {cap = .04, most = .05} = {}) {
  const newest = samples.at(-1);
  if (!newest) return null;
  // How late the newest sample has been lately: the latest it was, fading over a second and a half.
  const stale = Math.max(0, time - newest.t), step = Math.max(0, Math.min(.25, dt || 0));
  state.need = Math.max(stale, (state.need ?? stale) * Math.exp(-step / 1.5));
  // Draw that far back (plus 6 ms), up to `cap`: quickly further back when samples come later,
  // slowly forward again when they come sooner, so the view never jumps in time.
  const want = Math.min(cap, state.need + .006);
  state.delay = state.delay == null ? want : state.delay + (want - state.delay) * (1 - Math.exp(-step / (want > state.delay ? .02 : .5)));
  const back = time - state.delay, omega = predictionRate(samples);
  if (back <= newest.t) {const pose = poseAt(samples, back); return pose && {q: pose.q, omega: pose.omega || omega};}
  const gap = back - newest.t, carry = gap <= most ? gap : Math.max(0, 2 * most - gap);
  return {q: turn(newest.q, omega, carry), omega: carry > 0 ? omega : [0, 0, 0]};
}
