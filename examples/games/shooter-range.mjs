// The range of Shooter Demo, shared by the game and its picture: where things stand, how the
// camera sees them, and which line of the world a point of the screen is. The game works on a
// 16:9 playfield; a screen of another shape shows more of the range around it.
export const VIEW = Object.freeze({eye: Object.freeze([0, 1.5, 4.2]), look: Object.freeze([0, 1.3, -1]), fov: 34, aspect: 16 / 9});
// Metres. The plank's top is at `y`; cans and bottles stand on it at `slots`.
export const RANGE = Object.freeze({
  plank: Object.freeze({half: 1.95, y: 1, z: -1, depth: .22, thick: .08}),
  posts: Object.freeze([-1.75, 0, 1.75]), slots: Object.freeze([-1.5, -.75, 0, .75, 1.5]),
  left: -2.2, right: 2.2, back: -3.2, top: 2.55, gravity: 6.4,
});
export const CAN = Object.freeze({radius: .095, height: .28});
export const BOTTLE = Object.freeze({radius: .07, height: .4});
// What is shot on the results screen: the star plays again, the plate turns the shot assist on
// or off. Playfield fractions; the radius is in heights of the playfield.
export const MENU = Object.freeze({star: Object.freeze({u: .5, v: .66, r: .085}), assist: Object.freeze({u: .2, v: .7, r: .07})});
// The ammunition crate of the gatling gun: on the sand in front of the barrel, at the bottom left
// of the picture. Its middle and its half sizes, in metres.
export const CRATE = Object.freeze({x: -2.34, y: .2, z: -1.45, half: Object.freeze([.31, .2, .2])});

const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = v => {const n = Math.hypot(...v); return v.map(x => x / n);};
const frames = new Map();
const frame = view => {
  let f = frames.get(view);
  if (!f) {
    const forward = unit(sub(view.look, view.eye)), right = unit(cross(forward, [0, 1, 0]));
    frames.set(view, f = {forward, right, up: cross(right, forward), tan: Math.tan(view.fov * Math.PI / 360)});
  }
  return f;
};

/** A point of the world on the playfield: [x, y, depth], x to the right and y down as fractions.
 *  `view` is the camera: the range's own (VIEW) unless another is given. */
export function project(point, view = VIEW) {
  const f = frame(view), d = sub(point, view.eye), depth = dot(d, f.forward);
  return [.5 + dot(d, f.right) / (depth * f.tan * view.aspect) / 2, .5 - dot(d, f.up) / (depth * f.tan) / 2, depth];
}
/** How long a length at that depth is on the playfield, in heights of the playfield. */
export const sizeAt = (length, depth, view = VIEW) => length / (2 * depth * frame(view).tan);
/** The line of sight through a point of the playfield: where it starts and its unit direction. */
export function sight(u, v, view = VIEW) {
  const f = frame(view), x = (u - .5) * 2 * f.tan * view.aspect, y = (.5 - v) * 2 * f.tan;
  return {from: [...view.eye], along: unit([0, 1, 2].map(i => f.forward[i] + f.right[i] * x + f.up[i] * y))};
}
/** What a shot that hit no target lands on: the plank or a post, the ground, or nothing. */
export function landing(u, v, view = VIEW) {
  const {from, along} = sight(u, v, view), p = RANGE.plank, at = t => [0, 1, 2].map(i => from[i] + along[i] * t);
  const front = (p.z + p.depth / 2 - from[2]) / along[2];
  if (front > 0) {
    const [x, y, z] = at(front);
    if (Math.abs(x) <= p.half && y <= p.y && y >= p.y - p.thick) return {surface: 'wood', point: [x, y, z]};
    if (y < p.y - p.thick && y > 0 && RANGE.posts.some(post => Math.abs(x - post) <= .07)) return {surface: 'wood', point: [x, y, z]};
  }
  if (along[1] < -1e-6) {
    const spot = at(-from[1] / along[1]);
    if (spot[2] > -30) return {surface: 'ground', point: [spot[0], 0, spot[2]]};
  }
  return {surface: 'sky', point: at(40)};
}
