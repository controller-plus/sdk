// Car Demo's drive: a winding two-lane desert road with boost pads and jump ramps, dunes,
// cacti and rocks, and the arcade physics that runs on it. Everything is a pure function of the
// seed and the saved JSON state, so a trip resumes exactly. car-demo.mjs steps it and
// car-scene.mjs draws the same ground, so the wheels touch what the player sees.
//
// The ground is laid out in road space: u is the distance across the road from its centre line,
// z runs along it. Terrain columns sit at fixed u, so the road edges are real mesh edges: the road
// is flat, sharp and never fights the sand for depth.
import {clamp, phoneCue} from './common.mjs';
import {hash} from './demo-world.mjs';
import {approach, wrap} from './demo-common.mjs';
import {closeMenu} from './pause-menu.mjs';

export const CHUNK = 240, RADIUS = 3, ROWS = 20, ROW = CHUNK / ROWS;
export const ROAD = Object.freeze({half: 6.2, shoulder: 7.6, lane: 2.9});
const UNIFORM = Array.from({length: ROWS + 1}, (_, i) => -CHUNK / 2 + i * ROW);
const CENTRE = [...UNIFORM.filter(u => Math.abs(u) >= 24), -16, -10.4, -ROAD.shoulder, -ROAD.half, ROAD.half, ROAD.shoulder, 10.4, 16].sort((a, b) => a - b);
const SHIFTED = new Map();
/** Terrain columns (road-space u) of chunk column cu. The centre chunk adds the road edges. */
export function columns(cu) {
  if (cu === 0) return CENTRE;
  let list = SHIFTED.get(cu);
  if (!list) {
    list = UNIFORM.map(u => u + cu * CHUNK);
    if (SHIFTED.size > 64) SHIFTED.clear();
    SHIFTED.set(cu, list);
  }
  return list;
}
const smooth = (a, b, x) => {const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t);};
const bends = z => 46 * Math.sin(z / 260) + 24 * Math.sin(z / 123 + 1.3) + 9 * Math.sin(z / 57);
/** Road centre line. Straight at the start, so the first boost pad and ramp are dead ahead. */
export const roadX = z => bends(z) * smooth(250, 650, Math.abs(z));
export const roadHeading = z => Math.atan(roadX(z + .5) - roadX(z - .5));
export const roadY = z => 3.2 * Math.sin(z / 260) + 1.1 * Math.sin(z / 90 + .4);

/** Height of the ground mesh's vertex function at road-space (u, z). */
export function groundAt(u, z, seed = 1) {
  const d = Math.abs(u), base = roadY(z);
  if (d <= ROAD.shoulder) return base;
  const x = u + roadX(z), phase = (seed >>> 0) % 1000 * .013;
  const dunes = 5.5 + 6 * Math.sin(x / 41 + phase) * Math.cos(z / 67) + 3 * Math.sin(x / 18 + z / 53) + 1.5 * Math.cos(z / 29 - x / 31);
  return base + dunes * smooth(ROAD.shoulder, ROAD.shoulder + 26, d);
}
/** The road-space u of world point (x, z), measured the way the mesh triangles are laid. */
export function roadU(x, z) {
  const j = Math.floor(z / ROW), t = z / ROW - j, c0 = roadX(j * ROW), c1 = roadX((j + 1) * ROW);
  return x - (c0 + (c1 - c0) * t);
}
/** Height of the drawn ground (terrain and road) at world (x, z): the mesh's own triangles. */
export function surfaceAt(x, z, seed = 1) {
  const j = Math.floor(z / ROW), t = z / ROW - j, z0 = j * ROW, z1 = z0 + ROW;
  const c0 = roadX(z0), u = x - (c0 + (roadX(z1) - c0) * t);
  const cols = columns(Math.round(u / CHUNK));
  let lo = 0, hi = cols.length - 1;
  if (u <= cols[0]) hi = 1;
  else if (u >= cols[hi]) lo = hi - 1;
  else while (hi - lo > 1) {const mid = (lo + hi) >> 1; if (cols[mid] <= u) lo = mid; else hi = mid;}
  const s = clamp((u - cols[lo]) / (cols[hi] - cols[lo]), 0, 1);
  const h = (k, row) => Math.fround(groundAt(cols[k], row, seed));
  if (s + t <= 1) {const a = h(lo, z0); return a + s * (h(hi, z0) - a) + t * (h(lo, z1) - a);}
  const b = h(hi, z1); return b + (1 - s) * (h(lo, z1) - b) + (1 - t) * (h(hi, z0) - b);
}

