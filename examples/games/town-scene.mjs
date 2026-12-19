// The picture and the sound of Run and Gun Demo: a little western town at golden hour, seen
// through the player's own eyes, with the gun held out at the bottom right. Outlaw boards flip up
// in the windows, on the porch roofs and behind the wagon, the barrels and the bales; cans and
// bottles stand on the rails; tumbleweeds roll in at the corners. The crosshair stays in the
// middle of the screen and the view follows the phone; arrows at the sides point to boards out of
// sight. Local
// geometry, shaders and textures only; one WebGL surface per shared-screen canvas, composited
// into the host's 2D canvas.
import * as T from '../../vendor/three/three.module.min.js';
import {remoteAim, aimPoint, steadyAim, multiplyQuaternion} from '../../src/remote.mjs';
import {CAN, BOTTLE, MENU} from './shooter-range.mjs';
import {RULES, lineupTargets, cornerName} from './shooter.mjs';
import {TOWN_RULES, boardMiddle, lookFrom} from './town-play.mjs';
import {FOV, ASPECT, START, BUILDINGS, SPOTS, BOARD, SLOTS, TOWN_CRATE, TUMBLE, tumbleHeight, eyes, seeFrom} from './town.mjs';
import {drawLineup} from './hold-picture.mjs';

const FONT = '"Avenir Next", "Trebuchet MS", sans-serif', SIGN = 'Rockwell, "Roboto Slab", Georgia, serif';
const INK = '#3a2418', PAPER = '#fff8ea', MUTED = '#8a6a55', GOLD = '#ffd75e', DARK = '#2b1a12e8', RED = '#e2452f';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const ease = t => 1 - (1 - clamp(t, 0, 1)) ** 3;
const turnTo = (a, b) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
const LABELS = [['#c8402f', '#fff3d6'], ['#2f8f99', '#ffd75e'], ['#e7b23a', '#b53a2a'], ['#f3e6c8', '#4f8a57'], ['#3a67a8', '#f6f1e2']];
const GLASS = ['#3f8f5a', '#a8642a', '#3f8f5a', '#5a9aa8', '#a8642a'];
// The outlaws' ponchos and hats.
const OUTLAWS = [['#c8402f', '#3a2418', '#f2c14e'], ['#3a67a8', '#4a2f1f', '#f3e6c8'], ['#4f8a57', '#2b2b30', '#e7b23a']];
const B = TOWN_RULES.board;

