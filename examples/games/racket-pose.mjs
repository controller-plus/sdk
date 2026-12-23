import {multiplyQuaternion, rotateVector, createRemoteHand, updateRemoteHand} from '../../src/remote.mjs';

// Device +Y runs from the hand to the head; device +Z is the strings' face.
// The Remote already centres heading. Only change world axes: (x,y,z) -> (x,z,-y).
const WORLD_TO_SCENE = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2];
export const GRIP_BASE = .475;
export const HEAD_HEIGHT = 1.38 + GRIP_BASE;
export const HEAD_LEVER = .42;
export const SCENE_SCALE = HEAD_HEIGHT / HEAD_LEVER;
export const HOLD_HINT = "Hold your phone like the racket's handle: top up, screen facing you. Face the TV and tap CENTER.";
export const HAND_HINT = 'The racket moves to the ball. Turn it to aim at a target on the wall and swing for power.';
const NEUTRAL_HAND = createRemoteHand().phone;
export function sceneHand(point, hand = 'right') {
  const neutral = hand === 'left' ? [-NEUTRAL_HAND[0], NEUTRAL_HAND[1], NEUTRAL_HAND[2]] : NEUTRAL_HAND;
  return [(point[0] - neutral[0]) * 4.2, .72 + (point[2] - neutral[2]) * 1.7, 3.45 - (point[1] - neutral[1]) * SCENE_SCALE];
}
export const sceneVelocity = v => [v[0], v[2], -v[1] || 0];
/** Repeatable contact zone for each named feed, independent of the player's last pose. */
export function feedPose(side, hand = 'right') {
  const sign = hand === 'right' ? 1 : -1, a = (side === 'forehand' ? -.35 : .5) * sign;
  const lean = [0, 0, Math.sin(a / 2), Math.cos(a / 2)];
  const q = multiplyQuaternion(lean, side === 'backhand' ? [0, 1, 0, 0] : [0, 0, 0, 1]);
  const orientation = multiplyQuaternion([Math.SQRT1_2, 0, 0, Math.SQRT1_2], q);
  const estimate = updateRemoteHand(createRemoteHand({hand}), {time: 0, input: {motion: {orientation, gyro: [0, 0, 0], accel: [0, 0, 0]}}});
  return {q, hand: sceneHand(estimate.phone, hand), estimate};
}
export function sceneOrientation(q) {
  const pose = multiplyQuaternion(WORLD_TO_SCENE, q), length = Math.hypot(...pose);
  return pose.map(v => v / length);
}
/** Lean left is positive; tilt toward the TV is positive; face 0 is toward you. */
export function handleAngles(q) {
  const top = rotateVector(q, [0, 1, 0]), face = rotateVector(q, [0, 0, 1]);
  const clamp = n => Math.max(-1, Math.min(1, n)), degrees = 180 / Math.PI;
  return [Math.asin(clamp(-top[0])) * degrees, Math.asin(clamp(-top[2])) * degrees, Math.atan2(Math.hypot(face[0], face[1]), face[2]) * degrees];
}
export function handleReadouts(q) {
  const [lean, tilt, face] = handleAngles(q), normal = rotateVector(q, [0, 0, 1]);
  const angle = n => Math.round(Math.abs(n));
  const direction = angle(face) === 0 ? 'You' : angle(face) === 180 ? 'TV' : Math.abs(normal[1]) > Math.abs(normal[0]) ? normal[1] > 0 ? 'Up' : 'Down' : normal[0] > 0 ? 'R' : 'L';
  return [angle(lean) + '°' + (angle(lean) ? lean > 0 ? ' L' : ' R' : ''),
    angle(tilt) + '°' + (angle(tilt) ? tilt > 0 ? ' TV' : ' You' : ''), `${angle(face)}° ${direction}`];
}
export function rawWristPosition(s, aim = s.aim) {
  if (s.motion?.receiving && s.hand) return s.drawPose?.hand || sceneHand(s.hand.phone, s.hand.hand);
  return [aim[0] * 2, .72 - aim[1] * 1.15, 3.45];
}
// Geometry samples include the hoop, throat and grip. Sliding the grip keeps the
// whole racket inside the court without changing the phone's orientation.
export const RACKET_POINTS=[[0,.002,0],[0,.85,0],...Array.from({length:32},(_,i)=>[Math.sin(i*Math.PI/16)*.56,HEAD_HEIGHT+Math.cos(i*Math.PI/16)*.71,0])];
export function wristPosition(s,aim=s.aim) {
  const q=s.drawPose?.q||s.orientation,offsets=RACKET_POINTS.map(p=>rotateVector(q,p));
  const raw=rawWristPosition(s,aim).map((v,i)=>v+(s.assistOffset?.[i]||0));
  const low=[-4.4,.12,-1.6],high=[4.4,5.8,5.3];
  return raw.map((v,i)=>Math.max(low[i]-Math.min(...offsets.map(p=>p[i])),Math.min(high[i]-Math.max(...offsets.map(p=>p[i])),v)));
}
export function headPosition(s) {
  const wrist = wristPosition(s), offset = rotateVector(s.drawPose?.q || s.orientation, [0, HEAD_HEIGHT, 0]);
  return {x: wrist[0] + offset[0], y: wrist[1] + offset[1], z: wrist[2] + offset[2]};
}

/**
 * What the start of a rally looks like to the player, one step at a time:
 * `motion` (tap MOTION; `waiting` once it is on but no reading has arrived), or `touch` where
 * motion was refused (`denied`) or does not exist, `pose` (hold the racket straight; `progress` 0..1 fills as the phone
 * comes within 12 degrees of upright and facing the TV), then `serve` (the ball machine counts
 * `in` seconds to the next ball on `side`). Null during play.
 */
export const SERVE_DELAY = 1.6, FIRST_FLIGHT = 1.9;
export function startStage(s) {
  if (s.paused) return null;
  if (s.mode === 'remote' && !s.ready) {
    const tilt = s.motion?.tilt;
    if (tilt === 'denied' || tilt === 'unavailable') return {stage: 'touch', denied: tilt === 'denied'};
    if (!s.motion?.receiving) return {stage: 'motion', waiting: tilt === 'on'};
    const off = Math.max(s.centre?.tiltOff ?? 180, Math.abs(s.centre?.headingOff ?? 180));
    return {stage: 'pose', progress: Math.max(0, Math.min(1, 1 - (off - 12) / 48))};
  }
  if (!s.ball && s.nextFeed > 0 && s.nextFeed <= SERVE_DELAY + 1e-9) return {stage: 'serve', side: s.nextSide, in: s.nextFeed, first: !!s.firstServe};
  return null;
}