// Features repeat every 400 m of road: a boost pad, then a jump ramp 120 m later.
export const FEATURES = Object.freeze({first: 110, period: 400, rampAfter: 120,
  pad: Object.freeze({length: 6, half: 1.9}), ramp: Object.freeze({length: 12, height: 1.9, half: 3.4})});
const featureCache = new Map();
/** Pad and ramp k. Pads alternate lanes, starting in the lane the car starts in. */
export function feature(k) {
  let f = featureCache.get(k);
  if (f) return f;
  const anchor = (z, u) => {const h = roadHeading(z); return {x: roadX(z) + u * Math.cos(h), z: z - u * Math.sin(h), u, heading: h, sin: Math.sin(h), cos: Math.cos(h)};};
  const z = FEATURES.first + k * FEATURES.period, lane = (k % 2 + 2) % 2 ? ROAD.lane : -ROAD.lane;
  f = {k, pad: {...anchor(z, lane), kind: 'pad', ...FEATURES.pad}, ramp: {...anchor(z + FEATURES.rampAfter, 0), kind: 'ramp', ...FEATURES.ramp}};
  if (featureCache.size > 64) featureCache.clear();
  featureCache.set(k, f);
  return f;
}
/** A world point in a feature's frame: along the road from its start, and across it. */
export function local(f, x, z) {
  const dx = x - f.x, dz = z - f.z;
  return [dx * f.sin + dz * f.cos, dx * f.cos - dz * f.sin];
}
export function rampHeight(r, x, z) {
  const [along, across] = local(r, x, z);
  if (along < 0 || along > r.length || Math.abs(across) > r.half) return 0;
  return r.height * (along / r.length) ** 2 * smooth(r.half, r.half - .5, Math.abs(across));
}
export const featuresNear = z => {const k = Math.round((z - FEATURES.first) / FEATURES.period); return [feature(k - 1), feature(k), feature(k + 1)];};
/** Height the wheels ride on: the drawn ground plus any ramp. */
export function driveHeight(x, z, seed) {
  let y = surfaceAt(x, z, seed);
  for (const f of featuresNear(z)) y += rampHeight(f.ramp, x, z);
  return y;
}

// Cacti and rocks, placed per chunk in road space so they stay clear of the road.
export function chunkObjects(cu, cz, seed) {
  const list = [];
  for (let i = 0; i < 16; i++) {
    const u = (cu - .5 + hash(cu * 31 + i, cz, seed)) * CHUNK, z = (cz + hash(cu, cz * 31 + i, seed + 1)) * CHUNK;
    const rock = hash(cu - i, cz + i, seed + 3) >= .62;
    if (Math.abs(u) < (rock ? 17 : 13)) continue;
    const x = u + roadX(z), scale = .7 + hash(cu + i, cz - i, seed + 2) * 1.5;
    const large = rock && hash(Math.floor(x), Math.floor(z), seed) > .91 && Math.abs(u) > 55;
    list.push({key: `${cu}/${cz}/${i}`, x, z, y: surfaceAt(x, z, seed), u, scale, type: rock ? 'rock' : 'cactus', large, angle: hash(cu, cz + i, seed + 4) * Math.PI * 2});
  }
  return list;
}
/** A rock's ellipsoid, shared by the renderer and the collisions. */
export function rockShape(o) {
  return {center: [o.x, o.y + (o.large ? 8 : 1) * o.scale, o.z], axes: [o.large ? 16 : 1.6, o.large ? 12 : 1.1, o.large ? 14 : 1.8].map(v => v * o.scale), rotation: [.1, o.angle, .12]};
}
/** A cactus: trunk height and the two arms. */
export const cactusShape = o => ({height: 3.6 * o.scale, radius: .3 * o.scale});

