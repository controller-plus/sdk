// The town of Run and Gun Demo, shared by the game and its picture: the square the player walks
// about in, the buildings around it, where the outlaw boards flip up, where cans stand, and how
// the player's own eyes see it all. Metres: x to the east (to the right at the start), y up, z to
// the south (behind the player at the start). A yaw of 0 looks north; a larger yaw turns right.
// The picture works on a 16:9 playfield, as Shooter Demo's does.

export const EYE = 1.55;
export const FOV = 50;
export const ASPECT = 16 / 9;
export const START = Object.freeze({x: 0, z: 3.2, yaw: 0, pitch: 0});
/** Where the player may walk (the street between the porches), and the player's own size. */
export const BOUNDS = Object.freeze({west: -9.1, east: 9.1, north: -8.9, south: 10.6});
export const BODY = .35;
/** How far up and down the player may look (radians). */
export const PITCH = Object.freeze({down: -.42, up: .66});

// The buildings round the square: their walls (boxes), the height of the walls and of the false
// front above them, the side that faces the square and the depth of the porch on that side.
export const BUILDINGS = Object.freeze([
  {id: 'saloon', name: 'SALOON', x: [-6.5, 6.5], z: [-19, -11], face: 'south', wall: 6.4, front: 7.6, porch: 1.8, floors: 2, paint: '#a24e35', trim: '#f3e2c0'},
  {id: 'store', name: 'GENERAL STORE', x: [-18, -11], z: [-8, 4.5], face: 'east', wall: 4.6, front: 6.4, porch: 1.7, floors: 1, paint: '#c9974a', trim: '#5b3a24'},
  {id: 'sheriff', name: 'SHERIFF', x: [11, 17], z: [-8.5, 2], face: 'west', wall: 4.4, front: 5.8, porch: 1.6, floors: 1, paint: '#5f8f8c', trim: '#f3e2c0'},
  // Further back, beyond the corners of the square: they close the streets the tumbleweeds use.
  {id: 'barn', x: [-22, -13], z: [-24, -15], face: 'south', wall: 5.5, front: 0, porch: 0, floors: 1, paint: '#9a3b2c', trim: '#f3e2c0'},
  {id: 'hotel', name: 'HOTEL', x: [12.5, 21], z: [-23, -13.5], face: 'south', wall: 6.5, front: 7.4, porch: 0, floors: 2, paint: '#8f7a5a', trim: '#f3e2c0'},
  {id: 'stable', x: [13, 20], z: [5, 12], face: 'west', wall: 4.2, front: 0, porch: 0, floors: 1, paint: '#7b5235', trim: '#e8d3a8'},
]);

/**
 * Where an outlaw board flips up: the hinge at its foot, and the way its painted side faces (a yaw,
 * as the player's: 0 faces north, π south). Boards stand in the saloon's windows and door, on the
 * porch roofs, on the water tower's walkway and behind the wagon, the barrels and the bales.
 */
export const SPOTS = Object.freeze([
  [-3.8, 3.6, -10.85, Math.PI, 'window'], [0, 3.6, -10.85, Math.PI, 'window'], [3.8, 3.6, -10.85, Math.PI, 'window'],
  [-3.8, 1.02, -10.85, Math.PI, 'window'], [0, .42, -10.85, Math.PI, 'door'], [3.8, 1.02, -10.85, Math.PI, 'window'],
  [-10.85, 1.02, -5.6, Math.PI / 2, 'window'], [-10.85, .4, -1.9, Math.PI / 2, 'door'], [-10.85, 1.02, 1.8, Math.PI / 2, 'window'], [-10.2, 3.25, -3.8, Math.PI / 2, 'roof'],
  [10.85, 1.02, -6.2, -Math.PI / 2, 'window'], [10.85, .4, -3.3, -Math.PI / 2, 'door'], [10.85, 1.02, -.6, -Math.PI / 2, 'window'], [10.2, 3.15, -5, -Math.PI / 2, 'roof'],
  // These face the middle of the square.
  [-11.4, 4.7, 8.4, null, 'tower'], [7.3, .45, 10.1, null, 'wagon'], [6.55, 0, 4.4, null, 'barrels'],
  [-10.9, .5, -10.9, null, 'bales'], [10.9, .5, -10.9, null, 'bales'],
].map(([x, y, z, face, where], id) => Object.freeze({id, x, y, z, face: face ?? Math.atan2(-x, z), where})));
/** An outlaw board: its width and height, in metres. Its middle is half its height above the hinge. */
export const BOARD = Object.freeze({width: .95, height: 1.55});