function text(ctx, value, x, y, size = 18, weight = 600, color = INK, align = 'left') {
  ctx.fillStyle = color; ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(String(value), x, y);
}
function panel(ctx, x, y, w, h, fill = PAPER, r = 18) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();}
function wrap(ctx, value, x, y, width, size = 17, color = INK, weight = 600) {
  ctx.font = `${weight} ${size}px ${FONT}`;
  let line = '';
  for (const word of value.split(' ')) {
    if (line && ctx.measureText(line + ' ' + word).width > width) {text(ctx, line, x, y, size, weight, color); y += size * 1.42; line = word;}
    else line += (line ? ' ' : '') + word;
  }
  if (line) text(ctx, line, x, y, size, weight, color);
  return y + size * 1.42;
}
/** Words that read on any picture: light on a dark edge. */
function loud(ctx, value, x, y, size, color = PAPER, align = 'center') {
  ctx.font = `800 ${Math.round(size)}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
  ctx.lineWidth = Math.max(3, size * .2); ctx.strokeStyle = '#2b1a12'; ctx.strokeText(value, x, y); ctx.fillStyle = color; ctx.fillText(value, x, y);
}
function star(ctx, x, y, r, fill) {
  ctx.fillStyle = fill; ctx.beginPath();
  for (let i = 0; i < 10; i++) {const a = -Math.PI / 2 + i * Math.PI / 5, d = i % 2 ? r * .45 : r; ctx[i ? 'lineTo' : 'moveTo'](x + Math.cos(a) * d, y + Math.sin(a) * d);}
  ctx.closePath(); ctx.fill();
}

/** An outlaw as painted on a board: a round little bandit in a poncho with a mask, a hat and a
 *  toy six-shooter pointed at you, and a bullseye on its belly. `mask`: only its outline, white. */
function paintOutlaw(c, w, h, look, mask = false) {
  const [poncho, hat, trim] = OUTLAWS[look % OUTLAWS.length], line = mask ? '#fff' : '#2b1a12';
  const fill = color => mask ? '#fff' : color;
  const shape = (draw, color, outline = 7) => {c.beginPath(); draw(); c.fillStyle = fill(color); c.fill(); if (outline) {c.lineWidth = outline; c.strokeStyle = line; c.stroke();}};
  c.lineJoin = 'round'; c.lineCap = 'round';
  // The stand.
  shape(() => c.roundRect(w * .2, h * .9, w * .6, h * .085, 6), '#8d5f3d');
  // Arm and gun, behind the body.
  shape(() => {c.ellipse(w * .2, h * .6, w * .1, h * .045, -.5, 0, Math.PI * 2);}, poncho);
  shape(() => c.roundRect(w * .03, h * .5, w * .16, h * .085, 8), '#5a5f66');
  shape(() => c.arc(w * .08, h * .54, w * .055, 0, Math.PI * 2), '#3d4147', 5);
  if (!mask) {c.beginPath(); c.arc(w * .08, h * .54, w * .028, 0, Math.PI * 2); c.fillStyle = '#111'; c.fill();}
  // The body: a poncho with a zigzag band, and the bullseye.
  shape(() => c.ellipse(w * .53, h * .66, w * .36, h * .23, 0, 0, Math.PI * 2), poncho);
  if (!mask) {
    c.save(); c.beginPath(); c.ellipse(w * .53, h * .66, w * .34, h * .215, 0, 0, Math.PI * 2); c.clip();
    c.strokeStyle = trim; c.lineWidth = 6; c.beginPath();
    for (let i = 0; i <= 10; i++) c.lineTo(w * (.17 + i * .072), h * (.79 + (i % 2 ? .025 : -.02)));
    c.stroke(); c.restore();
    [['#fff8ea', 1], ['#c8402f', .74], ['#fff8ea', .48], ['#c8402f', .22]].forEach(([color, k]) => {c.beginPath(); c.arc(w * .55, h * .64, w * .14 * k, 0, Math.PI * 2); c.fillStyle = color; c.fill();});
    c.lineWidth = 4; c.strokeStyle = line; c.beginPath(); c.arc(w * .55, h * .64, w * .14, 0, Math.PI * 2); c.stroke();
  }
  // Head with drooping ears, a mask over the eyes, a big moustache, a red neckerchief.
  shape(() => c.ellipse(w * .2, h * .37, w * .07, h * .1, .5, 0, Math.PI * 2), '#9c8a78');
  shape(() => c.ellipse(w * .86, h * .37, w * .07, h * .1, -.5, 0, Math.PI * 2), '#9c8a78');
  shape(() => {c.moveTo(w * .3, h * .46); c.lineTo(w * .76, h * .46); c.lineTo(w * .53, h * .56); c.closePath();}, '#c8402f', 6);
  shape(() => c.ellipse(w * .53, h * .34, w * .29, h * .15, 0, 0, Math.PI * 2), '#9c8a78');
  if (!mask) {
    c.beginPath(); c.roundRect(w * .25, h * .29, w * .56, h * .06, 12); c.fillStyle = '#1d1b21'; c.fill();
    for (const ex of [.42, .64]) {
      c.beginPath(); c.ellipse(w * ex, h * .318, w * .05, h * .021, 0, 0, Math.PI * 2); c.fillStyle = '#fff8ea'; c.fill();
      c.beginPath(); c.arc(w * (ex + .01), h * .32, w * .022, 0, Math.PI * 2); c.fillStyle = '#1d1b21'; c.fill();
    }
    // Scowling brows and the moustache.
    c.strokeStyle = '#1d1b21'; c.lineWidth = 6; c.beginPath(); c.moveTo(w * .35, h * .275); c.lineTo(w * .47, h * .292); c.moveTo(w * .71, h * .275); c.lineTo(w * .59, h * .292); c.stroke();
    c.beginPath(); c.ellipse(w * .53, h * .375, w * .045, h * .02, 0, 0, Math.PI * 2); c.fillStyle = '#3a2418'; c.fill();
    c.beginPath(); c.moveTo(w * .53, h * .39);
    c.bezierCurveTo(w * .44, h * .38, w * .36, h * .4, w * .33, h * .43); c.bezierCurveTo(w * .4, h * .42, w * .47, h * .42, w * .53, h * .405);
    c.bezierCurveTo(w * .59, h * .42, w * .66, h * .42, w * .73, h * .43); c.bezierCurveTo(w * .7, h * .4, w * .62, h * .38, w * .53, h * .39);
    c.fillStyle = '#4a2c1a'; c.fill();
  }
  // The hat: a wide brim and a dented crown with a band.
  shape(() => c.ellipse(w * .53, h * .225, w * .44, h * .04, 0, 0, Math.PI * 2), hat);
  shape(() => {c.moveTo(w * .33, h * .225); c.bezierCurveTo(w * .32, h * .1, w * .4, h * .06, w * .53, h * .085); c.bezierCurveTo(w * .66, h * .06, w * .74, h * .1, w * .73, h * .225); c.closePath();}, hat);
  if (!mask) {c.fillStyle = trim; c.fillRect(w * .335, h * .18, w * .39, h * .022);}
}

export function createRenderer({sound = null, maxPixels = 1920 * 1080} = {}) {
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.04;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap; renderer.autoClear = false;
  const scene = new T.Scene(); scene.fog = new T.Fog('#ecc8a0', 34, 150);
  // The gun in the hand is drawn over the town, in a scene of its own that follows the eyes.
  const held = new T.Scene();
  const camera = new T.PerspectiveCamera(FOV, ASPECT, .03, 320); held.add(camera);
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const geo = value => {geometries.add(value); return value;};
  const mat = (color, extra = {}) => {const m = new T.MeshStandardMaterial({color, roughness: .8, ...extra}); materials.add(m); return m;};
  const basic = (color, extra = {}) => {const m = new T.MeshBasicMaterial({color, ...extra}); materials.add(m); return m;};
  const cube = geo(new T.BoxGeometry(1, 1, 1)), ball = geo(new T.SphereGeometry(1, 20, 12));
  function mesh(parent, geometry, material, position = [0, 0, 0], scale = [1, 1, 1], shadows = true) {
    const m = new T.Mesh(geometry, material); m.position.set(...position); m.scale.set(...scale);
    m.castShadow = shadows; m.receiveShadow = true; parent.add(m); return m;
  }
  const box = (parent, material, p, s, shadows = true) => mesh(parent, cube, material, p, s, shadows);
  function rod(parent, material, start, end, radius = .02, segments = 10) {
    const a = new T.Vector3(...start), b = new T.Vector3(...end), delta = b.clone().sub(a);
    const m = mesh(parent, geo(new T.CylinderGeometry(radius, radius, delta.length(), segments)), material);
    m.position.copy(a.add(b).multiplyScalar(.5)); m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize()); return m;
  }
  function painted(width, height, paint, repeat = null) {
    const c = document.createElement('canvas'); c.width = width; c.height = height; paint(c.getContext('2d'), width, height);
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 8;
    if (repeat) {t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(...repeat);}
    textures.add(t); return t;
  }
  let seed = 37;
  const random = () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296;};

  // A warm evening sky with the sun low in the south-west, over the open end of the square.
  const sunDirection = new T.Vector3(-.62, .34, .7).normalize();
  const sky = new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, uniforms: {sun: {value: sunDirection}},
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform vec3 sun;varying vec3 v;void main(){vec3 d=normalize(v);float h=clamp(d.y,0.,1.);vec3 c=mix(vec3(1.,.83,.62),vec3(.42,.70,.80),pow(h,.36));c=mix(c,vec3(.16,.46,.68),pow(h,1.25));float s=max(dot(d,sun),0.);c+=vec3(1.,.70,.36)*pow(s,10.)*.5+vec3(1.,.94,.78)*pow(s,700.)*2.2;gl_FragColor=vec4(c,1.);}'});
  materials.add(sky); mesh(scene, geo(new T.SphereGeometry(220, 32, 16)), sky, [0, 0, 0], [1, 1, 1], false);
  scene.add(new T.HemisphereLight('#ffe7c2', '#b98d68', 1.7));
  const sun = new T.DirectionalLight('#ffd49a', 3.3); sun.position.copy(sunDirection).multiplyScalar(40); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, {left: -26, right: 26, top: 26, bottom: -26, near: 2, far: 90});
  sun.shadow.normalBias = .04; sun.shadow.bias = -.0005; sun.shadow.radius = 4; scene.add(sun); scene.add(sun.target);

  // Sand, with the ruts of wagon wheels down the middle of the square.
  const sand = painted(512, 512, (c, w, h) => {
    c.fillStyle = '#d7ad7a'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i++) {c.fillStyle = i % 3 ? '#ffffff12' : '#5a351c14'; c.fillRect(random() * w, random() * h, 1 + random() * 1.4, 1);}
    for (let i = 0; i < 40; i++) {c.fillStyle = '#b98a5a1c'; c.beginPath(); c.ellipse(random() * w, random() * h, 30 + random() * 60, 5 + random() * 9, 0, 0, Math.PI * 2); c.fill();}
  }, [70, 70]);
  mesh(scene, geo(new T.PlaneGeometry(360, 360)), mat('#ffffff', {map: sand, roughness: 1}), [0, 0, 0]).rotation.x = -Math.PI / 2;
  const ruts = mat('#b88a5c', {roughness: 1, transparent: true, opacity: .45, depthWrite: false});
  for (const x of [-.85, .85]) {const r = mesh(scene, geo(new T.PlaneGeometry(.22, 40)), ruts, [x, .006, 0], [1, 1, 1], false); r.rotation.x = -Math.PI / 2;}
  // Far mesas all round, softened by the haze.
  const strata = painted(64, 256, (c, w, h) => {
    c.fillStyle = '#c98458'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h;) {const t = 6 + random() * 22; c.fillStyle = ['#b86a44', '#d99a6c', '#a85c3c', '#cf8d60', '#e0a878'][Math.floor(random() * 5)] + '88'; c.fillRect(0, y, w, t); y += t;}
  });
  const mesa = [mat('#ffffff', {map: strata}), mat('#f0d2bb', {map: strata}), mat('#ffe2cc', {map: strata})], talus = mat('#d39a6e');
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2 + random() * .3, far = 82 + random() * 40, x = Math.sin(a) * far, z = -Math.cos(a) * far, w = 18 + random() * 18, h = 8 + random() * 9, d = 12 + random() * 8;
    mesh(scene, geo(new T.CylinderGeometry(w * .43, w * .5, h, 24)), mesa[i % 3], [x, h / 2 - .2, z], [1, 1, d / w], false).rotation.y = a;
    mesh(scene, geo(new T.CylinderGeometry(w * .52, w * .86, h * .36, 24)), talus, [x, h * .18 - .2, z], [1, 1, d / w], false).rotation.y = a;
  }
  for (let i = 0; i < 16; i++) {const a = i / 16 * Math.PI * 2, far = 55 + (i % 3) * 7; mesh(scene, ball, mat('#d2a274'), [Math.sin(a) * far, -3.6, -Math.cos(a) * far], [16, 5 + (i % 3) * 1.6, 10], false).rotation.y = a;}
  const cactus = mat('#5e8c57', {roughness: .9}), brush = mat('#b59f58', {roughness: 1}), stone = mat('#a98464');
  function saguaro(x, z, h, turn = 0) {
    const g = new T.Group(); g.position.set(x, 0, z); g.rotation.y = turn; scene.add(g);
    rod(g, cactus, [0, 0, 0], [0, h, 0], .17, 12); mesh(g, ball, cactus, [0, h, 0], [.17, .17, .17]);
    for (const [side, at, up] of [[1, .42, .62], [-1, .55, .5]]) {
      const y = h * at, reach = .46 * side;
      rod(g, cactus, [0, y, 0], [reach, y, 0], .11, 10); rod(g, cactus, [reach, y, 0], [reach, y + h * up * .55, 0], .11, 10);
      mesh(g, ball, cactus, [reach, y, 0], [.11, .11, .11]); mesh(g, ball, cactus, [reach, y + h * up * .55, 0], [.11, .11, .11]);
    }
  }
  [[-6, 17, 2.8, .3], [7.5, 19, 3.2, 1.1], [-14, 24, 3.4, 2], [15, 26, 2.6, .6], [-24, 6, 3.6, 1.7], [25, -4, 3, .2], [-26, -26, 3.3, 2.4], [24, -30, 2.9, .9], [0, 34, 3.5, .4], [-16, -32, 3, 1.3]].forEach(a => saguaro(...a));
  for (let i = 0; i < 26; i++) {const a = random() * Math.PI * 2, far = 15 + random() * 22, x = Math.sin(a) * far, z = -Math.cos(a) * far; if (Math.abs(x) > 12.5 || z > 12 || z < -13) mesh(scene, ball, brush, [x, .12, z], [.32 + random() * .3, .16 + random() * .12, .3 + random() * .25]);}
  const rock = geo(new T.DodecahedronGeometry(1, 0));
  for (let i = 0; i < 18; i++) {const x = (random() - .5) * 40, z = 12 + random() * 20; const m = mesh(scene, rock, stone, [x, .05, z], [.1 + random() * .25, .08 + random() * .14, .1 + random() * .22]); m.rotation.set(random() * 3, random() * 3, random() * 3);}

  // Wood: clapboard for the walls (painted over), planks for porches and fences.
  const clap = painted(256, 256, (c, w, h) => {
    c.fillStyle = '#f4efe6'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) {c.fillStyle = '#00000024'; c.fillRect(0, y + 28, w, 4); c.fillStyle = '#ffffff40'; c.fillRect(0, y, w, 2);}
    for (let i = 0; i < 160; i++) {c.fillStyle = '#5a351c0e'; c.fillRect(random() * w, random() * h, 20 + random() * 60, 1);}
  }, [1, 1]);
  const planks = painted(256, 256, (c, w, h) => {
    c.fillStyle = '#9c6b45'; c.fillRect(0, 0, w, h);
    for (let x = 0; x < w; x += 32) {c.fillStyle = '#5a351c55'; c.fillRect(x + 29, 0, 3, h); c.fillStyle = ['#a8764e', '#93623e', '#a06f48', '#8e5e3b'][x / 32 % 4]; c.fillRect(x, 0, 29, h);}
    for (let i = 0; i < 220; i++) {c.strokeStyle = '#5a351c22'; c.lineWidth = 1; const x = random() * w; c.beginPath(); c.moveTo(x, random() * h); c.lineTo(x + random() * 2 - 1, random() * h); c.stroke();}
  });
  const grain = painted(256, 64, (c, w, h) => {
    c.fillStyle = '#8d5f3d'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {c.strokeStyle = i % 2 ? '#6b452b55' : '#b6835a44'; c.lineWidth = .6 + random() * 1.4; const y = random() * h; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * .3, y + random() * 5 - 2.5, w * .7, y + random() * 5 - 2.5, w, y + random() * 4 - 2); c.stroke();}
  });
  const wood = mat('#ffffff', {map: grain, roughness: .92}), darkWood = mat('#6d482e', {roughness: .95}), deckWood = mat('#ffffff', {map: planks, roughness: .95});
  const glassDark = mat('#2d3a42', {roughness: .25, metalness: .2, emissive: '#3b2a1a', emissiveIntensity: .25}), roof = mat('#5b3f2e', {roughness: .95});
  const straw = painted(128, 128, (c, w, h) => {c.fillStyle = '#d9b45a'; c.fillRect(0, 0, w, h); for (let i = 0; i < 900; i++) {c.strokeStyle = ['#b8923e', '#ecca78', '#c9a24a'][i % 3]; c.lineWidth = 1; const x = random() * w, y = random() * h; c.beginPath(); c.moveTo(x, y); c.lineTo(x + random() * 14 - 7, y + random() * 3); c.stroke();}});
  const bale = mat('#ffffff', {map: straw, roughness: 1});

  function sign(name, paint, trim) {
    return painted(512, 128, (c, w, h) => {
      c.fillStyle = trim; c.fillRect(0, 0, w, h); c.fillStyle = paint; c.fillRect(10, 10, w - 20, h - 20);
      c.font = `900 ${name.length > 10 ? 58 : 76}px ${SIGN}`; c.textAlign = 'center'; c.textBaseline = 'middle';
      c.fillStyle = '#00000040'; c.fillText(name, w / 2 + 4, h / 2 + 6); c.fillStyle = trim; c.fillText(name, w / 2, h / 2 + 2);
    });
  }
  const FACING = {south: 0, east: Math.PI / 2, west: -Math.PI / 2, north: Math.PI};
  function building(b) {
    const [x0, x1] = b.x, [z0, z1] = b.z, w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    const wall = mat(b.paint, {map: clap, roughness: .9}), trim = mat(b.trim, {roughness: .85});
    wall.map = clap.clone(); wall.map.needsUpdate = true; wall.map.repeat.set(Math.max(w, d) / 2.4, b.wall / 2.4); wall.map.wrapS = wall.map.wrapT = T.RepeatWrapping; textures.add(wall.map);
    box(scene, wall, [cx, b.wall / 2, cz], [w, b.wall, d]);
    // A pitched roof over the walls.
    const along = ['south', 'north'].includes(b.face), span = along ? d : w, length = along ? w : d;
    for (const side of [-1, 1]) {
      const slab = box(scene, roof, [cx + (along ? 0 : side * span / 4), b.wall + span * .12, cz + (along ? side * span / 4 : 0)], along ? [length + .3, .16, span / 2 * 1.06] : [span / 2 * 1.06, .16, length + .3]);
      if (along) slab.rotation.x = side * .46; else slab.rotation.z = -side * .46;
    }
    // The face that looks onto the square: x along it (to the right seen from the square), z out of it.
    const theta = FACING[b.face], half = along ? w / 2 : d / 2, front = new T.Group();
    front.position.set(b.face === 'east' ? x1 : b.face === 'west' ? x0 : cx, 0, b.face === 'south' ? z1 : b.face === 'north' ? z0 : cz); front.rotation.y = theta; scene.add(front);
    const right = [Math.cos(theta), -Math.sin(theta)], localX = (x, z) => (x - front.position.x) * right[0] + (z - front.position.z) * right[1];
    if (b.front) {
      box(front, wall, [0, (b.wall + b.front) / 2 - .3, .06], [half * 2 + .3, b.front - b.wall + .6, .12]);
      box(front, trim, [0, b.front + .06, .14], [half * 2 + .6, .14, .36]); box(front, trim, [0, b.front - .12, .1], [half * 2 + .4, .1, .26]);
    }
    if (b.name && b.front) {
      // The name on the false front, as large as it allows.
      const high = Math.min((b.front - b.wall) * .82, half * 1.5 / 4), dark = b.paint === '#c9974a';
      mesh(front, geo(new T.PlaneGeometry(1, 1)), mat('#ffffff', {map: sign(b.name, dark ? '#5b3a24' : b.paint, dark ? '#f3e2c0' : b.trim), roughness: .8}), [0, (b.wall + b.front) / 2 - .02, .14], [high * 4, high, 1], false);
    }
    // Windows and doors where the outlaw boards stand, and a few more on the buildings further back.
    const mine = SPOTS.filter(s => ['window', 'door'].includes(s.where)).filter(s => {
      const lx = localX(s.x, s.z), out = (s.x - front.position.x) * Math.sin(theta) + (s.z - front.position.z) * Math.cos(theta);
      return Math.abs(lx) < half && out > 0 && out < .4;
    });
    const holes = mine.length ? mine.map(s => ({x: localX(s.x, s.z), y: s.y, door: s.where === 'door'})) : [-half * .5, 0, half * .5].map(x => ({x, y: 1.2, door: false}));
    if (!mine.length && b.floors > 1) holes.push(...[-half * .5, 0, half * .5].map(x => ({x, y: 3.9, door: false})));
    for (const hole of holes) {
      const [ow, oh, oy] = hole.door ? [1.3, 2.3, hole.y] : [1.24, 1.78, hole.y + .02];
      box(front, glassDark, [hole.x, oy + oh / 2, .02], [ow, oh, .06], false);
      box(front, trim, [hole.x, oy + oh + .06, .07], [ow + .24, .12, .1]); box(front, trim, [hole.x, oy - .05, .1], [ow + .3, .08, .16]);
      for (const side of [-1, 1]) box(front, trim, [hole.x + side * (ow / 2 + .05), oy + oh / 2, .07], [.1, oh + .1, .1]);
      if (!hole.door) box(front, trim, [hole.x, oy + oh / 2, .05], [.05, oh, .04]);
      if (hole.door && b.id === 'saloon') for (const side of [-1, 1]) {const leaf = box(front, mat('#d8b27a', {map: grain}), [hole.x + side * .34, oy + 1.05, -.05], [.62, .95, .05]); leaf.rotation.y = side * .5;}
      if (b.id === 'sheriff' && !hole.door) for (let i = 0; i < 2; i++) rod(front, mat('#3a3d42', {metalness: .6, roughness: .4}), [hole.x - .52 + i * 1.04, oy, .1], [hole.x - .52 + i * 1.04, oy + oh, .1], .018, 6);
    }
    if (b.porch) {
      const floor = mine.find(s => s.where === 'door')?.y ?? .4, roofY = b.id === 'saloon' ? 3.15 : b.id === 'store' ? 3.1 : 3;
      box(front, deckWood, [0, floor / 2, b.porch / 2], [half * 2, floor, b.porch]);
      box(front, roof, [0, roofY, b.porch / 2 + .05], [half * 2 + .2, .2, b.porch + .3]);
      for (let x = -half + .25; x <= half - .2; x += (half * 2 - .45) / Math.max(1, Math.round(half * 2 / 3.2))) box(front, wood, [x, (roofY + floor) / 2, b.porch - .15], [.16, roofY - floor, .16]);
      const door = mine.find(s => s.where === 'door');
      if (door) box(front, deckWood, [localX(door.x, door.z), floor / 4, b.porch + .3], [1.6, floor / 2, .6]);
      if (b.id === 'saloon') {
        // The porch rail the bottles stand on, with a gap at the steps.
        for (const [a, c] of [[-half, -1.2], [1.2, half]]) {
          box(front, wood, [(a + c) / 2, floor + .96, b.porch - .1], [c - a, .08, .2]);
          box(front, wood, [(a + c) / 2, floor + .5, b.porch - .1], [c - a, .06, .08]);
          for (let x = a + .2; x < c; x += .55) box(front, darkWood, [x, floor + .5, b.porch - .1], [.06, .92, .06]);
        }
      }
      // A barrel and crates on the porch.
      barrelAt(front, [half - .7, floor, .7], .8); box(front, mat('#a8794c', {map: grain}), [-half + .7, floor + .3, .6], [.6, .6, .6]).rotation.y = .3;
    }
  }
  const hoop = mat('#4a4d52', {metalness: .6, roughness: .5}), barrelWood = mat('#e2b48a', {map: grain});
  function barrelAt(parent, [x, y, z], scale = 1) {
    const g = new T.Group(); g.position.set(x, y, z); g.scale.setScalar(scale); parent.add(g);
    mesh(g, geo(new T.CylinderGeometry(.34, .3, .92, 18)), barrelWood, [0, .46, 0]);
    for (const h of [.16, .46, .76]) {const ring = mesh(g, geo(new T.TorusGeometry(h === .46 ? .345 : .325, .016, 6, 28)), hoop, [0, h, 0]); ring.rotation.x = Math.PI / 2;}
    return g;
  }
  BUILDINGS.forEach(building);

  // The square's props: the well, a stack of barrels, the wagon, the practice plank, the hitching
  // rail, the bales in the corners, the water tower and the low fence along the open end.
  const stoneTex = painted(256, 128, (c, w, h) => {
    c.fillStyle = '#b9a58a'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 32) for (let x = (y / 32 % 2) * 24; x < w; x += 48) {c.fillStyle = ['#c8b498', '#a8957a', '#bfa98c'][Math.floor(random() * 3)]; c.beginPath(); c.roundRect(x + 2, y + 2, 44, 28, 6); c.fill();}
  }, [3, 1]);
  {
    const well = new T.Group(); well.position.set(-4.8, 0, -3.2); scene.add(well);
    mesh(well, geo(new T.CylinderGeometry(.95, 1, .8, 28, 1, true)), mat('#ffffff', {map: stoneTex, roughness: .95, side: T.DoubleSide}), [0, .4, 0]);
    mesh(well, geo(new T.TorusGeometry(.97, .07, 8, 28)), mat('#a8957a'), [0, .8, 0]).rotation.x = Math.PI / 2;
    mesh(well, geo(new T.CircleGeometry(.92, 24)), basic('#1a1410'), [0, .45, 0], [1, 1, 1], false).rotation.x = -Math.PI / 2;
    for (const side of [-1, 1]) box(well, darkWood, [side * .85, 1.25, 0], [.12, 2.5, .12]);
    rod(well, darkWood, [-.9, 1.9, 0], [.9, 1.9, 0], .05);
    for (const side of [-1, 1]) {const slab = box(well, roof, [0, 2.45, side * .42], [2.1, .08, .95]); slab.rotation.x = side * .55;}
    mesh(well, geo(new T.CylinderGeometry(.14, .11, .22, 12)), barrelWood, [.1, 1.3, 0]); rod(well, mat('#c9b07a'), [.1, 1.42, 0], [.1, 1.9, 0], .008);
  }
  barrelAt(scene, [5.15, 0, 3.45]); barrelAt(scene, [5.9, 0, 3.55], .95); barrelAt(scene, [5.45, 0, 4.15], .9); barrelAt(scene, [5.5, .88, 3.7], .85);
  {
    const wagon = new T.Group(); wagon.position.set(7, 0, 8.9); scene.add(wagon);
    box(wagon, wood, [0, .62, 0], [2.9, .14, 1.5]); for (const side of [-1, 1]) {box(wagon, wood, [0, .92, side * .72], [2.9, .5, .08]); box(wagon, wood, [side * 1.42, .92, 0], [.08, .5, 1.5]);}
    for (const [x, z] of [[-1, -.82], [1, -.82], [-1, .82], [1, .82]]) {
      const wheel = new T.Group(); wheel.position.set(x, .5, z); wagon.add(wheel);
      mesh(wheel, geo(new T.TorusGeometry(.48, .045, 8, 30)), darkWood); mesh(wheel, geo(new T.CylinderGeometry(.08, .08, .14, 12)), darkWood).rotation.x = Math.PI / 2;
      for (let i = 0; i < 8; i++) {const a = i * Math.PI / 4; rod(wheel, darkWood, [0, 0, 0], [Math.cos(a) * .47, Math.sin(a) * .47, 0], .02, 6);}
    }
    mesh(wagon, geo(new T.CylinderGeometry(.74, .74, 2.5, 18, 1, true, 0, Math.PI)), mat('#efe3c6', {roughness: 1, side: T.DoubleSide}), [-.1, 1.15, 0]).rotation.z = Math.PI / 2;
    rod(wagon, darkWood, [1.45, .62, 0], [2.6, .45, 0], .04);
  }
  {
    // The practice plank, as on Shooter Demo's range.
    box(scene, wood, [0, .96, 8.6], [5.5, .08, .22]).rotation.z = .004; box(scene, wood, [0, .52, 8.59], [5.3, .07, .05]);
    for (const x of [-2.55, 0, 2.55]) box(scene, darkWood, [x, .48, 8.58], [.13, .96, .13]);
    // The hitching rail by the sheriff's, and a water trough beside it.
    box(scene, wood, [8.6, .96, -4.2], [.09, .08, 5.2]); for (const z of [-6.6, -4.2, -1.8]) box(scene, darkWood, [8.6, .48, z], [.12, .96, .12]);
    box(scene, mat('#7e5636', {map: grain}), [8.2, .3, -7.5], [.7, .6, 1.6]); box(scene, mat('#6f9aa0', {roughness: .2}), [8.2, .56, -7.5], [.56, .02, 1.46], false);
    // Bales across the corners, and one under each board there.
    for (const sx of [-1, 1]) {
      for (let i = 0; i < 3; i++) for (const y of [.26, .78]) box(scene, bale, [sx * (7.4 + i * 1.12), y, -9.9], [1.08, .5, .62]).rotation.y = (random() - .5) * .08;
      for (let i = 0; i < 2; i++) for (const y of [.26, .78]) box(scene, bale, [sx * 9.9, y, -8.2 - i * 1.1], [.62, .5, 1.06]).rotation.y = (random() - .5) * .08;
      box(scene, bale, [sx * 10.9, .25, -10.9], [1.08, .5, .62]);
    }
    // The water tower beyond the store's end of the square.
    const tower = new T.Group(); tower.position.set(-12.55, 0, 9.05); scene.add(tower);
    for (const [x, z] of [[-.9, -.9], [.9, -.9], [-.9, .9], [.9, .9]]) rod(tower, darkWood, [x * 1.2, 0, z * 1.2], [x, 4.6, z], .09, 8);
    for (const y of [1.6, 3.2]) {const o = 1.08 - .18 * y / 4.6; for (const [a, c] of [[[-1, -1], [1, -1]], [[1, -1], [1, 1]], [[1, 1], [-1, 1]], [[-1, 1], [-1, -1]]]) rod(tower, darkWood, [a[0] * o, y, a[1] * o], [c[0] * o, y, c[1] * o], .04, 6);}
    mesh(tower, geo(new T.CylinderGeometry(1.8, 1.8, .12, 28)), deckWood, [0, 4.64, 0]);
    mesh(tower, geo(new T.TorusGeometry(1.78, .03, 6, 36)), darkWood, [0, 5.5, 0]).rotation.x = Math.PI / 2;
    for (let i = 0; i < 14; i++) {const a = i / 14 * Math.PI * 2; rod(tower, darkWood, [Math.cos(a) * 1.78, 4.7, Math.sin(a) * 1.78], [Math.cos(a) * 1.78, 5.5, Math.sin(a) * 1.78], .02, 5);}
    mesh(tower, geo(new T.CylinderGeometry(1.15, 1.15, 2.4, 24)), mat('#9c6b45', {map: planks}), [0, 5.9, 0]);
    for (const y of [5, 5.9, 6.8]) mesh(tower, geo(new T.TorusGeometry(1.17, .025, 6, 32)), hoop, [0, y, 0]).rotation.x = Math.PI / 2;
    mesh(tower, geo(new T.ConeGeometry(1.32, .9, 24)), roof, [0, 7.55, 0]);
    // The low fence along the open end of the square.
    for (let x = -9.6; x <= 9.61; x += 2.4) box(scene, darkWood, [x, .5, 11.4], [.12, 1, .12]);
    for (const y of [.45, .85]) box(scene, wood, [0, y, 11.4], [19.4, .07, .05]);
  }
  // The gatling gun's ammunition crate, stencilled, by the store's porch. It stands until it is shot.
  const crateArt = painted(256, 168, (c, w, h) => {
    c.fillStyle = '#727d48'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#58623a'; c.lineWidth = 3; for (const y of [h / 3, 2 * h / 3]) {c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();}
    c.strokeStyle = '#3f4728'; c.lineWidth = 16; c.strokeRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#f3e6c8'; c.font = `800 46px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('GATLING', w / 2, h * .36);
    for (let i = 0; i < 5; i++) {const x = w / 2 + (i - 2) * 32, y = h * .72; c.fillStyle = '#e9b949'; c.beginPath(); c.roundRect(x - 8, y - 18, 16, 34, 4); c.fill(); c.fillStyle = '#b8862d'; c.beginPath(); c.moveTo(x - 8, y - 18); c.lineTo(x, y - 34); c.lineTo(x + 8, y - 18); c.fill();}
  });
  const crate = new T.Group(); crate.position.set(TOWN_CRATE.x, TOWN_CRATE.y, TOWN_CRATE.z); crate.visible = false; scene.add(crate);
  box(crate, mat('#ffffff', {map: crateArt}), [0, 0, 0], TOWN_CRATE.half.map(n => n * 2)); crate.rotation.y = Math.PI / 2;
  let crateSize = 0, unlockedAt = -10;

  // Cans and bottles, as on the range.
  const metal = mat('#d3d6d8', {metalness: .85, roughness: .32});
  const canBody = geo(new T.CylinderGeometry(CAN.radius, CAN.radius, CAN.height, 24, 1, true)), canLid = geo(new T.CylinderGeometry(CAN.radius * .93, CAN.radius * .93, .012, 24)), canRim = geo(new T.TorusGeometry(CAN.radius, .009, 6, 28));
  const labelMaterials = LABELS.map(([base, band], look) => mat('#ffffff', {metalness: .25, roughness: .42, map: painted(256, 128, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h); c.fillStyle = band; c.fillRect(0, h * .3, w, h * .4); c.fillStyle = base;
    for (let i = 0; i < 2; i++) {const x = w * (.25 + i * .5), y = h * .5; if (look % 3 === 0) star(c, x, y, h * .15, base); else if (look % 3 === 1) {c.beginPath(); c.arc(x, y, h * .13, 0, Math.PI * 2); c.fill();} else c.fillRect(x - h * .2, y - h * .035, h * .4, h * .07);}
  })}));
  const bottleShape = geo(new T.LatheGeometry([[0, 0], [.068, 0], [.07, .02], [.07, .2], [.062, .245], [.03, .3], [.026, .37], [.031, .378], [.031, .4], [0, .4]].map(([x, y]) => new T.Vector2(x, y - BOTTLE.height / 2)), 20));
  const glassMaterials = [...new Set(GLASS)].map(color => [color, mat(color, {transparent: true, opacity: .86, roughness: .12, metalness: .05, emissive: color, emissiveIntensity: .1})]);
  const paper = mat('#f4ead0', {roughness: .9}), bottleLabel = geo(new T.CylinderGeometry(.0715, .0715, .1, 20, 1, true));
  const pool = {can: [], bottle: []};
  function canMesh() {
    const g = new T.Group(); g.userData.body = mesh(g, canBody, labelMaterials[0]);
    mesh(g, canLid, metal, [0, CAN.height / 2 - .008, 0]); mesh(g, canLid, metal, [0, -CAN.height / 2 + .006, 0]);
    for (const y of [CAN.height / 2, -CAN.height / 2]) mesh(g, canRim, metal, [0, y, 0]).rotation.x = Math.PI / 2;
    scene.add(g); return g;
  }
  function bottleMesh() {const g = new T.Group(); g.userData.body = mesh(g, bottleShape, glassMaterials[0][1]); mesh(g, bottleLabel, paper, [0, -.06, 0]); scene.add(g); return g;}

  // The outlaw boards: a painted front, a plain wooden back with braces, a hinge at the foot, and
  // the flag that pops out of the toy gun when one fires.
  const boardPlane = geo(new T.PlaneGeometry(BOARD.width, BOARD.height)), boardFronts = OUTLAWS.map((_, look) => {
    const front = painted(256, 416, (c, w, h) => paintOutlaw(c, w, h, look));
    return mat('#ffffff', {map: front, alphaTest: .5, roughness: .7});
  });
  const outline = painted(256, 416, (c, w, h) => {c.fillStyle = '#000'; c.fillRect(0, 0, w, h); paintOutlaw(c, w, h, 0, true);});
  const boardBack = mat('#b98a5c', {map: grain, alphaMap: outline, alphaTest: .5, roughness: .9});
  const flagArt = painted(256, 128, (c, w, h) => {
    c.fillStyle = '#fff8ea'; c.beginPath(); for (let i = 0; i <= 16; i++) {const a = i / 16 * Math.PI * 2, r = i % 2 ? .78 : 1; c.lineTo(w / 2 + Math.cos(a) * w * .48 * r, h / 2 + Math.sin(a) * h * .46 * r);} c.closePath(); c.fill();
    c.lineWidth = 6; c.strokeStyle = '#c8402f'; c.stroke();
    c.font = `900 56px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillStyle = '#c8402f'; c.fillText('BANG!', w / 2, h / 2 + 3);
  });
  const flagMaterial = mat('#ffffff', {map: flagArt, alphaTest: .4, side: T.DoubleSide, emissive: '#ffffff', emissiveIntensity: .25, emissiveMap: flagArt});
  const glint = basic('#fff3c4', {transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending});
  const boardPool = [];
  function boardMesh() {
    const root = new T.Group(), hinge = new T.Group(); root.add(hinge); scene.add(root);
    const front = mesh(hinge, boardPlane, boardFronts[0], [0, BOARD.height / 2, 0]);
    const back = mesh(hinge, boardPlane, boardBack, [0, BOARD.height / 2, -.012]); back.rotation.y = Math.PI;
    box(hinge, darkWood, [0, BOARD.height * .45, -.04], [.06, BOARD.height * .8, .03]); box(hinge, darkWood, [0, BOARD.height * .3, -.04], [BOARD.width * .6, .05, .03]);
    rod(root, hoop, [-.3, .02, 0], [.3, .02, 0], .025, 8);
    const gun = new T.Object3D(); gun.position.set(-BOARD.width * .42, BOARD.height * .46, .05); hinge.add(gun);
    const flag = new T.Group(); gun.add(flag);
    rod(flag, mat('#c9b07a'), [0, 0, 0], [-.05, .32, .04], .012, 6);
    const cloth = mesh(flag, geo(new T.PlaneGeometry(.44, .22)), flagMaterial, [-.12, .42, .05], [1, 1, 1], false); cloth.rotation.z = .12;
    const spark = mesh(gun, ball, glint, [0, 0, .02], [.07, .07, .07], false);
    return {root, hinge, front, flag, spark};
  }

  // A star to walk over, and a tumbleweed, as in the old range.
  const starPool = [], weedPool = [];
  let starShape = null, starGold = null, starGlow = null, glowDisc = null, twigs = null, ringShape = null;
  function starMesh() {
    if (!starShape) {
      const outlineShape = new T.Shape();
      for (let i = 0; i < 10; i++) {const a = Math.PI / 2 + i * Math.PI / 5, r = i % 2 ? .1 : .22; outlineShape[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r);}
      outlineShape.closePath();
      starShape = geo(new T.ExtrudeGeometry(outlineShape, {depth: .06, bevelEnabled: true, bevelSize: .016, bevelThickness: .016, bevelSegments: 2})); starShape.center();
      starGold = mat('#ffd75e', {emissive: '#ff9d00', emissiveIntensity: .55, metalness: .35, roughness: .3});
      starGlow = basic('#ffc93c', {transparent: true, opacity: .36, depthWrite: false}); glowDisc = geo(new T.CircleGeometry(.45, 28));
    }
    const s = mesh(scene, starShape, starGold), glow = mesh(scene, glowDisc, starGlow, [0, .014, 0], [1, 1, 1], false);
    glow.rotation.x = -Math.PI / 2; glow.castShadow = glow.receiveShadow = false;
    return {star: s, glow};
  }
  function weedMesh() {
    twigs ||= ['#b6935c', '#93723f', '#6f5330'].map(color => mat(color, {roughness: 1}));
    ringShape ||= [Math.PI * 2, Math.PI * 1.4, Math.PI * .9].map(arc => geo(new T.TorusGeometry(1, .032, 5, 20, arc)));
    const g = new T.Group(); g.scale.setScalar(TUMBLE.radius);
    for (let i = 0; i < 22; i++) {
      const kind = i < 8 ? 0 : i < 15 ? 1 : 2, twig = mesh(g, ringShape[kind], twigs[i % 3]);
      twig.scale.setScalar(kind === 0 ? .84 + random() * .16 : kind === 1 ? .55 + random() * .4 : .28 + random() * .4); twig.rotation.set(random() * Math.PI * 2, random() * Math.PI * 2, random() * Math.PI * 2);
    }
    scene.add(g); return g;
  }
  // Sparks, splinters, glass and dust share one set of instances.
  const BITS = 260, bitMesh = new T.InstancedMesh(geo(new T.IcosahedronGeometry(1, 0)), basic('#ffffff'), BITS);
  bitMesh.instanceMatrix.setUsage(T.DynamicDrawUsage); bitMesh.count = 0; bitMesh.frustumCulled = false; scene.add(bitMesh);
  bitMesh.setColorAt(0, new T.Color('#ffffff'));
  const bits = [], bitColor = new T.Color(), bitMatrix = new T.Matrix4(), bitScale = new T.Vector3(), bitPlace = new T.Vector3(), bitTurn = new T.Quaternion();
  function burst(n, at, make) {for (let i = 0; i < n; i++) {if (bits.length >= BITS) bits.shift(); bits.push({x: at[0], y: at[1], z: at[2], age: 0, ...make(i)});}}
  const tracerMaterial = basic('#fff0c0', {transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending});
  const tracer = mesh(scene, geo(new T.CylinderGeometry(.008, .008, 1, 6)), tracerMaterial, [0, 0, 0], [1, 1, 1], false);

  // The gun in the hand: the ranger's teal sleeve and cream glove round a six-shooter, or the
  // gatling gun once its crate is shot. It leans towards the crosshair and drifts a little after
  // it, as a light gun's does in the arcade games; it never swings round to point at the corner.
  held.add(new T.HemisphereLight('#fff0d8', '#8a6a50', 1.9));
  const handLight = new T.DirectionalLight('#ffe2b8', 2.6); handLight.position.set(-.6, 1, .9); camera.add(handLight); camera.add(handLight.target); handLight.target.position.set(.3, -.3, -1);
  const rig = new T.Group(); camera.add(rig);
  const arm = new T.Group(); arm.position.set(.25, -.24, -.52); rig.add(arm);
  const coat = mat('#3f9c94', {roughness: .62}), cuff = mat('#f3e2c0', {roughness: .8}), glove = mat('#fff0ce', {roughness: .7}), steel = mat('#9aa1ab', {metalness: .25, roughness: .38}), dark = mat('#3d4047', {metalness: .2, roughness: .5}), grip = mat('#8a5432', {roughness: .65}), brass = mat('#e9b949', {metalness: .7, roughness: .3});
  for (const m of [coat, cuff, glove, steel, dark, grip, brass]) m.fog = false;
  // The sleeve comes in from the bottom right corner; the cuff and the glove hold the grip.
  rod(arm, coat, [.2, -.3, .34], [.03, -.08, .05], .072, 16); mesh(arm, ball, coat, [.2, -.3, .34], [.072, .072, .072]);
  mesh(arm, geo(new T.CylinderGeometry(.078, .07, .045, 18)), cuff, [.04, -.09, .06]).rotation.set(.9, 0, .55);
  const revolver = new T.Group(); arm.add(revolver);
  box(revolver, grip, [0, -.064, .03], [.036, .11, .052]).rotation.x = .38;
  mesh(revolver, ball, glove, [.003, -.055, .028], [.052, .06, .062]);
  for (let i = 0; i < 3; i++) mesh(revolver, ball, glove, [-.004, -.04 - i * .026, -.022 + i * .006], [.03, .016, .022]);
  box(revolver, steel, [0, 0, -.02], [.042, .056, .1]);
  const drum = mesh(revolver, geo(new T.CylinderGeometry(.034, .034, .07, 6)), steel, [0, .008, -.058]); drum.rotation.x = Math.PI / 2;
  for (let i = 0; i < 6; i++) {const a = i * Math.PI / 3; mesh(revolver, geo(new T.CylinderGeometry(.006, .006, .072, 6)), dark, [Math.cos(a) * .026, .008 + Math.sin(a) * .026, -.058]).rotation.x = Math.PI / 2;}
  mesh(revolver, geo(new T.CylinderGeometry(.014, .015, .15, 12)), steel, [0, .024, -.16]).rotation.x = Math.PI / 2;
  mesh(revolver, geo(new T.CylinderGeometry(.0075, .0075, .152, 8)), dark, [0, .024, -.161]).rotation.x = Math.PI / 2;
  box(revolver, steel, [0, .043, -.228], [.007, .014, .012]); box(revolver, dark, [0, .036, .03], [.014, .03, .024]).rotation.x = -.5;
  mesh(revolver, geo(new T.TorusGeometry(.02, .004, 6, 14, Math.PI)), steel, [0, -.03, -.02]).rotation.set(0, Math.PI / 2, Math.PI);
  mesh(revolver, ball, glove, [-.024, .016, -.004], [.016, .017, .042]).rotation.set(-.15, -.25, 0);
  mesh(revolver, ball, brass, [0, .008, -.094], [.012, .012, .004]);
  const gatlingGun = new T.Group(); gatlingGun.visible = false; arm.add(gatlingGun);
  mesh(gatlingGun, geo(new T.CylinderGeometry(.06, .06, .2, 16)), steel, [0, 0, -.02]).rotation.x = Math.PI / 2;
  box(gatlingGun, grip, [0, -.07, .06], [.035, .09, .05]); mesh(gatlingGun, ball, glove, [0, -.055, .06], [.05, .054, .058]);
  const barrels = new T.Group(); barrels.position.set(0, 0, -.27); gatlingGun.add(barrels);
  const barrelShape = geo(new T.CylinderGeometry(.013, .013, .36, 8));
  for (let i = 0; i < 6; i++) {const a = i * Math.PI / 3; mesh(barrels, barrelShape, steel, [Math.cos(a) * .036, Math.sin(a) * .036, 0]).rotation.x = Math.PI / 2;}
  mesh(barrels, geo(new T.TorusGeometry(.05, .008, 6, 18)), steel, [0, 0, -.12]);
  const tip = new T.Object3D(); arm.add(tip);
  const flash = mesh(arm, ball, basic('#ffe9a8', {transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending, fog: false}), [0, .02, -.3], [.05, .05, .05], false);
  const aimTurn = new T.Quaternion(), forward = new T.Vector3(0, 0, -1), wanted = new T.Vector3();

  const SOUND = {count: 'beep', go: 'go', loaded: 'click', star: 'chime', plate: 'flip', pause: 'click', lineup: 'click', dry: 'empty', refill: 'flip'};
  const played = {};
  const play = (name, arg, gap = .03) => {played[name] = (played[name] || 0) + 1; sound?.play(name, arg, gap);};
  let lastWidth = 0, lastHeight = 0, lastEffect = 0, lastGame = null, lastSim = null, stateAt = 0, previousTime = null, steady = null, stride = 0, lastStage = null, stageAt = 0;
  let field = {x: 0, y: 0, w: 1280, h: 720}, cross = [640, 360], sight = eyes(START), hurtAt = -10, hurtFrom = 0;
  const target = new T.Vector3(), muzzle = new T.Vector3(), turn = new T.Quaternion(), axis = new T.Vector3(), rolling = new T.Vector3();
  const onField = (u, v) => [field.x + u * field.w, field.y + v * field.h];
  const seen = point => {const [u, v, depth] = seeFrom(sight, point); return depth > .05 ? onField(u, v) : null;};

  function draw(ctx, s, options = {}) {
    const width = options.width || ctx.canvas.width, height = options.height || ctx.canvas.height;
    if (!width || !height) return;
    const limit = Math.min(1, 1920 / width, Math.sqrt(maxPixels / (width * height))), rw = Math.round(width * limit), rh = Math.round(height * limit), aspect = width / height;
    if (!s?.hero) s = PREVIEW;
    if (lastWidth !== rw || lastHeight !== rh) {
      renderer.setSize(rw, rh, false); camera.aspect = aspect;
      // A screen narrower than 16:9 keeps the whole width of the view and shows more above and below.
      camera.fov = aspect >= ASPECT ? FOV : 2 * Math.atan(Math.tan(FOV * Math.PI / 360) * ASPECT / aspect) * 180 / Math.PI;
      camera.updateProjectionMatrix(); lastWidth = rw; lastHeight = rh;
    }
    field = aspect >= ASPECT ? {x: (width - height * ASPECT) / 2, y: 0, w: height * ASPECT, h: height} : {x: 0, y: (height - width / ASPECT) / 2, w: width, h: width / ASPECT};
    const now = options.time ?? performance.now() / 1000;
    if (s.time !== lastSim) {lastSim = s.time; stateAt = now;}
    const moving = ['play', 'countdown'].includes(s.stage) && s.connected !== false;
    const ahead = moving && !options.gameplayOnly ? clamp(now - stateAt, 0, .06) : 0, time = s.time + ahead;
    const dt = previousTime === null ? 0 : clamp(now - previousTime, 0, .1); previousTime = now;
    const lining = s.stage === 'centre' || /^corner\d$/.test(s.stage);
    if (s.stage !== lastStage) {lastStage = s.stage; stageAt = now;}
    const live = s.mode !== 'remote' || !s.motion?.receiving || s.calibrated;
    // The eyes, carried on from the newest state by how fast they were moving and turning.
    // Where the phone points on the screen: the game's pose (in first person drawn a little in the
    // past so that late, bursty samples still move smoothly: town-view.mjs), carried on by how fast
    // it was turning since the state was made, and steadied.
    let pointed = null;
    if (s.mode === 'remote' && s.calibrated && s.drawPose && s.map && s.axis) {
      const {q, omega} = s.drawPose, rate = Math.hypot(...omega), angle = Math.min(rate, 25) * ahead;
      const turned = rate > 1e-4 && angle > 0 ? multiplyQuaternion([...omega.map(v => v / rate * Math.sin(angle / 2)), Math.cos(angle / 2)], q) : q;
      steady = steadyAim(steady, remoteAim(turned, s.axis), dt);
      pointed = steady && aimPoint(s.map, steady);
    } else steady = null;
    // First person (a count, a round): the phone points the view and the crosshair stays in the
    // middle (lookFrom, as the game itself does it).
    const first = !!pointed && ['countdown', 'play', 'paused'].includes(s.stage), looked = first ? lookFrom(pointed) : null;
    const hero = s.hero, look = {x: hero.x + (hero.vx || 0) * ahead, z: hero.z + (hero.vz || 0) * ahead,
      yaw: first ? (hero.base ?? hero.yaw) + looked.yaw + looked.turn * ahead : hero.yaw + (hero.wy || 0) * ahead,
      pitch: first ? clamp((hero.tilt || 0) + looked.pitch, -.42, .66) : clamp(hero.pitch + (hero.wp || 0) * ahead, -.42, .66)};
    sight = eyes(look);
    const speed = moving ? Math.hypot(hero.vx || 0, hero.vz || 0) : 0; stride += speed * dt * 2.1;
    const shake = clamp(1 - (now - hurtAt) / .35, 0, 1), bob = Math.sin(stride * Math.PI) * .03 * clamp(speed / TOWN_RULES.speed, 0, 1);
    camera.position.set(look.x + Math.sin(now * 61) * .05 * shake, sight.eye[1] + Math.abs(bob) + Math.sin(now * 47) * .04 * shake, look.z);
    camera.rotation.set(look.pitch, -look.yaw, Math.sin(now * 53) * .04 * shake, 'YXZ'); camera.updateMatrixWorld(true);
    let aim = first ? [.5, .5] : pointed ? pointed.map(n => clamp(n, RULES.edge, 1 - RULES.edge)) : null;
    aim ||= [clamp(s.aim[0] + (s.aimRate?.[0] || 0) * ahead, RULES.edge, 1 - RULES.edge), clamp(s.aim[1] + (s.aimRate?.[1] || 0) * ahead, RULES.edge, 1 - RULES.edge)];
    cross = onField(...aim);
    crateSize += ((s.crate && ['play', 'countdown', 'paused'].includes(s.stage) ? 1 : 0) - crateSize) * (1 - Math.exp(-dt * 12));
    crate.visible = crateSize > .03; crate.scale.setScalar(Math.max(.001, crateSize));

    // Cans and bottles.
    const used = {can: 0, bottle: 0};
    for (const t of s.targets || []) {
      const m = pool[t.type][used[t.type]] ||= t.type === 'can' ? canMesh() : bottleMesh(); used[t.type]++;
      const flying = t.phase === 'air' && s.stage !== 'paused' && !lining ? ahead : 0;
      let x = t.x + t.vx * flying, y = t.y + t.vy * flying - TOWN_RULES.gravity * flying * flying / 2, z = t.z + t.vz * flying, scale = 1;
      if (t.phase === 'rise') {const k = clamp((time - t.born) / .32, 0, 1), up = 1 - (1 - k) ** 2 * (1 - k * 1.6); y = t.y + (1 - up) * .25; scale = k <= 0 ? 0 : clamp(k * 3, 0, 1);}
      if (t.phase === 'down') scale = clamp(1 - (time - t.downAt - .7) / .5, 0, 1);
      m.visible = scale > 0; m.position.set(x, y, z); m.scale.setScalar(scale);
      if (t.phase === 'air' || t.phase === 'down') {axis.set(...t.axis).normalize(); m.quaternion.setFromAxisAngle(axis, t.turn + t.spin * flying); if (t.phase === 'down') m.rotation.set(0, t.turn, Math.PI / 2);}
      else m.rotation.set(0, t.id * 1.7, 0);
      m.userData.body.material = t.type === 'can' ? labelMaterials[t.look % LABELS.length] : glassMaterials.find(([color]) => color === GLASS[t.look % GLASS.length])[1];
    }
    for (const type of ['can', 'bottle']) for (let i = used[type]; i < pool[type].length; i++) pool[type][i].visible = false;

    // Outlaw boards: up on their hinges, aiming, firing, or knocked flat.
    let boards = 0;
    for (const b of s.boards || []) {
      const m = boardPool[boards] ||= boardMesh(), spot = SPOTS[b.spot]; boards++;
      m.root.position.set(spot.x, spot.y, spot.z); m.root.rotation.y = Math.PI - spot.face; m.front.material = boardFronts[b.id % OUTLAWS.length];
      const rising = clamp((time - b.at) / B.rise, 0, 1), upright = rising < 1 ? ease(rising) * (1 + Math.sin(rising * Math.PI) * .12) : 1;
      const down = b.phase === 'shot' || b.phase === 'gone' ? clamp((time - b.hitAt) / (b.phase === 'shot' ? .22 : .35), 0, 1) : b.phase === 'bang' ? clamp((time - b.bangAt - .9) / .3, 0, 1) : 0;
      const up = upright * (1 - ease(down));
      m.root.visible = up > .01; m.hinge.rotation.x = -(1 - up) * Math.PI / 2;
      const warning = b.phase === 'up' ? clamp((time - (b.until - B.warn)) / B.warn, 0, 1) : 0;
      m.hinge.rotation.z = warning > 0 ? Math.sin(now * 38) * .025 * warning : 0;
      m.spark.material.opacity = warning > 0 ? (.4 + .6 * Math.abs(Math.sin(now * 14))) * warning : 0;
      const flag = b.phase === 'bang' ? clamp((time - b.bangAt) / .14, 0, 1) : 0;
      m.flag.visible = flag > 0; m.flag.scale.setScalar(Math.max(.001, flag * (1 + Math.sin(flag * Math.PI) * .25)));
    }
    for (let i = boards; i < boardPool.length; i++) boardPool[i].root.visible = false;

    // Stars and tumbleweeds.
    let stars = 0, weeds = 0;
    for (const st of s.stars || []) {
      const m = starPool[stars] ||= starMesh(), age = time - st.at, fall = clamp(age / TOWN_RULES.starFall, 0, 1), from = st.from || [st.x, 1.2, st.z]; stars++;
      const landed = fall >= 1, y = landed ? .42 + Math.sin(now * 3 + st.id) * .05 : from[1] + (.42 - from[1]) * fall + Math.sin(fall * Math.PI) * .8;
      m.star.position.set(landed ? st.x : from[0] + (st.x - from[0]) * fall, y, landed ? st.z : from[2] + (st.z - from[2]) * fall);
      m.star.rotation.y = now * 2.6 + st.id; m.star.scale.setScalar(.45 + .55 * fall);
      m.star.visible = age < TOWN_RULES.starLife - 2 || Math.floor(now * 9) % 2 === 0;
      m.glow.visible = landed && m.star.visible; m.glow.position.set(st.x, .014, st.z); m.glow.scale.setScalar(.9 + Math.sin(now * 4 + st.id) * .1);
    }
    for (let i = stars; i < starPool.length; i++) starPool[i].star.visible = starPool[i].glow.visible = false;
    const rolls = s.stage === 'play' ? ahead : 0;
    for (const w of s.weeds || []) {
      const m = weedPool[weeds] ||= weedMesh(), rolled = w.rolled + rolls * TOWN_RULES.weed.speed, y = tumbleHeight(rolled), down = y <= TUMBLE.radius + 1e-6; weeds++;
      m.visible = true; m.position.set(w.x + w.vx * rolls, y + (down ? Math.abs(Math.sin((w.roll + rolls * TOWN_RULES.weed.speed / TUMBLE.radius) * .9)) * .12 : 0), w.z + w.vz * rolls);
      m.quaternion.setFromAxisAngle(rolling.set(w.vz, 0, -w.vx).normalize(), w.roll + rolls * TOWN_RULES.weed.speed / TUMBLE.radius);
      if (s.stage === 'play' && down && random() < dt * 10) burst(1, [m.position.x, .05, m.position.z], () => ({vx: -w.vx * .2 + (random() - .5) * .5, vy: .3 + random() * .5, vz: -w.vz * .2 + (random() - .5) * .5, life: .5 + random() * .3, size: .05 + random() * .05, color: '#e6c79c', gravity: 1.2, drag: 2.4, puff: true}));
    }
    for (let i = weeds; i < weedPool.length; i++) weedPool[i].visible = false;

    // New effects: sound and pieces. Old ones from a state that was already running stay silent.
    const fresh = lastGame === s.round + ':' + s.id;
    let latestShot = null;
    for (const e of s.effects || []) {
      if (e.type === 'shot') latestShot = e;
      if (e.id <= lastEffect || !fresh || time - e.at >= .4) continue;
      if (e.type === 'shot') {
        if (e.gat) play('gat', (e.tracer ? 1.16 : .9) + random() * .16, .02); else play('gunshot');
        if (e.surface === 'crate') {play('thunk', undefined, .02); burst(22, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 3, vy: 1 + random() * 3, vz: (random() - .5) * 3, life: .6 + random() * .4, size: .02 + random() * .03, color: random() < .55 ? '#727d48' : random() < .5 ? '#e9b949' : '#3f4728', gravity: 7}));}
        if (e.surface === 'wood') {play('thunk', undefined, .02); burst(9, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 2.2, vy: random() * 2.4, vz: (random() - .5) * 2.2, life: .5 + random() * .3, size: .014 + random() * .016, color: random() < .5 ? '#a9764c' : '#6d482e', gravity: 7}));}
        if (e.surface === 'ground') {play('thud', undefined, .02); burst(12, [e.x, .04, e.z], () => ({vx: (random() - .5) * 1.3, vy: .5 + random() * 1.5, vz: (random() - .5) * 1.3, life: .6 + random() * .5, size: .04 + random() * .06, color: '#e6c79c', gravity: 1.6, drag: 2.4, puff: true}));}
      } else if (e.type === 'outlaw') {
        play('thunk', undefined, .02); play(e.quick ? 'ding' : 'tink', e.quick ? undefined : .8, .02);
        burst(20, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 3, vy: random() * 3, vz: (random() - .5) * 3, life: .6 + random() * .4, size: .02 + random() * .03, color: random() < .5 ? '#c8a070' : random() < .5 ? '#8d5f3d' : '#fff3b0', gravity: 7, flat: true}));
      } else if (e.type === 'can') {
        play('tink', Math.min(2, .85 + e.n * .12), .02);
        burst(10, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 3.4, vy: (random() - .2) * 3, vz: (random() - .5) * 3.4, life: .22 + random() * .2, size: .012 + random() * .012, color: random() < .6 ? '#fff3b0' : '#ffb347', gravity: 4}));
      } else if (e.type === 'bottle') {
        play('glass', undefined, .02); const tint = GLASS[e.look % GLASS.length];
        burst(18, [e.x, e.y, e.z], i => ({y: e.y + (random() - .5) * BOTTLE.height * .8, vx: (random() - .5) * 3.2, vy: random() * 2.6 + .2, vz: (random() - .5) * 3.2, life: .8 + random() * .5, size: .014 + random() * .024, color: i % 4 ? tint : '#f1fff4', gravity: 8, flat: true}));
      } else if (e.type === 'land') {play('clunk', undefined, .05); burst(Math.round(4 + e.hard * 6), [e.x, .04, e.z], () => ({vx: (random() - .5) * 1.1, vy: .3 + random() * .9, vz: (random() - .5) * 1.1, life: .5 + random() * .4, size: .03 + random() * .04, color: '#e6c79c', gravity: 1.4, drag: 2.6, puff: true}));}
      else if (e.type === 'board') play('board');
      else if (e.type === 'bang') {play('cork'); burst(10, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 1.2, vy: .4 + random() * .8, vz: (random() - .5) * 1.2, life: .7 + random() * .4, size: .05 + random() * .05, color: '#f3ead8', gravity: -.2, drag: 2.2, puff: true}));}
      else if (e.type === 'reload') play('reload', e.quick ? 1.8 : 1);
      else if (e.type === 'gatling') {unlockedAt = now; play('chime'); play('clunk', undefined, .02);}
      else if (e.type === 'grab') {play('ding', undefined, .02); burst(14, [e.x, .42, e.z], () => ({vx: (random() - .5) * 2.6, vy: 1 + random() * 2.4, vz: (random() - .5) * 2.6, life: .45 + random() * .3, size: .025 + random() * .03, color: random() < .7 ? '#ffd75e' : '#fff6cf', gravity: 5}));}
      else if (e.type === 'weed') {play('thud', undefined, .02); burst(22, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 3.4, vy: random() * 3.2, vz: (random() - .5) * 3.4, life: .6 + random() * .4, size: .02 + random() * .026, color: random() < .5 ? '#a3824f' : '#7a5c36', gravity: 6, flat: true}));}
      else if (e.type === 'ouch') {play('hurt'); hurtAt = now; hurtFrom = e.from || 0;}
      else if (e.type === 'weedin') play('whoosh');
      else if (e.type === 'lined') play(e.step === 'done' ? 'chime' : e.step === 0 ? 'ding' : e.step === -1 ? 'lose' : 'gunshot');
      else if (e.type === 'over') play(e.record ? 'win' : 'finish');
      else if (SOUND[e.type]) play(SOUND[e.type]);
    }
    lastEffect = Math.max(lastEffect, ...(s.effects || []).map(e => e.id), 0);
    if (!fresh) lastEffect = Math.max(0, ...(s.effects || []).map(e => e.id));
    lastGame = s.round + ':' + s.id;
    for (let i = bits.length - 1; i >= 0; i--) {
      const b = bits[i]; b.age += dt;
      if (b.age >= b.life) {bits.splice(i, 1); continue;}
      const drag = Math.exp(-(b.drag || 0) * dt);
      b.vx *= drag; b.vz *= drag; b.vy = b.vy * drag - b.gravity * dt; b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
      if (b.y < .012 && !b.puff) {b.y = .012; b.vy *= -.3; b.vx *= .6; b.vz *= .6;}
    }
    bitMesh.count = bits.length;
    bits.forEach((b, i) => {
      const k = b.age / b.life, size = b.puff ? b.size * (1 + k * 2.2) * (1 - k * k) : b.size * (1 - k * .5);
      bitPlace.set(b.x, b.y, b.z); bitScale.set(size, b.flat ? size * .25 : size, size); bitTurn.setFromAxisAngle(axis.set(.3, 1, .5).normalize(), b.age * 9 + i);
      bitMesh.setMatrixAt(i, bitMatrix.compose(bitPlace, bitTurn, bitScale)); bitMesh.setColorAt(i, bitColor.set(b.color));
    });
    bitMesh.instanceMatrix.needsUpdate = true; if (bitMesh.instanceColor) bitMesh.instanceColor.needsUpdate = true;

    // The gun: pointed where the crosshair is, kicked back by a shot, swaying a little as the
    // player walks. Not drawn while the gun is lined up, when the screen shows how to hold it.
    const shotAge = latestShot && fresh ? time - latestShot.at : 10, gat = s.gun === 'gatling';
    const tan = Math.tan(FOV * Math.PI / 360);
    wanted.set((aim[0] - .5) * 2 * tan * ASPECT * .5, (.5 - aim[1]) * 2 * tan * .5, -1).normalize();
    aimTurn.setFromUnitVectors(forward, wanted); arm.quaternion.slerp(aimTurn, 1 - Math.exp(-dt * 22));
    const kick = clamp(1 - shotAge / (gat ? .06 : .14), 0, 1) * (gat ? .4 : 1);
    // On a screen taller than 16:9 the view shows more above and below; the gun stays at its foot.
    const below = Math.tan(camera.fov * Math.PI / 360) / tan;
    arm.position.set(.25 + (aim[0] - .5) * .1 + Math.sin(stride * Math.PI * .5) * .012 * clamp(speed / 3, 0, 1), (-.24 - (aim[1] - .5) * .06 - Math.abs(bob) * .4 - (gat ? .03 : 0)) * below, -.52 + kick * .06);
    revolver.rotation.x = kick * .38; gatlingGun.rotation.x = kick * .08;
    revolver.visible = !gat; gatlingGun.visible = gat; if (gat) barrels.rotation.z += dt * (3 + 34 * (s.heat || 0));
    tip.position.set(0, gat ? 0 : .024, gat ? -.47 : -.24);
    flash.position.copy(tip.position); flash.material.opacity = shotAge < .05 && live ? .95 * (1 - shotAge / .05) : 0; flash.scale.setScalar(.035 + .05 * clamp(shotAge / .05, 0, 1));
    rig.visible = !(lining && s.mode === 'remote' && s.motion?.receiving) && s.stage !== 'over';
    camera.updateMatrixWorld(true); tip.getWorldPosition(muzzle);
    const hot = !!latestShot?.tracer, trail = hot ? .09 : .06;
    tracer.visible = shotAge < trail && live && rig.visible; tracerMaterial.color.set(hot ? '#ff8a3c' : '#fff0c0');
    if (tracer.visible) {
      target.set(latestShot.x, latestShot.y, latestShot.z);
      const span = target.clone().sub(muzzle);
      tracer.position.copy(muzzle).addScaledVector(span, .5); tracer.scale.set(1, span.length(), 1);
      tracer.quaternion.copy(turn.setFromUnitVectors(axis.set(0, 1, 0), span.normalize())); tracerMaterial.opacity = (hot ? .9 : .6) * (1 - shotAge / trail);
    }
    sun.position.set(look.x + sunDirection.x * 40, sunDirection.y * 40, look.z + sunDirection.z * 40); sun.target.position.set(look.x, 0, look.z); sun.target.updateMatrixWorld();

    renderer.clear(); renderer.render(scene, camera); renderer.clearDepth(); renderer.render(held, camera);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, rw, rh, 0, 0, width, height);
    if (options.gameplayOnly) return;
    overlay(ctx, s, {width, height, time, now, lining, live, shotAge, turn: first ? looked.turn : s.hero.wy || 0});
  }

  function overlay(ctx, s, {width, height, time, now, lining, live, shotAge, turn = 0}) {
    const unit = field.h / 720, compact = width / height < 1.2, on = s.mode === 'remote' && s.motion?.receiving;
    ctx.save();
    if (s.stage === 'over' || s.stage === 'paused') {ctx.fillStyle = '#1a0f0a4d'; ctx.fillRect(0, 0, width, height);}
    // A tumbleweed that got through: dust at the edge it came from.
    const hurt = clamp(1 - (now - hurtAt) / .6, 0, 1);
    if (hurt > 0) {const g = ctx.createRadialGradient(width / 2, height / 2, Math.min(width, height) * .3, width / 2, height / 2, Math.max(width, height) * .7); g.addColorStop(0, 'rgba(201,160,110,0)'); g.addColorStop(1, `rgba(201,160,110,${.7 * hurt})`); ctx.fillStyle = g; ctx.fillRect(0, 0, width, height);}
    void hurtFrom;

    // Points rise from what was hit.
    for (const e of s.effects || []) {
      const age = time - e.at;
      if (!['can', 'bottle', 'grab', 'weed', 'outlaw', 'bang'].includes(e.type) || age < 0 || age > .9 || !e.points) continue;
      const at = seen([e.x, (e.y ?? .5) + .4 + age * .8, e.z]);
      if (!at) continue;
      ctx.globalAlpha = clamp((.9 - age) / .3, 0, 1); ctx.font = `800 ${Math.round((e.n > 1 || e.quick || e.points < 0 ? 36 : 30) * unit)}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 5 * unit; ctx.strokeStyle = '#3a2418'; const words = e.n > 1 ? `×${e.n}  +${e.points}` : e.quick ? `QUICK +${e.points}` : e.points > 0 ? `+${e.points}` : String(e.points);
      ctx.strokeText(words, ...at); ctx.fillStyle = e.points < 0 ? '#ff9c8c' : e.n > 1 || e.type === 'grab' || e.quick ? GOLD : PAPER; ctx.fillText(words, ...at);
    }
    ctx.globalAlpha = 1;

    // Boards up: a ring over each in sight that empties as its time runs out, and an arrow at the
    // side of the screen for each out of sight. Tumbleweeds on their way get a dusty arrow.
    if (s.stage === 'play') {
      const arrows = [];
      for (const b of s.boards || []) {
        if (b.phase !== 'up') continue;
        const spot = SPOTS[b.spot], [u, v, depth] = seeFrom(sight, boardMiddle(spot)), left = clamp((b.until - time) / (b.until - b.at), 0, 1), urgent = b.until - time < B.warn;
        if (depth > .3 && u > .02 && u < .98 && v > .02 && v < .98) {
          const [x, y] = onField(u, seeFrom(sight, [spot.x, spot.y + BOARD.height + .18, spot.z])[1]), r = 13 * unit;
          ctx.lineWidth = 5 * unit; ctx.strokeStyle = '#2b1a12aa'; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
          ctx.lineWidth = 3.4 * unit; ctx.strokeStyle = urgent && Math.floor(now * 8) % 2 ? PAPER : urgent ? RED : GOLD; ctx.beginPath(); ctx.arc(x, y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * left); ctx.stroke();
        } else arrows.push({angle: turnTo(Math.atan2(spot.x - sight.eye[0], -(spot.z - sight.eye[2])), s.hero.yaw), v: depth > .3 ? clamp(v, .25, .75) : .5, color: urgent ? RED : GOLD, urgent, left, board: true});
      }
      for (const w of s.weeds || []) {
        if (w.rolled > w.length) continue;
        const [u, v, depth] = seeFrom(sight, [w.x, tumbleHeight(w.rolled), w.z]);
        if (!(depth > .3 && u > .02 && u < .98)) arrows.push({angle: turnTo(Math.atan2(w.x - sight.eye[0], -(w.z - sight.eye[2])), s.hero.yaw), v: depth > .3 ? clamp(v, .3, .8) : .62, color: '#e6c79c', left: 1, board: false});
      }
      for (const a of arrows) {
        const side = a.angle < 0 ? -1 : 1, pulse = a.urgent ? 1 + Math.sin(now * 16) * .12 : 1, size = 30 * unit * pulse;
        const x = side < 0 ? Math.max(0, field.x) + 38 * unit : Math.min(width, field.x + field.w) - 38 * unit, [, y] = onField(.5, a.v);
        ctx.save(); ctx.translate(x, y); ctx.scale(side, 1);
        ctx.beginPath(); ctx.moveTo(size * .9, 0); ctx.lineTo(-size * .2, -size * .75); ctx.lineTo(-size * .2, -size * .3); ctx.lineTo(-size * .8, -size * .3); ctx.lineTo(-size * .8, size * .3); ctx.lineTo(-size * .2, size * .3); ctx.lineTo(-size * .2, size * .75); ctx.closePath();
        ctx.lineJoin = 'round'; ctx.lineWidth = 6 * unit; ctx.strokeStyle = '#2b1a12'; ctx.stroke(); ctx.fillStyle = a.color; ctx.fill();
        ctx.restore();
        if (a.board) {ctx.lineWidth = 4 * unit; ctx.strokeStyle = a.color; ctx.beginPath(); ctx.arc(x - side * 4 * unit, y, 40 * unit, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * a.left); ctx.stroke();}
      }
    }

    // Lining the gun up: three targets, one at a time, and how to hold the phone.
    if (lining && on) {
      const targets = lineupTargets(s);
      drawLineup(ctx, {field, width, height, compact, unit, now, stage: s.stage, stageAt, targets, names: targets.map(cornerName), side: s.hand === 'left' ? -1 : 1, pad: true});
    }

    // The results: a star to shoot for the next round and the plate of the shot assist.
    if (s.stage === 'over') {
      const [sx, sy] = onField(MENU.star.u, MENU.star.v), sr = MENU.star.r * field.h, bobbing = Math.sin(now * 2.4) * 4 * unit;
      ctx.shadowColor = '#0009'; ctx.shadowBlur = 18 * unit; ctx.fillStyle = '#3a2418'; ctx.beginPath(); ctx.arc(sx, sy + bobbing, sr, 0, Math.PI * 2); ctx.fill(); ctx.shadowColor = 'transparent';
      ctx.strokeStyle = GOLD; ctx.lineWidth = 5 * unit; ctx.beginPath(); ctx.arc(sx, sy + bobbing, sr * .9, 0, Math.PI * 2); ctx.stroke();
      star(ctx, sx, sy + bobbing, sr * .62, GOLD);
      const [ax, ay] = onField(MENU.assist.u, MENU.assist.v), ar = MENU.assist.r * field.h;
      ctx.shadowColor = '#0009'; ctx.shadowBlur = 14 * unit; ctx.fillStyle = s.assist ? '#4f8a57' : '#7b5a48'; ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fill(); ctx.shadowColor = 'transparent';
      ctx.strokeStyle = PAPER; ctx.lineWidth = 3 * unit; ctx.beginPath(); ctx.arc(ax, ay, ar * .88, 0, Math.PI * 2); ctx.stroke();
      text(ctx, 'ASSIST', ax, ay - 11 * unit, 15 * unit, 800, PAPER, 'center'); text(ctx, s.assist ? 'ON' : 'OFF', ax, ay + 12 * unit, 24 * unit, 800, PAPER, 'center');
    }

    // The crosshair, always on the screen once the gun is live: gold when a shot would hit.
    if (live && !lining) {
      const gatling = s.gun === 'gatling', heat = gatling ? s.heat || 0 : 0, locked = !!s.lock;
      const [x, y] = cross, spread = 1 + clamp(1 - shotAge / .16, 0, 1) * (gatling ? .2 : .55) + heat * .8, r = (gatling ? 21 : 17) * unit * spread * (locked ? .86 : 1), reloading = s.stage === 'play' && s.reload > 0;
      for (const [color, lw] of [['#2b1a12', (locked ? 8 : 6.5) * unit], [reloading ? '#f3c9a0' : locked ? GOLD : PAPER, (locked ? 4 : 2.8) * unit]]) {
        ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {ctx.beginPath(); ctx.moveTo(x + dx * r * .62, y + dy * r * .62); ctx.lineTo(x + dx * r * 1.5, y + dy * r * 1.5); ctx.stroke();}
      }
      ctx.fillStyle = '#2b1a12'; ctx.beginPath(); ctx.arc(x, y, 4.2 * unit, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e2452f'; ctx.beginPath(); ctx.arc(x, y, 2.6 * unit, 0, Math.PI * 2); ctx.fill();
      if (reloading) {ctx.strokeStyle = GOLD; ctx.lineWidth = 4 * unit; ctx.beginPath(); ctx.arc(x, y, r * 1.95, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - s.reload / (s.reloadTime || RULES.reload))); ctx.stroke();}
      // Pointed past a side of the screen (or a finger held at a side of the glass), the view
      // turns on: chevrons by the crosshair say which way.
      if (s.mode === 'remote' && s.stage !== 'over') {
        for (const [d, dx, dy] of [[turn, 1, 0]]) {
          const k = clamp(Math.abs(d) / TOWN_RULES.turn.most, 0, 1);
          if (k <= .02) continue;
          const sx = Math.sign(d) * dx, sy = Math.sign(d) * dy;
          ctx.globalAlpha = .35 + .65 * k; ctx.lineWidth = 4 * unit; ctx.strokeStyle = GOLD; ctx.lineJoin = 'round';
          for (let i = 0; i < 2; i++) {
            const o = r * 2.1 + i * 11 * unit + (now * 40 % 11) * unit * k;
            ctx.beginPath(); ctx.moveTo(x + sx * o - sy * 8 * unit - sx * 6 * unit, y + sy * o - sx * 8 * unit - sy * 6 * unit); ctx.lineTo(x + sx * o, y + sy * o); ctx.lineTo(x + sx * o + sy * 8 * unit - sx * 6 * unit, y + sy * o + sx * 8 * unit - sy * 6 * unit); ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
      }
    }

    // The countdown, and what the stick does.
    if (s.stage === 'countdown') {
      const n = Math.max(1, Math.ceil(s.count - 1e-9)), k = 1 - (s.count - Math.floor(s.count - 1e-9)), [x, y] = onField(.5, .44);
      ctx.globalAlpha = clamp((1 - k) / .25, 0, 1); ctx.font = `800 ${Math.round(190 * unit * (1.25 - ease(k * 3) * .25))}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round'; ctx.lineWidth = 16 * unit; ctx.strokeStyle = '#3a2418'; ctx.strokeText(n, x, y); ctx.fillStyle = PAPER; ctx.fillText(n, x, y); ctx.globalAlpha = 1;
      text(ctx, s.after === 'resume' ? 'Back in the round in' : 'Get ready', x, y - 130 * unit, 30 * unit, 800, PAPER, 'center');
      if (s.after !== 'resume') loud(ctx, s.mode === 'remote' ? 'Try the stick under your other thumb: it walks' : s.mode === 'gamepad' ? 'The left stick walks, the right stick looks about' : 'Up and down walk, left and right turn', x, y + 150 * unit, 30 * unit, GOLD);
    }
    if (now - unlockedAt < 1.9 && s.gun === 'gatling') {
      const [x, y] = onField(.5, .34), k = (now - unlockedAt) / 1.9;
      ctx.globalAlpha = clamp((1 - k) / .2, 0, 1); ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      ctx.font = `800 ${Math.round(96 * unit * (1 + ease(k * 4) * .08))}px ${FONT}`; ctx.lineWidth = 12 * unit; ctx.strokeStyle = '#3a2418'; ctx.strokeText('GATLING GUN', x, y); ctx.fillStyle = GOLD; ctx.fillText('GATLING GUN', x, y);
      ctx.font = `800 ${Math.round(34 * unit)}px ${FONT}`; ctx.lineWidth = 7 * unit; ctx.strokeText(`Hold FIRE  ·  ${RULES.gatling.shots} shots`, x, y + 78 * unit); ctx.fillStyle = PAPER; ctx.fillText(`Hold FIRE  ·  ${RULES.gatling.shots} shots`, x, y + 78 * unit);
      ctx.globalAlpha = 1;
    }
    const go = (s.effects || []).findLast?.(e => e.type === 'go');
    if (go && time - go.at < .7 && s.stage === 'play') {
      const [x, y] = onField(.5, .44), k = (time - go.at) / .7;
      ctx.globalAlpha = 1 - k; ctx.font = `800 ${Math.round(150 * unit * (1 + k * .3))}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineWidth = 12 * unit; ctx.strokeStyle = '#3a2418'; ctx.strokeText('GO!', x, y); ctx.fillStyle = GOLD; ctx.fillText('GO!', x, y); ctx.globalAlpha = 1;
    }
    const bang = (s.effects || []).findLast?.(e => e.type === 'bang');
    if (bang && time - bang.at < .8 && s.stage === 'play') {
      const k = (time - bang.at) / .8, at = seen([bang.x, bang.y + .3, bang.z]) || onField(.5, .3);
      ctx.globalAlpha = 1 - k; loud(ctx, 'BANG!', at[0], clamp(at[1], field.y + 60 * unit, field.y + field.h - 60 * unit), 64 * unit * (1 + ease(k * 3) * .2), '#ffb4a8'); ctx.globalAlpha = 1;
    }
    ctx.restore();

    // Panels.
    ctx.save();
    const status = !s.connected ? 'RECONNECTING' : lining ? 'LINING UP' : s.stage === 'paused' ? 'PAUSED' : s.mode === 'gamepad' ? 'GAMEPAD' : s.mode === 'keyboard' ? 'KEYBOARD' : on ? 'MOTION ON' : 'TOUCH';
    const seconds = Math.ceil(s.clock - 1e-9), clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const behind = (s.boards || []).some(b => b.phase === 'up' && (() => {const [u, , depth] = seeFrom(sight, boardMiddle(SPOTS[b.spot])); return !(depth > .3 && u > 0 && u < 1);})());
    const turning = s.mode === 'remote' ? 'The view follows your phone. To turn round, point past a side of the screen.' : s.mode === 'gamepad' ? 'The right stick turns. Follow the arrows to the outlaws.' : 'Left and right turn. Follow the arrows to the outlaws.';
    const help = lining ? 'CALIBRATE on your phone starts the three targets again.' : s.stage === 'over' ? 'Shoot the star to play again.' : s.stage === 'paused' ? 'Press START to go on.'
      : s.clock > TOWN_RULES.round - 16 || behind ? turning
      : s.crate && s.stage === 'play' ? 'Shoot the green crate by the store: a gatling gun with 200 shots.'
      : s.gun === 'gatling' ? 'Hold FIRE. The rounds scatter more as the barrels heat up.' : 'Shot outlaws and cans drop stars: walk over them.';
    const tally = (x, y, label, value, size) => {text(ctx, label, x, y, 10, 800, '#e7c9a4'); text(ctx, value, x, y + 25, size, 800, PAPER);};
    function noMotion(x, y, w) {
      panel(ctx, x, y, w, 232, '#fff8eafc', 18);
      text(ctx, 'Aim by pointing your phone', x + 22, y + 34, 21, 800);
      const ty = wrap(ctx, s.motion?.tilt === 'unavailable' ? 'This phone has no motion sensors here.' : s.motion?.tilt === 'denied' ? 'Allow motion in your browser, then tap MOTION on your phone.' : 'Tap MOTION on your phone and allow motion access.', x + 22, y + 78, w - 44, 18);
      wrap(ctx, 'Or drag the aim glass on your phone and press FIRE to start.', x + 22, ty + 12, w - 44, 16, MUTED);
    }
    function chambers(x, y, r) {
      if (s.gun === 'gatling') {
        const left = s.reload > 0 ? 1 - s.reload / (s.reloadTime || RULES.gatling.reload) : s.ammo / RULES.gatling.shots;
        ctx.fillStyle = DARK; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#5a4034'; ctx.lineWidth = r * .16; ctx.beginPath(); ctx.arc(x, y, r * .8, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = s.reload > 0 ? '#e7c9a4' : '#e9b949'; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(x, y, r * .8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(left, 0, 1)); ctx.stroke(); ctx.lineCap = 'butt';
        text(ctx, s.reload > 0 ? '···' : s.ammo, x, y + r * .04, r * .56, 800, PAPER, 'center');
        return;
      }
      const spin = s.reload > 0 ? (1 - s.reload / (s.reloadTime || RULES.reload)) * Math.PI * 2 : 0;
      ctx.fillStyle = DARK; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#e7c9a4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r - 3, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < RULES.shots; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 3 + spin, loaded = s.reload > 0 ? false : i < s.ammo;
        ctx.fillStyle = loaded ? '#e9b949' : '#5a4034'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * .58, y + Math.sin(a) * r * .58, r * .2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.fillStyle = '#e7c9a4'; ctx.beginPath(); ctx.arc(x, y, r * .12, 0, Math.PI * 2); ctx.fill();
    }
    function results(x, y, w) {
      panel(ctx, x, y, w, 222, '#fff8eaf5', 18);
      text(ctx, 'Time!', x + w / 2, y + 36, 30, 800, INK, 'center');
      text(ctx, s.score, x + w / 2, y + 88, 62, 800, '#c8402f', 'center'); text(ctx, s.score > 0 && s.score >= s.best ? 'A NEW BEST' : `BEST ${s.best}`, x + w / 2, y + 132, 13, 800, MUTED, 'center');
      const rate = s.shots ? Math.round(s.hits / s.shots * 100) : 0;
      text(ctx, `${s.hits} of ${s.shots} shots hit (${rate}%)`, x + w / 2, y + 166, 16, 600, INK, 'center');
      text(ctx, `${s.outlaws || 0} outlaw${s.outlaws === 1 ? '' : 's'} shot · ${s.grabbed || 0} star${s.grabbed === 1 ? '' : 's'}`, x + w / 2, y + 192, 16, 600, INK, 'center');
    }
    if (compact) {
      ctx.scale(width / 390, height / 844);
      panel(ctx, 14, 14, 362, 54, DARK, 12); text(ctx, 'Run and Gun Demo', 28, 34, 15, 800, PAPER); text(ctx, status, 28, 54, 11, 700, '#e7c9a4');
      tally(196, 26, 'TIME', clock, 19); tally(262, 26, 'SCORE', s.score, 19); tally(326, 26, 'BEST', s.best, 19);
      if (!(lining && on)) {panel(ctx, 14, 744, lining ? 362 : 300, 82, DARK, 12); const below = wrap(ctx, s.action, 26, 765, lining ? 340 : 278, 15, GOLD, 800);
        if (!lining) {wrap(ctx, help, 26, Math.max(below - 2, 786), 278, 10, '#ecd9bf', 500); chambers(346, 785, 28);}}
      if (lining && !on) noMotion(24, 88, 342); else if (s.stage === 'over') results(24, 80, 342);
    } else {
      ctx.scale(width / 1280, height / 720);
      if (!lining) {
        panel(ctx, 28, 24, 282, 60, DARK, 14); text(ctx, 'Run and Gun Demo', 46, 46, 24, 800, PAPER); text(ctx, status, 47, 69, 11, 800, '#e7c9a4');
        panel(ctx, 962, 24, 290, 60, DARK, 14);
        tally(984, 38, 'TIME', clock, 24); tally(1078, 38, 'SCORE', s.score, 24); tally(1172, 38, 'BEST', s.best, 24);
        panel(ctx, 324, 24, 624, 60, DARK, 14); text(ctx, s.action, 342, 46, 20, 800, GOLD); text(ctx, help, 342, 69, 13, 500, '#ecd9bf');
        chambers(1206, 652, 40);
      }
      if (lining && !on) noMotion(460, 190, 360);
      else if (s.stage === 'over') {
        results(440, 104, 400);
        text(ctx, 'Shoot the star to play again', 640, MENU.star.v * 720 + MENU.star.r * 720 + 24, 17, 800, PAPER, 'center');
        text(ctx, 'Shot assist', MENU.assist.u * 1280, MENU.assist.v * 720 + MENU.assist.r * 720 + 22, 15, 800, PAPER, 'center');
      } else if (s.stage === 'paused') {panel(ctx, 490, 300, 300, 74, '#fff8eaf5', 16); text(ctx, 'Paused', 640, 337, 30, 800, INK, 'center');}
    }
    ctx.restore();
  }

  return {draw,
    stats: () => ({renderer: 'run-and-gun-3d', calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, surface: [canvas.width, canvas.height], field: {...field}, crosshair: [...cross],
      eyes: [camera.position.x, camera.position.z], yaw: -camera.rotation.y, cans: pool.can.filter(m => m.visible).length, bottles: pool.bottle.filter(m => m.visible).length,
      boards: boardPool.filter(m => m.root.visible).length, stars: starPool.filter(m => m.star.visible).length, weeds: weedPool.filter(m => m.visible).length,
      gun: rig.visible ? (gatlingGun.visible ? 'gatling' : 'revolver') : null, pieces: bits.length, tracer: tracer.visible, sounds: {...played}}),
    dispose() {for (const g of geometries) g.dispose(); for (const m of materials) m.dispose(); for (const t of textures) t.dispose(); bitMesh.dispose(); renderer.dispose();}};
}

// Drawn before a game exists, such as on a game card: the square from the start, an outlaw in
// the saloon's upper window, cans on the porch rail and a star on the ground.
const PREVIEW = {id: 'run-and-gun-demo', variant: 'run', time: 10, round: 0, stage: 'play', mode: 'gamepad', connected: true, calibrated: true, motion: {tilt: 'off', receiving: false}, aim: [.52, .36], aimRate: [0, 0],
  ammo: 6, reload: 0, reloadTime: 1, score: 0, best: 0, shots: 0, hits: 0, streak: 0, clock: TOWN_RULES.round, assist: true, action: 'Shoot the outlaws before they shoot you.', effects: [], gun: 'revolver', crate: true, heat: 0, lock: 'outlaw',
  hero: {x: START.x, z: START.z, yaw: 0, pitch: .05, vx: 0, vz: 0, wy: 0, wp: 0, hurtAt: -10}, grabbed: 0, outlaws: 0, bangs: 0,
  boards: [{id: 1, spot: 1, phase: 'up', at: 8, until: 13, hitAt: null, bangAt: null}, {id: 2, spot: 5, phase: 'up', at: 9, until: 14, hitAt: null, bangAt: null}],
  stars: [{id: 9, x: -1.2, z: -2.5, at: 0, from: [-1.2, .5, -2.5]}], weeds: [],
  targets: SLOTS.map((at, slot) => ({id: 20 + slot, type: slot % 3 === 1 ? 'bottle' : 'can', phase: 'rest', born: -1, slot, x: at.x, y: at.top + (slot % 3 === 1 ? BOTTLE.height : CAN.height) / 2, z: at.z, vx: 0, vy: 0, vz: 0, turn: 0, spin: 0, axis: [0, 0, 1], hits: 0, look: slot}))};