const worlds = new WeakMap();
/** How much the collision cache holds right now (nine chunks at most). */
export const collisionStats = g => {const w = worlds.get(g); return w ? {chunks: w.chunks.size, objects: w.objects.length} : null;};
function solids(g) {
  const p = g.public.vehicle, seed = g.public.seed, cu = Math.round(roadU(p.x, p.z) / CHUNK), cz = Math.floor(p.z / CHUNK), key = `${seed}/${cu}/${cz}`;
  let w = worlds.get(g);
  if (w?.key === key) return w;
  const chunks = new Map();
  for (let z = cz - 1; z <= cz + 1; z++) for (let u = cu - 1; u <= cu + 1; u++) {
    const id = `${u}/${z}`;
    chunks.set(id, w?.seed === seed && w.chunks.get(id) || chunkObjects(u, z, seed).map(o => {
      if (o.type === 'rock') {const shape = rockShape(o); return {...o, reach: Math.max(...shape.axes) + 4, parts: [{...shape, q: eulerQuaternion(shape.rotation)}]};}
      const {height, radius} = cactusShape(o);
      return {...o, reach: 1.5 * o.scale + 4, parts: [{a: [o.x, o.y, o.z], b: [o.x, o.y + height, o.z], radius}]};
    }));
  }
  w = {key, seed, chunks, objects: [...chunks.values()].flat()};
  worlds.set(g, w);
  return w;
}
function eulerQuaternion([x, y, z]) {
  const a = Math.cos(x / 2), b = Math.cos(y / 2), c = Math.cos(z / 2), d = Math.sin(x / 2), e = Math.sin(y / 2), f = Math.sin(z / 2);
  return [d * b * c + a * e * f, a * e * c - d * b * f, a * b * f + d * e * c, a * b * c - d * e * f];
}
function rotate([a, b, c, d], [x, y, z]) {
  const tx = 2 * (b * z - c * y), ty = 2 * (c * x - a * z), tz = 2 * (a * y - b * x);
  return [x + d * tx + b * tz - c * ty, y + d * ty + c * tx - a * tz, z + d * tz + a * ty - b * tx];
}
function solidHit(point, radius, part) {
  if (part.a) {
    const ab = part.b.map((v, i) => v - part.a[i]), ap = point.map((v, i) => v - part.a[i]);
    const t = clamp(ap.reduce((s, v, i) => s + v * ab[i], 0) / ab.reduce((s, v) => s + v * v, 0), 0, 1);
    const delta = ap.map((v, i) => v - ab[i] * t), length = Math.hypot(...delta), depth = part.radius + radius - length;
    return depth > 0 ? {normal: length > 1e-7 ? delta.map(v => v / length) : [0, 0, -1], depth} : null;
  }
  const localPoint = rotate([-part.q[0], -part.q[1], -part.q[2], part.q[3]], point.map((v, i) => v - part.center[i]));
  const axes = part.axes.map(v => v + radius), length = Math.hypot(...localPoint.map((v, i) => v / axes[i]));
  if (length >= 1) return null;
  if (length < 1e-7) return {normal: [0, 0, -1], depth: Math.min(...axes)};
  const gradient = localPoint.map((v, i) => v / (axes[i] * axes[i])), norm = Math.hypot(...gradient);
  return {normal: rotate(part.q, gradient.map(v => v / norm)), depth: Math.min(4, (1 - length) * length / norm)};
}

// ---------------------------------------------------------------------------------------------
// The car.
export const PHYSICS = Object.freeze({gravity: 20, top: 56, nitroTop: 68, padTop: 76, sandTop: 32, reverseTop: 9,
  accel: 15, brake: 32, grip: 24, sandGrip: 15, padTime: 1.4, nitroSeconds: 2.6, nitroNeeds: .1, gears: [0, 11, 20, 30, 41, 53]});
/** Held against a rock or a cactus this long, the car goes back on the road by itself. */
const STUCK = 3;
export function initialCar(seed) {
  const z = 0, x = roadX(z) - ROAD.lane;
  return {x, z, y: driveHeight(x, z, seed), vy: 0, yaw: roadHeading(z), drift: 0, pitch: 0, roll: 0, speed: 0, steer: 0, gas: 0, brake: 0,
    gear: 1, rpm: .12, shiftId: 0, shiftAt: -10, shiftCut: 0, manual: 0, boost: false, boosting: false, nitro: 1, padTime: 0,
    slip: 0, drifting: false, driftTime: 0, airborne: false, air: 0, offroad: false, dust: 0, suspension: 0, bump: 0, bumpAt: -10, wheelSpin: 0,
    collisionVelocity: [0, 0, 0], reverseHold: 0, started: false, driven: 0, stuck: 0, offFor: 0, nitroIdle: 0,
    lastAir: {id: 0, air: 0, time: -10}, lastPad: {id: 0, time: -10}, lastDrift: {id: 0, time: -10, length: 0},
    lastSmash: {id: 0, time: -10}, lastReset: {id: 0, time: -10}, smashed: [], offCentre: 0};
}
const remember = (list, value, max = 4) => {list.push(value); if (list.length > max) list.splice(0, list.length - max);};

