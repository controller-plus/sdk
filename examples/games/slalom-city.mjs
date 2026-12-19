// Sky Slalom's city, the same for the simulation and the renderer: a grid of blocks with one
// building each (or a park). Buildings near the ring course stay low, so the course always flies
// over rooftops; farther out the towers rise. Nothing is stored in the game state: every block
// is a pure function of the course, so a restored game rebuilds the same city.
import {hash} from './demo-world.mjs';

export const BLOCK = 64, STREET = 16, TOWER_MAX = 200;
const courses = new Map();

/** The course as a line through the start and every gate, with a seed for the city. */
export function courseOf(s) {
  const gates = s.gates || [], key = `${s.length}:${gates[0]?.x}:${gates[0]?.z}:${gates.length}`;
  let course = courses.get(key);
  if (course) return course;
  const points = [[0, -120], [0, 0], ...gates.map(g => [g.x, g.z])];
  const last = gates.at(-1), lead = gates.at(-2);
  if (last && lead) points.push([last.x + (last.x - lead.x) * 1.5, last.z + (last.z - lead.z) * 1.5]);
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
  for (const [x, z] of points) {minX = Math.min(minX, x); maxX = Math.max(maxX, x); minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);}
  const seed = Math.abs(Math.round((gates[0]?.x || 0) * 97 + (gates[3]?.z || 0) * 13 + (s.length || 0))) % 100000 + 1;
  course = {key, points, seed, bounds: {minX: minX - 900, maxX: maxX + 900, minZ: minZ - 700, maxZ: maxZ + 1100}, heights: new Map()};
  courses.set(key, course);
  if (courses.size > 8) courses.delete(courses.keys().next().value);
  return course;
}

/** Horizontal distance from (x, z) to the course line. */
export function courseDistance(course, x, z) {
  let best = Infinity;
  const p = course.points;
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], [bx, bz] = p[i], dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz;
    const t = l ? Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / l)) : 0;
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t));
  }
  return best;
}

/** The building on block (i, j): its footprint and height, or null for a park or the sky beyond. */
export function block(course, i, j) {
  const key = i * 100003 + j;
  let b = course.heights.get(key);
  if (b !== undefined) return b;
  const cx = (i + .5) * BLOCK, cz = (j + .5) * BLOCK, {bounds, seed} = course;
  b = null;
  if (cx > bounds.minX && cx < bounds.maxX && cz > bounds.minZ && cz < bounds.maxZ && hash(i, j, seed) > .1) {
    const d = courseDistance(course, cx, cz), r = hash(j, i, seed + 1);
    // Low roofs under the course; away from it the skyline rises like the side of a valley, never
    // faster than a plane can climb, so the auto pull-up always gets over it.
    const rise = Math.max(0, d - 95) / 2.3, height = Math.min(TOWER_MAX, 6 + r * 6 + rise * (.88 + r * .24));
    const w = (BLOCK - STREET) * (.62 + hash(i + 7, j, seed + 2) * .38), dz = (BLOCK - STREET) * (.62 + hash(i, j + 7, seed + 3) * .38);
    b = {x: cx, z: cz, w, d: dz, h: Math.round(height * 10) / 10, i, j, tint: hash(i, j, seed + 4), lit: hash(j, i, seed + 5)};
  }
  course.heights.set(key, b);
  if (course.heights.size > 40000) course.heights.clear();
  return b;
}

/** The roof height at (x, z): 0 in a street, a park or outside the city. */
export function roofAt(course, x, z) {
  const b = block(course, Math.floor(x / BLOCK), Math.floor(z / BLOCK));
  return b && Math.abs(x - b.x) <= b.w / 2 && Math.abs(z - b.z) <= b.d / 2 ? b.h : 0;
}