/** The rails cans and bottles stand on: the practice plank at the open end of the square, the
 *  hitching rail by the sheriff's and the saloon's porch rail. `top` is where they stand. */
export const RAILS = Object.freeze([
  {id: 'plank', top: 1, slots: [[-1.8, 8.6], [-.9, 8.6], [0, 8.6], [.9, 8.6], [1.8, 8.6]]},
  {id: 'hitch', top: 1, slots: [[8.6, -5.7], [8.6, -4.2], [8.6, -2.7]]},
  {id: 'porch', top: 1.42, slots: [[-4.8, -9.3], [-2.6, -9.3], [2.6, -9.3], [4.8, -9.3]]},
]);
export const SLOTS = Object.freeze(RAILS.flatMap(rail => rail.slots.map(([x, z]) => Object.freeze({x, z, top: rail.top, rail: rail.id}))));
/** The gatling gun's ammunition crate, by the store's porch: its middle and half sizes. */
export const TOWN_CRATE = Object.freeze({x: -8.25, y: .2, z: 3.1, half: Object.freeze([.31, .2, .2])});

/** What stands in the square and stops the player: boxes [west, east, north, south] and circles [x, z, r]. */
export const BLOCKS = Object.freeze([
  {box: [-2.75, 2.75, 8.42, 8.78]}, {box: [8.45, 8.75, -6.8, -1.6]},
  {circle: [-4.8, -3.2, .95]}, {circle: [5.5, 3.7, .95]}, {box: [5.5, 8.5, 8.1, 9.7]},
]);
/** Where tumbleweeds come into the square from: the four corners and the open south end. */
export const ENTRIES = Object.freeze([[-10.4, -12.4], [10.4, -12.4], [-12.6, 9.6], [12.8, 7.2], [-4.5, 15], [4.5, 15]].map(p => Object.freeze(p)));
/** A tumbleweed's size, and the hop that takes it over the edge of the square (metres). */
export const TUMBLE = Object.freeze({radius: .4, hop: 3.2, high: 1.3});
/** How high the middle of a tumbleweed is after it has rolled `travelled` metres from its entry. */
export function tumbleHeight(travelled) {
  const k = travelled / TUMBLE.hop;
  return TUMBLE.radius + (k > 0 && k < 1 ? 4 * TUMBLE.high * k * (1 - k) : 0);
}

// Boxes a shot cannot pass through, for what a shot lands on and what hides a target: the
// buildings, the porch roofs, the props of the square. [x0, x1, y0, y1, z0, z1].
export const SOLIDS = Object.freeze([
  ...BUILDINGS.map(b => [b.x[0], b.x[1], 0, Math.max(b.wall, b.front), b.z[0], b.z[1]]),
  [-6.5, 6.5, 3.05, 3.25, -11, -9.2], [-11, -9.3, 3.0, 3.2, -8, 4.5], [9.4, 11, 2.9, 3.1, -8.5, 2],
  [-2.75, 2.75, .92, 1, 8.48, 8.72], [8.5, 8.7, .92, 1, -6.8, -1.6], [-5.75, -3.85, 0, .8, -4.15, -2.25], [4.6, 6.4, 0, 1, 2.8, 4.6], [5.5, 8.5, .45, 1.25, 8.1, 9.7],
  [-10.6, -6.8, 0, 1.05, -10.4, -9.4], [-10.4, -9.4, 0, 1.05, -10.4, -7.6], [6.8, 10.6, 0, 1.05, -10.4, -9.4], [9.4, 10.4, 0, 1.05, -10.4, -7.6],
].map(b => Object.freeze(b)));

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = v => {const n = Math.hypot(...v); return v.map(x => x / n);};