/** Puts the car back on the road where it is, facing along the road the way it was going. */
export function backOnRoad(g) {
  const s = g.public, p = s.vehicle, u = clamp(roadU(p.x, p.z), -ROAD.lane, ROAD.lane);
  const forward = Math.cos(p.yaw - roadHeading(p.z)) >= 0;
  // Measured from the drawn road (straight between mesh rows), the way roadU() measures it.
  p.x += u - roadU(p.x, p.z); p.y = driveHeight(p.x, p.z, s.seed); p.vy = 0; p.yaw = wrap(roadHeading(p.z) + (forward ? 0 : Math.PI));
  p.drift = 0; p.speed = 0; p.airborne = false; p.air = 0; p.collisionVelocity = [0, 0, 0]; p.drifting = false; p.driftTime = 0;
  p.lastReset = {id: p.lastReset.id + 1, time: s.time};
  phoneCue(g, p.id, 'ui.confirm', {low: .15, high: .1, durationMs: 60});
}

/** One fixed physics step. ctl: {x, gas, brake, boost, drift, gearUp, gearDown}. */
export function drive(g, ctl, h) {
  const s = g.public, p = s.vehicle, P = PHYSICS, seed = s.seed, time = s.time;
  const u = roadU(p.x, p.z), offroad = Math.abs(u) > ROAD.shoulder + .6;
  // Short hops over bumps keep the car's handling; only a real jump counts as flying.
  const flying = p.airborne && p.air > .12;
  p.offroad = offroad && !flying;
  // Gears: automatic, and the paddles shift by hand. The box takes over again after 2.5 s.
  const forwardSpeed = Math.max(0, p.speed), gears = P.gears;
  p.manual = Math.max(0, p.manual - h); p.shiftCut = Math.max(0, p.shiftCut - h);
  const shift = to => {if (to === p.gear) return; p.gear = to; p.shiftId++; p.shiftAt = time; p.shiftCut = .12;
    phoneCue(g, p.id, null, {low: .12, high: .1, durationMs: 45});};
  if (ctl.gearUp && p.gear < 5) {shift(p.gear + 1); p.manual = 2.5;}
  if (ctl.gearDown && p.gear > 1 && forwardSpeed < gears[p.gear - 1] * 1.04) {shift(p.gear - 1); p.manual = 2.5;}
  if (p.manual <= 0 || forwardSpeed > gears[p.gear] * 1.02) {
    if (p.gear < 5 && forwardSpeed > gears[p.gear] * .96) shift(p.gear + 1);
    else if (p.gear > 1 && forwardSpeed < gears[p.gear - 1] * .72) shift(p.gear - 1);
  }
  // Pedals, nitro and pads.
  p.gas = ctl.gas; p.brake = ctl.brake;
  if (ctl.gas > .1) p.started = true;
  p.padTime = Math.max(0, p.padTime - h);
  // The nitro starts from a tenth of a tank, the mark on the phone's BOOST key, and then burns to the end.
  p.boosting = ctl.boost && (p.boosting ? p.nitro > 0 : p.nitro >= P.nitroNeeds) && p.speed >= 0 && ctl.brake < .1;
  if (p.boosting) {p.nitro = Math.max(0, p.nitro - h / P.nitroSeconds); p.nitroIdle = 0;}
  else {p.nitro = Math.min(1, p.nitro + h * .03); p.nitroIdle += p.nitro >= 1 ? h : 0;}
  p.boost = p.boosting || p.padTime > 0;
  const gas = p.boost ? Math.max(ctl.gas, 1) : ctl.gas;
  const top = (offroad ? P.sandTop : p.padTime > 0 ? P.padTop : p.boosting ? P.nitroTop : P.top) * (p.shiftCut > 0 ? .985 : 1);
  if (!p.airborne) {
    if (p.speed >= 0) {
      // BRAKE always wins: with it pressed, neither the engine, a pad nor the nitro pulls.
      const engine = ctl.brake > .1 ? 0 : 1;
      const pull = engine * (P.accel * gas * Math.max(0, 1 - (p.speed / top) ** 2) * (p.shiftCut > 0 ? .4 : 1) + (p.padTime > 0 ? 16 : p.boosting ? 9 : 0) * (p.speed < top ? 1 : 0));
      p.speed += pull * h;
      p.speed -= (.6 + (offroad ? .0045 : .0011) * p.speed * p.speed + (offroad ? 1.6 : 0)) * h;
      if (p.speed > top && !p.boost) p.speed = approach(p.speed, top, 1.2, h);
      if (ctl.brake > .05 && p.speed > .3) p.speed = Math.max(0, p.speed - P.brake * ctl.brake * h);
      if (p.speed < .3 && ctl.brake > .5 && ctl.gas < .1) {p.reverseHold += h; if (p.reverseHold > .25) p.speed = -.31;}
      else if (p.speed < .3 && ctl.gas < .05) {p.speed = approach(p.speed, 0, 6, h); if (p.speed < .05) p.speed = 0;}
      if (ctl.brake <= .5) p.reverseHold = 0;
    } else {
      // Reverse: BRAKE backs up, GAS stops the reverse.
      if (ctl.brake > .5 && ctl.gas < .1) p.speed = Math.max(-P.reverseTop, p.speed - 7 * ctl.brake * h);
      else p.speed = Math.min(0, p.speed + (ctl.gas > .1 ? 24 : 8) * h);
    }
  }
  // Steering: gentle near the centre, slower at speed, and the car helps keep to the road.
  const raw = clamp(ctl.x, -1, 1);
  p.steer = approach(p.steer, raw, 10, h);
  const v = Math.abs(p.speed), dir = p.speed < 0 ? -1 : 1, shaped = Math.sign(p.steer) * Math.abs(p.steer) ** 1.3;
  let yawRate = -shaped * 1.55 * clamp(v / 9, 0, 1) / (1 + v / 40) * dir;
  const handbrake = ctl.drift && v > 12 && !flying;
  if (handbrake) yawRate *= 1.3;
  const travel = p.yaw + p.drift;
  // The assist works only while the player leaves the wheel near the centre. It also steers a
  // jump toward the road and brings a car that drifted a little way off back to it.
  if (v > 6 && p.speed > 0) {
    const hands = 1 - clamp(Math.abs(raw) / .45, 0, 1);
    if (hands > 0 && Math.abs(u) < 30) {
      const along = Math.cos(travel - roadHeading(p.z)) >= 0 ? 1 : -1;
      let target = clamp(u, -(ROAD.half - 1.7), ROAD.half - 1.7);
      // Pads and ramps just ahead pull the aim onto them.
      for (const f of featuresNear(p.z)) for (const item of [f.pad, f.ramp]) {
        const ahead = (item.z - p.z) * along;
        if (ahead > 4 && ahead < 55 && Math.abs(item.u - u) < 4.2) target = item.u;
      }
      const za = p.z + along * 18, xa = roadX(za) + target;
      const aim = Math.atan2(xa - p.x, za - p.z), error = wrap(aim - travel);
      yawRate += clamp(error * 1.8, -.4, .4) * hands * clamp(v / 15, 0, 1) * (Math.abs(u) > ROAD.shoulder + 1.5 ? .6 : 1) * (flying ? 1 / .3 : 1);
    }
  }
  if (flying) yawRate *= .3;
  // Grip: past it the car slides. Sliding fills nitro; the slide never turns into a spin.
  const demand = Math.abs(p.speed * yawRate), grip = (offroad ? P.sandGrip : P.grip) * (handbrake ? .5 : 1);
  let slide = demand > grip ? clamp((demand - grip) / grip * .7, 0, .5) : 0;
  if (handbrake) slide = Math.max(slide, .3 * Math.abs(p.steer));
  if (flying || v < 8) slide = 0;
  p.drift = approach(p.drift, slide * -Math.sign(yawRate || 1), slide > Math.abs(p.drift) ? 3.5 : 2.2, h);
  p.yaw = wrap(p.yaw + yawRate * h);
  if (!flying && Math.abs(p.drift) > .02) p.speed -= Math.sign(p.speed) * Math.abs(p.drift) * (handbrake ? 7 : 4) * h;
  const drifting = Math.abs(p.drift) > .14 && v > 12 && !flying;
  p.slip = clamp(Math.abs(p.drift) / .45, 0, 1);
  if (drifting) {
    p.driftTime += h; p.nitro = Math.min(1, p.nitro + h * .3);
    if (Math.floor(p.driftTime / .3) !== Math.floor((p.driftTime - h) / .3)) phoneCue(g, p.id, null, {low: .14, high: .2, durationMs: 60});
  } else if (p.drifting && p.driftTime > .9) {
    p.lastDrift = {id: p.lastDrift.id + 1, time, length: Math.round(p.driftTime * 10) / 10};
    phoneCue(g, p.id, 'game.charge', {low: .2, high: .25, durationMs: 120});
  }
  if (!drifting) p.driftTime = 0;
  p.drifting = drifting;
  // Move, then settle on the ground or fly.
  const heading = p.yaw + p.drift, push = p.collisionVelocity, decay = Math.exp(-7 * h);
  push[0] *= decay; push[2] *= decay;
  const vx = Math.sin(heading) * p.speed + push[0], vz = Math.cos(heading) * p.speed + push[2];
  p.x += vx * h; p.z += vz * h;
  const ground = driveHeight(p.x, p.z, seed), predicted = p.y + p.vy * h - P.gravity * h * h / 2;
  if (!p.airborne && ground < predicted - .01 && Math.abs(p.speed) > 4) {
    p.airborne = true; p.air = 0;
    if (p.vy > 4) phoneCue(g, p.id, 'game.jump', {low: .15, high: .3, durationMs: 90});
  }
  if (p.airborne) {
    p.vy -= P.gravity * h; p.y += p.vy * h; p.air += h;
    if (p.y <= ground) {
      const slope = (driveHeight(p.x + vx * .05, p.z + vz * .05, seed) - ground) / .05, impact = Math.max(0, slope - p.vy);
      p.y = ground; p.vy = slope; p.airborne = false;
      if (p.air > .6) {
        p.lastAir = {id: p.lastAir.id + 1, air: Math.round(p.air * 10) / 10, time};
        p.nitro = Math.min(1, p.nitro + p.air * .25);
      }
      if (impact > 5) {
        const strength = clamp(impact / 22, 0, 1);
        p.impact = {id: p.impact.id + 1, kind: 'land', strength, speed: impact, time};
        p.shake = Math.max(p.shake, strength * .8);
        phoneCue(g, p.id, impact > 9 ? 'game.hit' : null, {low: .25 + strength * .55, high: .2 + strength * .4, durationMs: Math.round(90 + strength * 150)});
      }
      p.air = 0;
    }
  } else {
    // A step up (the side of a ramp) lifts the car without throwing it into the air.
    p.vy = clamp((ground - p.y) / h, -30, Math.min(20, v * .45 + 1)); p.y = ground;
  }
  // Pads.
  if (!flying) for (const f of featuresNear(p.z)) {
    const [along, across] = local(f.pad, p.x, p.z);
    if (along >= 0 && along <= f.pad.length && Math.abs(across) <= f.pad.half && p.padTime < P.padTime - .3) {
      p.padTime = P.padTime; p.nitro = Math.min(1, p.nitro + .3);
      p.lastPad = {id: p.lastPad.id + 1, time};
      phoneCue(g, p.id, 'game.boost', {low: .45, high: .35, durationMs: 160});
    }
  }
  // Rocks stop the car. A cactus breaks when hit fast; slowly, it stops the car too.
  const w = solids(g), contacts = [];
  for (const offset of [-1.2, 1.2]) {
    let point = [p.x + Math.sin(p.yaw) * offset, p.y + 1, p.z + Math.cos(p.yaw) * offset];
    for (const o of w.objects) {
      if (Math.abs(point[0] - o.x) > o.reach || Math.abs(point[2] - o.z) > o.reach) continue;
      if (o.type === 'cactus' && p.smashed.some(c => c.key === o.key)) continue;
      for (const part of o.parts) {
        const hit = solidHit(point, 1, part);
        if (!hit) continue;
        if (o.type === 'cactus' && v > 9) {
          remember(p.smashed, {key: o.key, time, x: o.x, y: o.y, z: o.z, yaw: heading, speed: Math.round(v)}, 12);
          p.lastSmash = {id: p.lastSmash.id + 1, time}; p.speed *= .9; p.shake = Math.max(p.shake, .25);
          phoneCue(g, p.id, 'game.hit', {low: .35, high: .3, durationMs: 110});
          break;
        }
        const closing = Math.max(0, -(vx * hit.normal[0] + vz * hit.normal[2]));
        p.x += hit.normal[0] * (hit.depth + .001); p.z += hit.normal[2] * (hit.depth + .001);
        contacts.push({kind: o.type, speed: closing, normal: hit.normal});
        point = [p.x + Math.sin(p.yaw) * offset, p.y + 1, p.z + Math.cos(p.yaw) * offset];
      }
    }
  }
  if (contacts.length) {
    const hit = contacts.reduce((a, b) => b.speed > a.speed ? b : a), strength = clamp(hit.speed / 38, 0, 1);
    p.speed *= 1 - Math.min(.75, hit.speed / 50);
    p.collisionVelocity = [hit.normal[0] * hit.speed * .45, 0, hit.normal[2] * hit.speed * .45];
    p.contact = hit.kind;
    if (hit.speed > 3 && time - p.impact.time > .18) {
      p.impact = {id: p.impact.id + 1, kind: hit.kind, strength, speed: hit.speed, time};
      p.shake = Math.max(p.shake, strength);
      phoneCue(g, p.id, 'game.hit', {low: .38 + strength * .6, high: .3 + strength * .65, durationMs: Math.round(130 + strength * 160)});
    }
  }
  // How the body sits: pitch and roll from the ground, or the flight path in the air.
  if (p.airborne) {
    p.pitch = approach(p.pitch, clamp(Math.atan2(p.vy, Math.max(8, v)) * .7, -.5, .45), 3, h);
    p.roll = approach(p.roll, -p.steer * .12, 3, h);
  } else {
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw);
    const front = driveHeight(p.x + fx * 1.5, p.z + fz * 1.5, seed), back = driveHeight(p.x - fx * 1.5, p.z - fz * 1.5, seed);
    const right = driveHeight(p.x + fz, p.z - fx, seed), left = driveHeight(p.x - fz, p.z + fx, seed);
    p.pitch = approach(p.pitch, Math.atan2(front - back, 3), 10, h);
    p.roll = approach(p.roll, Math.atan2(left - right, 2) - p.steer * v * .0016 - p.drift * .25, 9, h);
  }
  const forward = Math.max(0, p.speed);
  p.rpm = clamp(Math.max(.12 + gas * .1, forward / gears[p.gear] * .95), 0, 1);
  p.wheelSpin = (p.wheelSpin + p.speed * h / .46) % (Math.PI * 2);
  const wave = Math.sin(p.x * .65 + p.z * .9) * Math.sin(p.z * .34);
  p.suspension = p.offroad ? wave * Math.min(.15, v * .006) : Math.sin(time * 7) * v * .0003;
  p.bump = p.offroad ? Math.abs(wave) * Math.min(1, v / 16) : 0;
  if (p.bump > .62 && time - p.bumpAt > .4) {p.bumpAt = time; phoneCue(g, p.id, null, {low: .18 + p.bump * .24, high: .12, durationMs: 70});}
  p.dust = approach(p.dust, p.airborne ? 0 : clamp(v / 25, 0, 1) * (offroad ? 1 : drifting ? .8 : p.boost ? .25 : .06), 5, h);
  // Hints need to know how the drive is going.
  if (p.started && v > 1) p.driven += h;
  // Stuck means that the engine pulls and nothing moves. With BRAKE down it does not pull.
  p.stuck = ctl.gas > .5 && ctl.brake <= .1 && v < 2 && !p.airborne ? p.stuck + h : 0;
  if (p.stuck > STUCK) {backOnRoad(g); p.stuck = 0;}
  p.offFor = offroad ? p.offFor + h : 0;
  p.offCentre = Math.abs(ctl.x) > .3 && v < 2 ? p.offCentre + h : 0;
}

// ---------------------------------------------------------------------------------------------
// The START menu: what is not needed while driving.
export const carMenu = p => [
  {id: 'resume', label: 'RESUME', help: 'Drive on.'},
  {id: 'reset', label: 'RESET CAR', help: 'Back on the road.'},
  {id: 'view', label: 'CHANGE VIEW', value: p.camera === 1 ? 'DRIVER' : 'BEHIND', help: 'Sit in the car, or look from behind.'},
];
export function chooseInCar(g, row, input) {
  const p = g.public.vehicle;
  if (row === 'view') {p.camera = (p.camera + 1) % 2; return;}
  closeMenu(p, input);
  if (row === 'reset') backOnRoad(g);
}

// ---------------------------------------------------------------------------------------------
// Words. Every key is named the way the player's own controller shows it.
export const KEYS = {
  wheel: {gas: 'GAS', brake: 'BRAKE', boost: 'BOOST', drift: 'DRIFT', pause: 'START'},
  gamepad: {gas: 'R2', brake: 'L2', boost: 'BOOST', drift: 'DRIFT', reset: 'RESET', pause: 'START', view: 'SELECT'},
  keyboard: {gas: '↑', brake: '↓', boost: 'Space', drift: 'X', reset: 'Y', pause: 'Enter', view: 'R'},
};
/** Where RESET is: a key of its own on a gamepad and a keyboard, a row of the START menu on a wheel. */
const resetWords = k => k.reset ? {tv: `press ${k.reset}`, lcd: `${k.reset.toUpperCase()} = BACK TO ROAD`} : {tv: `press ${k.pause}, then RESET CAR`, lcd: 'START: RESET CAR'};
/** The one line of help the TV shows, and its LCD form. Empty when the player needs none. */
export function guide(p, mode) {
  const k = KEYS[mode] || KEYS.wheel, lcd = text => text.slice(0, 20);
  if (!p.connected) return {tv: 'Reconnect your phone to keep driving.', lcd: 'RECONNECT TO DRIVE', tone: 'warn'};
  if (p.paused) return null; // the menu says it all
  // Give the player time to choose tilt or start driving by touch.
  if (mode === 'wheel' && !(p.motion.tilt === 'on' && p.motion.receiving) && p.driven < 12) {
    const tilt = p.motion.tilt;
    if (tilt === 'denied') return {tv: 'Motion is blocked: allow it in your browser, or drag the wheel to steer.', lcd: 'ALLOW MOTION', tone: 'warn'};
    if (tilt === 'unavailable') return {tv: 'This phone cannot tilt here. Drag the wheel to steer.', lcd: 'DRAG THE WHEEL', tone: 'warn'};
    if (tilt === 'on') return {tv: 'Tilt is on. Move your phone a little.', lcd: 'MOVE YOUR PHONE', tone: 'warn'};
    if (tilt === 'needs-permission') return {tv: 'Tap the wheel to allow tilt, or drag it to steer.', lcd: 'TAP THE WHEEL', tone: 'warn'};
    return {tv: 'Drag the wheel to steer, or turn on tilt in MENU.', lcd: 'DRAG THE WHEEL', tone: 'warn'};
  }
  if (!p.started) return {tv: mode === 'keyboard' ? 'Arrow keys drive: hold ↑ to go, ← → to steer.' : `Hold ${k.gas} to drive.`, lcd: lcd(`HOLD ${mode === 'keyboard' ? 'UP' : k.gas}`), tone: 'go'};
  if (p.stuck > 1.2) return {tv: `Stuck? Hold ${k.brake} to back up.`, lcd: lcd(`${mode === 'keyboard' ? 'DOWN' : k.brake} BACKS UP`)};
  if (mode === 'wheel' && p.offCentre > 2.5) return {tv: 'Wheel not straight? Hold the phone comfortably and tap CENTER.', lcd: 'TAP CENTER'};
  if (mode === 'wheel' && p.driven < 7) return {tv: 'Tilt the phone to steer. Tap CENTER if the wheel is not straight.', lcd: 'TILT TO STEER'};
  if (mode !== 'wheel' && p.driven < 5) return {tv: mode === 'keyboard' ? 'Arrow keys steer. Space fires the nitro.' : 'Left stick steers. BOOST fires the nitro.', lcd: mode === 'keyboard' ? 'ARROWS STEER' : 'STICK STEERS'};
  if (p.offFor > 4 && p.offFor < 10) return {tv: `Sand slows you down. To get back on the road, ${resetWords(k).tv}.`, lcd: lcd(resetWords(k).lcd)};
  if (p.nitroIdle > 10 && p.nitroIdle < 16 && p.speed > 25) return {tv: `Nitro is full. Hold ${k.boost}.`, lcd: lcd(`HOLD ${k.boost.toUpperCase()}`), tone: 'go'};
  return null;
}
/** Short words for the moments: the TV pops them up and the phone LCD shows them too. */
export function moment(p, time) {
  const recent = (e, seconds = 1.6) => e && time - e.time >= 0 && time - e.time < seconds;
  if (recent(p.lastReset, 1.2)) return {text: 'BACK ON THE ROAD', lcd: 'BACK ON THE ROAD', at: p.lastReset.time, kind: 'reset'};
  if (recent(p.lastAir, 1.8)) {const big = p.lastAir.air >= 1.2 ? 'BIG AIR' : 'AIR';
    return {text: `${big} ${p.lastAir.air.toFixed(1)} s`, lcd: `${big} ${p.lastAir.air.toFixed(1)}S`, at: p.lastAir.time, kind: 'air'};}
  if (recent(p.lastDrift, 1.6)) return {text: 'DRIFT · NITRO UP', lcd: 'DRIFT - NITRO UP', at: p.lastDrift.time, kind: 'drift'};
  if (recent(p.lastSmash, 1.2)) return {text: 'CACTUS SMASH', lcd: 'CACTUS SMASH', at: p.lastSmash.time, kind: 'smash'};
  if (recent(p.lastPad, 1.4)) return {text: 'BOOST PAD', lcd: 'BOOST PAD', at: p.lastPad.time, kind: 'pad'};
  if (p.drifting && p.driftTime > .35) return {text: 'DRIFT', lcd: 'DRIFTING', at: time - p.driftTime + .35, kind: 'drifting'};
  if (p.airborne && p.air > .3) return {text: 'AIR', lcd: 'AIRBORNE', at: time - p.air + .3, kind: 'flying'};
  return null;
}