/** The player's eyes: where they are and which way they look. `hero` is {x, z, yaw, pitch}. */
export function eyes(hero, fov = FOV, aspect = ASPECT) {
  const cy = Math.cos(hero.yaw), sy = Math.sin(hero.yaw), cp = Math.cos(hero.pitch), sp = Math.sin(hero.pitch);
  const forward = [sy * cp, sp, -cy * cp], right = [cy, 0, sy];
  return {eye: [hero.x, EYE, hero.z], forward, right, up: [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]],
    tan: Math.tan(fov * Math.PI / 360), aspect};
}
/** A point of the world on the playfield: [x, y, depth], x to the right and y down as fractions. */
export function seeFrom(look, point) {
  const d = sub(point, look.eye), depth = dot(d, look.forward);
  return [.5 + dot(d, look.right) / (depth * look.tan * look.aspect) / 2, .5 - dot(d, look.up) / (depth * look.tan) / 2, depth];
}
/** How long a length at that depth is on the playfield, in heights of the playfield. */
export const sizeFrom = (look, length, depth) => length / (2 * depth * look.tan);
/** The line of sight through a point of the playfield: its unit direction from the eye. */
export function ray(look, u, v) {
  const x = (u - .5) * 2 * look.tan * look.aspect, y = (.5 - v) * 2 * look.tan;
  return unit([0, 1, 2].map(i => look.forward[i] + look.right[i] * x + look.up[i] * y));
}
/** How far along a line of sight the first solid box or the ground is: {far, surface, point}. */
export function solidAlong(from, along, limit = 60) {
  let far = limit, surface = 'sky';
  for (const [x0, x1, y0, y1, z0, z1] of SOLIDS) {
    let near = 0, out = far;
    for (const [o, d, a, b] of [[from[0], along[0], x0, x1], [from[1], along[1], y0, y1], [from[2], along[2], z0, z1]]) {
      if (Math.abs(d) < 1e-9) {if (o < a || o > b) {near = Infinity; break;} continue;}
      const t0 = (a - o) / d, t1 = (b - o) / d;
      near = Math.max(near, Math.min(t0, t1)); out = Math.min(out, Math.max(t0, t1));
      if (near > out) break;
    }
    if (near <= out && near > 1e-4 && near < far) {far = near; surface = 'wood';}
  }
  if (along[1] < -1e-6) {const ground = -from[1] / along[1]; if (ground < far) {far = ground; surface = 'ground';}}
  return {far, surface, point: [0, 1, 2].map(i => from[i] + along[i] * far)};
}
/** Keeps a point of the square (a circle of `radius`) out of everything that stands in it. */
export function keepOut(x, z, radius = BODY, extra = []) {
  for (let pass = 0; pass < 2; pass++) {
    for (const block of [...BLOCKS, ...extra]) {
      if (block.circle) {
        const [cx, cz, r] = block.circle, dx = x - cx, dz = z - cz, far = Math.hypot(dx, dz), need = r + radius;
        if (far < need) {const k = far > 1e-6 ? need / far : 0; x = far > 1e-6 ? cx + dx * k : cx + need; z = far > 1e-6 ? cz + dz * k : z;}
      } else {
        const [w, e, n, s] = block.box, nx = Math.max(w, Math.min(e, x)), nz = Math.max(n, Math.min(s, z)), dx = x - nx, dz = z - nz, far = Math.hypot(dx, dz);
        if (far < radius) {
          if (far > 1e-6) {x = nx + dx / far * radius; z = nz + dz / far * radius;}
          else {const out = [[x - w + radius, -1, 0], [e - x + radius, 1, 0], [z - n + radius, 0, -1], [s - z + radius, 0, 1]].sort((a, b) => a[0] - b[0])[0]; x += out[1] * out[0]; z += out[2] * out[0];}
        }
      }
    }
    x = Math.max(BOUNDS.west, Math.min(BOUNDS.east, x)); z = Math.max(BOUNDS.north, Math.min(BOUNDS.south, z));
  }
  return [x, z];
}
