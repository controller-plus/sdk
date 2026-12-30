// Car Demo's TV scene. One offscreen WebGL canvas per TV canvas, composited into the host's 2D
// canvas with a small HUD on top. The ground, road, pads and ramps come from car-drive.mjs, so
// the wheels touch exactly what is drawn. Chunks stream in a few per frame within a time budget,
// and every GPU allocation has a fixed upper bound.
import * as T from '../../vendor/three/three.module.min.js';
import {CHUNK, RADIUS, ROWS, ROW, ROAD, FEATURES, columns, groundAt, roadX, roadY, roadU, surfaceAt, feature, rampHeight,
  chunkObjects, rockShape, cactusShape, guide, moment, KEYS, carMenu} from './car-drive.mjs';
import {demoMode, usesMotion} from './demo-common.mjs';
import {drawMenu, menuFoot} from './pause-menu.mjs';
import {GATES, gatesNear, nextGate, gateWords, gateAhead} from './car-gates.mjs';
import {hash} from './demo-world.mjs';
import {createVehicleSound} from './demo-sound.mjs';
import {renderGame} from './render.mjs';
// scene.mjs imports the catalogue too. Register after that import graph has settled.
queueMicrotask(() => import('./scene.mjs').then(({registerSceneRenderer}) =>
  registerSceneRenderer('car-3d', () => import('./car-scene.mjs'))));

const renderers = new WeakMap();
const FONT = '"Avenir Next", "Trebuchet MS", system-ui, sans-serif';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const TAU = Math.PI * 2;
const BUDGET_MS = 2.5, REBASE = 700, KEEP = RADIUS + 1;

export function renderCar(ctx, state, options = {}) {
  if (!state?.vehicle) return;
  let scene = renderers.get(ctx.canvas);
  if (!scene) {scene = createRenderer({sound: options.sound}); renderers.set(ctx.canvas, scene);}
  scene.draw(ctx, state, options);
}
export const carRenderStats = canvas => renderers.get(canvas)?.stats() || null;
export function disposeCarRenderer(canvas) {renderers.get(canvas)?.dispose(); renderers.delete(canvas);}

function canvasTexture(size, paint, repeat = true) {
  const c = document.createElement('canvas'); c.width = c.height = size;
  paint(c.getContext('2d'), size);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}
/** Merges a built group's meshes into one mesh per material (fewer draw calls, same look). */
function bake(group, track) {
  group.updateMatrixWorld(true);
  const inverse = new T.Matrix4().copy(group.matrixWorld).invert(), byMaterial = new Map();
  group.traverse(o => {
    if (!o.isMesh) return;
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    for (const name of Object.keys(g.attributes)) if (name !== 'position' && name !== 'normal') g.deleteAttribute(name);
    g.applyMatrix4(new T.Matrix4().multiplyMatrices(inverse, o.matrixWorld));
    if (!byMaterial.has(o.material)) byMaterial.set(o.material, []);
    byMaterial.get(o.material).push(g);
  });
  for (const child of [...group.children]) group.remove(child);
  for (const [material, list] of byMaterial) {
    const count = list.reduce((n, g) => n + g.attributes.position.count, 0), pos = new Float32Array(count * 3), nor = new Float32Array(count * 3);
    let at = 0;
    for (const g of list) {pos.set(g.attributes.position.array, at * 3); nor.set(g.attributes.normal.array, at * 3); at += g.attributes.position.count; g.dispose();}
    const merged = new T.BufferGeometry();
    merged.setAttribute('position', new T.BufferAttribute(pos, 3)); merged.setAttribute('normal', new T.BufferAttribute(nor, 3));
    merged.computeBoundingSphere(); track(merged);
    const mesh = new T.Mesh(merged, material); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh);
  }
}

export function createRenderer({maxPixels = 1920 * 1080, sound = null} = {}) {
  const audio = createVehicleSound({sound});
  let attachedCanvas = null, disposed = false;
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap;
  const world = new T.Scene(), camera = new T.PerspectiveCamera(58, 16 / 9, .3, 1400);
  world.add(camera);
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const geo = g => {geometries.add(g); return g;};
  const mat = (color, extras = {}) => {const m = new T.MeshStandardMaterial({color, roughness: .8, ...extras}); materials.add(m); return m;};
  const tex = t => {textures.add(t); return t;};

  // Light and sky: a warm afternoon over the sand.
  world.add(new T.HemisphereLight('#fff4dc', '#a08b67', 1.9));
  const sun = new T.DirectionalLight('#fff0cf', 2.8), sunTarget = new T.Object3D();
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {left: -18, right: 18, top: 18, bottom: -18, near: 1, far: 140});
  sun.shadow.bias = -.0006; sun.shadow.normalBias = .05;
  sun.target = sunTarget; world.add(sun, sunTarget);
  world.fog = new T.Fog('#efd8ae', 140, 600);
  const sky = new T.Mesh(geo(new T.SphereGeometry(1200, 32, 16)), new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false, toneMapped: false, uniforms: {top: {value: new T.Color('#3a8ed2')}, bottom: {value: new T.Color('#f4dcb0')}},
    vertexShader: 'varying vec3 direction; void main(){direction=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 direction; uniform vec3 top;uniform vec3 bottom;void main(){vec3 d=normalize(direction);float h=pow(max(d.y,0.),.5);vec3 c=mix(bottom,top,h);float glow=pow(1.-abs(d.y),10.);c+=vec3(.16,.09,.02)*glow;gl_FragColor=vec4(c,1.);\n#include <colorspace_fragment>\n}'
  }));
  materials.add(sky.material); sky.renderOrder = -1; world.add(sky);

  // Materials for the ground. Colours come from the vertices; the road has its own grain.
  const sandGrain = tex(canvasTexture(128, (c, n) => {
    const img = c.createImageData(n, n);
    for (let i = 0; i < n * n; i++) {const v = 222 + hash(i % n, i >> 7, 4) * 33; img.data.set([v, v, v, 255], i * 4);}
    c.putImageData(img, 0, 0);
  }));
  const terrainMat = mat('#ffffff', {vertexColors: true, roughness: 1, map: sandGrain});
  // 512 px over 4 m of road: about 128 texels per metre, so the grain stays fine near the camera.
  const asphalt = tex(canvasTexture(512, (c, n) => {
    c.fillStyle = '#6b665d'; c.fillRect(0, 0, n, n);
    for (let i = 0; i < 9000; i++) {const v = hash(i, 9, 3), x = hash(i, 1, 5) * n, y = hash(i, 2, 6) * n; c.fillStyle = v > .5 ? 'rgba(255,248,230,.11)' : 'rgba(20,18,14,.14)'; c.fillRect(x, y, 1 + v * 1.6, 1 + v * 1.6);}
    c.strokeStyle = 'rgba(30,26,20,.16)'; c.lineWidth = 1.4;
    for (let i = 0; i < 6; i++) {c.beginPath(); let x = hash(i, 3, 7) * n, y = hash(i, 4, 8) * n; c.moveTo(x, y); for (let k = 0; k < 7; k++) {x += (hash(i, k, 9) - .5) * 70; y += hash(k, i, 10) * 56; c.lineTo(x, y);} c.stroke();}
  }));
  const roadMat = mat('#ffffff', {map: asphalt, roughness: .92});
  const paint = mat('#f6efdc', {roughness: .6, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2});
  const chevrons = tex(canvasTexture(128, (c, n) => {
    c.fillStyle = '#ff8a1f'; c.fillRect(0, 0, n, n);
    c.fillStyle = '#ffe9a8';
    for (let k = 0; k < 2; k++) {const y = k * n / 2; c.beginPath(); c.moveTo(n * .12, y + n * .42); c.lineTo(n / 2, y + n * .1); c.lineTo(n * .88, y + n * .42); c.lineTo(n * .88, y + n * .3); c.lineTo(n / 2, y - n * .02); c.lineTo(n * .12, y + n * .3); c.fill();}
  }));
  const padMat = new T.MeshBasicMaterial({map: chevrons, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3}); materials.add(padMat);
  const stripes = tex(canvasTexture(128, (c, n) => {
    c.fillStyle = '#f2ead6'; c.fillRect(0, 0, n, n); c.fillStyle = '#e1572d';
    for (let k = -2; k < 4; k++) {c.beginPath(); c.moveTo(k * n / 2, 0); c.lineTo(k * n / 2 + n / 4, 0); c.lineTo(k * n / 2 + n / 4 + n / 2, n); c.lineTo(k * n / 2 + n / 2, n); c.fill();}
  }));
  const rampMat = mat('#ffffff', {map: stripes, roughness: .55});
  const rampSide = mat('#b5532f', {roughness: .7});
  // Lane gates: a pair of cones per gate, and a gold arch over the next one to drive through.
  const coneGeo = geo(new T.ConeGeometry(.5, 1.5, 14)), bandGeo = geo(new T.CylinderGeometry(.36, .43, .24, 14));
  const poleGeo = geo(new T.CylinderGeometry(.16, .16, 4.6, 8)), barGeo = geo(new T.BoxGeometry(1, .9, .16)), stripeGeo = geo(new T.PlaneGeometry(1, 1));
  const coneMat = mat('#ff6a1f', {roughness: .5}), bandMat = mat('#fff6e4', {roughness: .5});
  const archMat = mat('#ffd04a', {emissive: '#ffb21a', emissiveIntensity: .7, roughness: .4});
  const gateMeshes = Array.from({length: 6}, () => {
    const group = new T.Group();
    for (const side of [-1, 1]) {
      const cone = new T.Mesh(coneGeo, coneMat), band = new T.Mesh(bandGeo, bandMat);
      cone.position.set(side * GATES.posts, .62, 0); band.position.set(side * GATES.posts, .7, 0); cone.castShadow = true;
      group.add(cone, band);
    }
    world.add(group); group.visible = false;
    return group;
  });
  const arch = new T.Group();
  for (const side of [-1, 1]) {const pole = new T.Mesh(poleGeo, archMat); pole.position.set(side * GATES.posts, 2.3, 0); arch.add(pole);}
  const bar = new T.Mesh(barGeo, archMat); bar.scale.x = GATES.posts * 2 + .32; bar.position.y = 4.5; arch.add(bar);
  // A gold line painted across the gate's lane, so the lane reads from far down the road.
  const stripeMat = new T.MeshBasicMaterial({color: '#ffcf3a', polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4}); materials.add(stripeMat);
  const stripe = new T.Mesh(stripeGeo, stripeMat); stripe.rotation.x = -Math.PI / 2; stripe.scale.set(GATES.posts * 2, 1.4, 1); stripe.position.y = .04; arch.add(stripe);
  world.add(arch); arch.visible = false;

  // Desert objects share instanced meshes, repacked when chunks change.
  const green = mat('#5f8a5f'), tip = mat('#86a36b'), rockMat = mat('#b07a57'), post = mat('#f7f2e6', {roughness: .5});
  const reflector = mat('#ff7a2a', {emissive: '#ff5a00', emissiveIntensity: .6, roughness: .3});
  const pool = (geometry, material, capacity, shadow = false) => {
    const m = new T.InstancedMesh(geometry, material, capacity); m.count = 0; m.frustumCulled = false; m.castShadow = shadow; m.receiveShadow = true;
    world.add(m); return m;
  };
  const SLOTS = (2 * KEEP + 1) ** 2;
  const trunks = pool(geo(new T.CylinderGeometry(1, 1, 1, 8)), green, SLOTS * 16 * 5);
  const tips = pool(geo(new T.SphereGeometry(1, 7, 4)), tip, SLOTS * 16 * 3);
  const rocks = pool(geo(new T.DodecahedronGeometry(1, 0)), rockMat, SLOTS * 16);
  const posts = pool(geo(new T.BoxGeometry(.16, 1.05, .16).translate(0, .52, 0)), post, (2 * KEEP + 1) * 22);
  const caps = pool(geo(new T.BoxGeometry(.2, .2, .2).translate(0, 1.0, 0)), reflector, (2 * KEEP + 1) * 22);

  // The car: a little orange desert runabout with a roof rack.
  const box = (parent, material, x, y, z, w, h, d, r = .1) => {
    const s = new T.Shape(), x0 = -w / 2, y0 = -h / 2; r = Math.min(r, w / 2 - .001, h / 2 - .001);
    s.moveTo(x0 + r, y0); s.lineTo(x0 + w - r, y0); s.quadraticCurveTo(x0 + w, y0, x0 + w, y0 + r);
    s.lineTo(x0 + w, y0 + h - r); s.quadraticCurveTo(x0 + w, y0 + h, x0 + w - r, y0 + h);
    s.lineTo(x0 + r, y0 + h); s.quadraticCurveTo(x0, y0 + h, x0, y0 + h - r); s.lineTo(x0, y0 + r); s.quadraticCurveTo(x0, y0, x0 + r, y0);
    const g = new T.ExtrudeGeometry(s, {depth: d - .06, bevelEnabled: true, bevelSize: .03, bevelThickness: .03, bevelSegments: 2, steps: 1, curveSegments: 4});
    g.translate(0, 0, -d / 2 + .03);
    const m = new T.Mesh(g, material); m.position.set(x, y, z); parent.add(m); return m;
  };
  const sphere = new T.SphereGeometry(1, 14, 10), cylinder = new T.CylinderGeometry(1, 1, 1, 14), torus = new T.TorusGeometry(1, .26, 8, 22);
  const orb = (parent, material, x, y, z, sx, sy = sx, sz = sx) => {const m = new T.Mesh(sphere, material); m.position.set(x, y, z); m.scale.set(sx, sy, sz); parent.add(m); return m;};
  const tube = (parent, material, a, b, radius) => {
    const from = new T.Vector3(...a), to = new T.Vector3(...b), delta = to.clone().sub(from), m = new T.Mesh(cylinder, material);
    m.position.copy(from.clone().add(to).multiplyScalar(.5)); m.scale.set(radius, delta.length(), radius);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize()); parent.add(m); return m;
  };
  const white = mat('#fff5d9'), dark = mat('#263c43'), rubber = mat('#22292a'), chrome = mat('#c3d0c8', {metalness: .55, roughness: .3});
  const orange = mat('#d4582e', {roughness: .42, metalness: .12}), glass = mat('#3d6f7c', {roughness: .15, metalness: .4});
  const lamp = mat('#fff6dc', {emissive: '#fff1c4', emissiveIntensity: .35}), tail = mat('#c8322a', {emissive: '#ff2a12', emissiveIntensity: .25});
  const car = new T.Group(), body = new T.Group(); car.add(body); world.add(car);
  box(body, dark, 0, .59, 0, 1.8, .27, 3.8, .12);
  box(body, orange, 0, .93, 0, 1.88, .69, 3.68, .27);
  box(body, orange, 0, 1.15, 1.13, 1.81, .39, 1.2, .17);
  box(body, glass, 0, 1.64, -.31, 1.55, .91, 1.88, .27).rotation.x = -.055;
  box(body, white, 0, 2.09, -.35, 1.67, .17, 1.9, .08);
  for (const side of [-1, 1]) {
    box(body, orange, side * .79, 1.65, -.24, .075, .79, .09, .03);
    box(body, white, side * .81, 1.29, -.32, .055, .08, 1.68, .025);
    box(body, chrome, side * .958, 1.23, -.35, .055, .07, .25, .025);
    orb(body, dark, side * 1.03, 1.51, .49, .17, .1, .18).rotation.y = side * .3;
    orb(body, lamp, side * .6, 1.13, 1.89, .26, .19, .07);
    box(body, dark, side * .62, .79, -1.87, .38, .18, .07, .04);
    box(body, tail, side * .62, 1.14, -1.86, .31, .18, .07, .04);
    tube(body, chrome, [side * .58, 2.17, -1.12], [side * .58, 2.17, .25], .045);
    tube(body, chrome, [side * .45, .62, -1.95], [side * .45, .62, -2.2], .07);
  }
  box(body, dark, 0, .94, 1.89, .57, .18, .055, .04);
  box(body, chrome, 0, .7, 1.99, 1.99, .15, .14, .06);
  box(body, chrome, 0, .7, -2, 1.99, .15, .14, .06);
  box(body, mat('#4f7a5a'), 0, 2.25, -.58, 1.08, .34, .91, .08).rotation.y = .08;
  for (const x of [-.32, .32]) box(body, white, x, 2.43, -.58, .075, .025, .97, .012);
  bake(body, geo);
  const hubs = [], spinners = [];
  for (const x of [-.98, .98]) for (const z of [-1.15, 1.18]) {
    const hub = new T.Group(); hub.position.set(x, .49, z); car.add(hub); hubs.push(hub);
    const tire = new T.Mesh(torus, rubber); tire.scale.setScalar(.39); tire.rotation.y = Math.PI / 2; tire.castShadow = true; hub.add(tire);
    const spin = new T.Group(); hub.add(spin); spinners.push(spin);
    const rim = new T.Mesh(cylinder, white); rim.scale.set(.25, .28, .25); rim.rotation.z = Math.PI / 2; spin.add(rim);
    for (const a of [0, Math.PI / 3, Math.PI * 2 / 3]) box(spin, chrome, 0, 0, 0, .3, .05, .48, .02).rotation.x = a;
    box(spin, dark, 0, 0, 0, .33, .1, .1, .035);
    bake(spin, geo);
  }
  geo(torus); [sphere, cylinder].forEach(g => g.dispose());
  // Nitro flames out of the twin exhausts.
  const flameMat = new T.MeshBasicMaterial({color: '#ff8f2e', transparent: true, opacity: .9, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false}); materials.add(flameMat);
  const coreMat = new T.MeshBasicMaterial({color: '#fff1b8', transparent: true, opacity: .95, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false}); materials.add(coreMat);
  const flameShape = geo(new T.ConeGeometry(.24, 1, 10, 1, true).rotateX(-Math.PI / 2).translate(0, 0, -.5));
  const glowMat = new T.SpriteMaterial({color: '#ff9a3c', transparent: true, opacity: .9, blending: T.AdditiveBlending, depthWrite: false, toneMapped: false}); materials.add(glowMat);
  const flames = [-1, 1].map(side => {
    const f = new T.Group(); f.position.set(side * .45, .62, -2.2); car.add(f);
    const outer = new T.Mesh(flameShape, flameMat), core = new T.Mesh(flameShape, coreMat); core.scale.set(.5, .5, .6); f.add(outer, core);
    return f;
  });
  const glows = [-1, 1].map(side => {const g = new T.Sprite(glowMat); g.position.set(side * .45, .66, -2.35); g.scale.setScalar(1.3); car.add(g); return g;});

  // Dust, tyre smoke and cactus pieces live in the world; speed lines ride on the camera.
  const puff = tex(canvasTexture(64, (c, n) => {
    const g = c.createRadialGradient(n / 2, n / 2, 0, n / 2, n / 2, n / 2);
    g.addColorStop(0, 'rgba(255,255,255,.85)'); g.addColorStop(.45, 'rgba(255,255,255,.4)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, n, n);
  }, false));
  glowMat.map = puff;
  const smokeMat = new T.MeshBasicMaterial({map: puff, transparent: true, opacity: .55, depthWrite: false}); materials.add(smokeMat);
  const SMOKE = 96, smoke = new T.InstancedMesh(geo(new T.PlaneGeometry(1, 1)), smokeMat, SMOKE);
  smoke.frustumCulled = false; smoke.instanceColor = new T.InstancedBufferAttribute(new Float32Array(SMOKE * 3).fill(1), 3); world.add(smoke);
  const particles = Array.from({length: SMOKE}, () => ({age: 9, life: 1, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 1, r: 1, g: 1, b: 1}));
  let nextParticle = 0;
  const shardMat = mat('#5f8a5f'), SHARDS = 36, shards = new T.InstancedMesh(geo(new T.BoxGeometry(.35, .9, .35)), shardMat, SHARDS);
  shards.frustumCulled = false; shards.count = 0; world.add(shards);
  const pieces = Array.from({length: SHARDS}, () => ({age: 9, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, spin: 0, s: 1}));
  let nextPiece = 0, smashSeen = 0;

  const dummy = new T.Object3D(), q = new T.Quaternion(), e = new T.Euler(), m4 = new T.Matrix4(), v3 = new T.Vector3(), s3 = new T.Vector3();
  const chunks = new Map(), queue = [];
  let seed = null, originX = 0, originZ = 0, packed = false, centre = '', cameraReady = false, lastRender = 0;
  let camYaw = 0, fovKick = 0, building = 0, buildMs = 0, smashKeys = new Set();
  const previous = {x: 0, z: 0, camera: 0};
  const target = new T.Vector3(), wanted = new T.Vector3(), look = new T.Vector3();

  const sand1 = new T.Color('#d79c5e'), sand2 = new T.Color('#f0cf96'), shoulder = new T.Color('#e9d3a6'), color = new T.Color();
  function worldY(x, z) {return groundAt(x - roadX(z), z, seed);}
  function buildChunk(cu, cz) {
    const cols = columns(cu), nc = cols.length, nr = ROWS + 1, z0 = cz * CHUNK, ax = cu * CHUNK + roadX(z0), az = z0;
    const pos = new Float32Array(nc * nr * 3), nor = new Float32Array(nc * nr * 3), col = new Float32Array(nc * nr * 3), uv = new Float32Array(nc * nr * 2);
    for (let j = 0; j < nr; j++) {
      const z = z0 + j * ROW, rx = roadX(z);
      for (let k = 0; k < nc; k++) {
        const u = cols[k], x = u + rx, y = Math.fround(groundAt(u, z, seed)), i = j * nc + k;
        pos[i * 3] = x - ax; pos[i * 3 + 1] = y; pos[i * 3 + 2] = z - az;
        const dx = worldY(x - 1, z) - worldY(x + 1, z), dz = worldY(x, z - 1) - worldY(x, z + 1), len = Math.hypot(dx, 2, dz);
        nor[i * 3] = dx / len; nor[i * 3 + 1] = 2 / len; nor[i * 3 + 2] = dz / len;
        uv[i * 2] = x / 16; uv[i * 2 + 1] = z / 16;
        if (cu === 0 && Math.abs(u) <= ROAD.shoulder + .01) color.copy(shoulder);
        else color.copy(sand1).lerp(sand2, clamp(.5 + Math.sin(x / 53 + z / 79) * .2 + (y - roadY(z)) * .02, 0, 1));
        color.multiplyScalar(.95 + hash(k + cu * 40, j + cz * 40, seed) * .06);
        col[i * 3] = color.r; col[i * 3 + 1] = color.g; col[i * 3 + 2] = color.b;
      }
    }
    const index = [];
    for (let j = 0; j < ROWS; j++) for (let k = 0; k < nc - 1; k++) {
      if (cu === 0 && cols[k] === -ROAD.half) continue;
      const a = j * nc + k, b = a + nc;
      index.push(a, b, a + 1, b, b + 1, a + 1);
    }
    const g = geo(new T.BufferGeometry());
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3));
    g.setAttribute('color', new T.BufferAttribute(col, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2)); g.setIndex(index); g.computeBoundingSphere();
    const meshes = [new T.Mesh(g, terrainMat)];
    meshes[0].receiveShadow = true;
    if (cu === 0) meshes.push(...roadMeshes(z0, ax, az));
    const instances = chunkInstances(cu, cz, ax, az);
    return {cu, cz, ax, az, meshes, ...instances};
  }
  function strip(points, ax, az) {
    // points: [x, y, z, nx, ny, nz, u, v] quads as triangles, already in world space.
    const n = points.length / 8, pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
    for (let i = 0; i < n; i++) {
      pos[i * 3] = points[i * 8] - ax; pos[i * 3 + 1] = points[i * 8 + 1]; pos[i * 3 + 2] = points[i * 8 + 2] - az;
      nor[i * 3] = points[i * 8 + 3]; nor[i * 3 + 1] = points[i * 8 + 4]; nor[i * 3 + 2] = points[i * 8 + 5];
      uv[i * 2] = points[i * 8 + 6]; uv[i * 2 + 1] = points[i * 8 + 7];
    }
    const g = geo(new T.BufferGeometry());
    g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2));
    g.computeBoundingSphere(); return g;
  }
  function roadMeshes(z0, ax, az) {
    // The road plane is flat across and straight between rows, so paint sits exactly on it.
    const road = [], marks = [], rowNormal = z => {const d = (roadY(z + .5) - roadY(z - .5)); const l = Math.hypot(d, 1); return [0, 1 / l, -d / l];};
    const point = (list, u, z, j, lift, tu, tv) => {
      const zj = z0 + j * ROW, t = (z - zj) / ROW, cx = roadX(zj) + (roadX(zj + ROW) - roadX(zj)) * t, y = Math.fround(roadY(zj)) + (Math.fround(roadY(zj + ROW)) - Math.fround(roadY(zj))) * t;
      list.push(cx + u, y + lift, z, ...rowNormal(z), tu, tv);
    };
    const quad = (list, u0, u1, za, zb, j, lift, scale = 1) => {
      // Texture rows restart at each chunk (240 m is a whole number of 4 m tiles): small, exact UVs.
      const v0 = (za - z0) / 4 * scale, v1 = (zb - z0) / 4 * scale, a = u0 / 4, b = u1 / 4;
      point(list, u0, za, j, lift, a, v0); point(list, u0, zb, j, lift, a, v1); point(list, u1, za, j, lift, b, v0);
      point(list, u0, zb, j, lift, a, v1); point(list, u1, zb, j, lift, b, v1); point(list, u1, za, j, lift, b, v0);
    };
    for (let j = 0; j < ROWS; j++) {
      const za = z0 + j * ROW, zb = za + ROW;
      quad(road, -ROAD.half, ROAD.half, za, zb, j, 0);
      for (const side of [-1, 1]) quad(marks, side < 0 ? -(ROAD.half - .28) : ROAD.half - .46, side < 0 ? -(ROAD.half - .46) : ROAD.half - .28, za, zb, j, .012);
      quad(marks, -.12, .12, za + 2, za + 6.5, j, .012);
    }
    const roadMesh = new T.Mesh(strip(road, ax, az), roadMat), paintMesh = new T.Mesh(strip(marks, ax, az), paint);
    roadMesh.receiveShadow = paintMesh.receiveShadow = true;
    const list = [roadMesh, paintMesh];
    const k0 = Math.floor((z0 - FEATURES.first - FEATURES.rampAfter) / FEATURES.period) - 1, k1 = Math.ceil((z0 + CHUNK - FEATURES.first) / FEATURES.period) + 1;
    for (let k = k0; k <= k1; k++) {
      const f = feature(k);
      if (f.pad.z >= z0 && f.pad.z < z0 + CHUNK) list.push(padMesh(f.pad, ax, az));
      if (f.ramp.z >= z0 && f.ramp.z < z0 + CHUNK) list.push(...rampMeshes(f.ramp, ax, az));
    }
    return list;
  }
  const frame = (f, along, across) => [f.x + along * f.sin + across * f.cos, f.z + along * f.cos - across * f.sin];
  function padMesh(f, ax, az) {
    const list = [], steps = 4;
    for (let i = 0; i < steps; i++) for (const [a, b] of [[0, 1]]) {
      const l0 = f.length * i / steps, l1 = f.length * (i + 1) / steps, c0 = -f.half + a * 2 * f.half, c1 = -f.half + b * 2 * f.half;
      const corner = (l, c, tu, tv) => {const [x, z] = frame(f, l, c); list.push(x, surfaceAt(x, z, seed) + .03, z, 0, 1, 0, tu, tv);};
      corner(l0, c0, 0, l0 / 3); corner(l1, c0, 0, l1 / 3); corner(l0, c1, 1, l0 / 3);
      corner(l1, c0, 0, l1 / 3); corner(l1, c1, 1, l1 / 3); corner(l0, c1, 1, l0 / 3);
    }
    return new T.Mesh(strip(list, ax, az), padMat);
  }
  function rampMeshes(f, ax, az) {
    const top = [], sides = [], N = 12, M = 4;
    const at = (l, c) => {const [x, z] = frame(f, l, c); return [x, surfaceAt(x, z, seed) + rampHeight(f, x, z) + .02, z];};
    const base = (l, c) => {const [x, z] = frame(f, l, c); return [x, surfaceAt(x, z, seed) - .05, z];};
    for (let i = 0; i < N; i++) for (let k = 0; k < M; k++) {
      const l0 = f.length * i / N, l1 = f.length * (i + 1) / N, c0 = -f.half + 2 * f.half * k / M, c1 = -f.half + 2 * f.half * (k + 1) / M;
      const put = (l, c) => top.push(...at(l, c), 0, 1, 0, (c + f.half) / (2 * f.half), l / 4);
      put(l0, c0); put(l1, c0); put(l0, c1); put(l1, c0); put(l1, c1); put(l0, c1);
    }
    const wall = (p0, p1, p2, p3) => {for (const p of [p0, p1, p2, p1, p3, p2]) sides.push(...p, 0, 1, 0, 0, 0);};
    for (let i = 0; i < N; i++) {
      const l0 = f.length * i / N, l1 = f.length * (i + 1) / N;
      wall(base(l0, -f.half), base(l1, -f.half), at(l0, -f.half), at(l1, -f.half));
      wall(base(l1, f.half), base(l0, f.half), at(l1, f.half), at(l0, f.half));
    }
    for (let k = 0; k < M; k++) {
      const c0 = -f.half + 2 * f.half * k / M, c1 = -f.half + 2 * f.half * (k + 1) / M;
      wall(base(f.length, c0), base(f.length, c1), at(f.length, c0), at(f.length, c1));
    }
    const topGeometry = strip(top, ax, az), sideGeometry = strip(sides, ax, az);
    topGeometry.computeVertexNormals(); sideGeometry.computeVertexNormals();
    const a = new T.Mesh(topGeometry, rampMat), b = new T.Mesh(sideGeometry, rampSide);
    a.castShadow = b.castShadow = false; a.receiveShadow = b.receiveShadow = true;
    return [a, b];
  }
  function chunkInstances(cu, cz, ax, az) {
    // Matrices relative to the chunk anchor; repacking only adds the anchor's offset.
    const out = {trunks: [], tips: [], rocks: [], posts: [], cactusKeys: []};
    const put = (list, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) => {
      dummy.position.set(x - ax, y, z - az); dummy.scale.set(sx, sy, sz); dummy.rotation.set(rx, ry, rz); dummy.updateMatrix();
      list.push(...dummy.matrix.elements);
    };
    for (const o of chunkObjects(cu, cz, seed)) {
      if (o.type === 'rock') {const r = rockShape(o); put(out.rocks, r.center[0], r.center[1], r.center[2], ...r.axes, ...r.rotation); continue;}
      const {height} = cactusShape(o), s = o.scale, from = out.trunks.length;
      put(out.trunks, o.x, o.y + height / 2, o.z, .3 * s, height, .3 * s);
      for (const side of [-1, 1]) {
        put(out.trunks, o.x + side * .58 * s, o.y + height * .53, o.z, .22 * s, 1.15 * s, .22 * s, 0, 0, Math.PI / 2);
        put(out.trunks, o.x + side * 1.1 * s, o.y + height * .68, o.z, .21 * s, height * .3, .21 * s);
        put(out.tips, o.x + side * 1.1 * s, o.y + height * .83, o.z, .21 * s, .21 * s, .21 * s);
      }
      put(out.tips, o.x, o.y + height, o.z, .3 * s, .3 * s, .3 * s);
      out.cactusKeys.push([o.key, from / 16, (out.tips.length / 16) - 3]);
    }
    if (cu === 0) for (let z = Math.ceil(cz * CHUNK / 24) * 24; z < (cz + 1) * CHUNK; z += 24) for (const side of [-1, 1]) {
      const x = roadX(z) + side * (ROAD.shoulder + .9);
      put(out.posts, x, surfaceAt(x, z, seed) - .05, z, 1, 1, 1);
    }
    for (const key of ['trunks', 'tips', 'rocks', 'posts']) out[key] = new Float32Array(out[key]);
    return out;
  }
  function removeChunk(c) {for (const m of c.meshes) {world.remove(m); m.geometry.dispose(); geometries.delete(m.geometry);}}
  function place(c) {for (const m of c.meshes) {m.position.set(c.ax - originX, 0, c.az - originZ); if (!m.parent) world.add(m);}}
  function repack() {
    const fill = (mesh, field, skip) => {
      const array = mesh.instanceMatrix.array, capacity = mesh.instanceMatrix.count;
      let n = 0;
      for (const c of chunks.values()) {
        const source = c[field], dx = c.ax - originX, dz = c.az - originZ;
        for (let i = 0; i < source.length / 16 && n < capacity; i++) {
          if (skip?.(c, i)) continue;
          const at = n * 16; array.set(source.subarray(i * 16, i * 16 + 16), at); array[at + 12] += dx; array[at + 14] += dz; n++;
        }
      }
      mesh.count = n; mesh.instanceMatrix.needsUpdate = true;
    };
    const smashed = (field) => (c, i) => {
      if (!smashKeys.size) return false;
      for (const [key, trunk, tipStart] of c.cactusKeys) {
        if (!smashKeys.has(key)) continue;
        if (field === 'trunks' && i >= trunk && i < trunk + 5) return true;
        if (field === 'tips' && i >= tipStart && i < tipStart + 3) return true;
      }
      return false;
    };
    fill(trunks, 'trunks', smashed('trunks')); fill(tips, 'tips', smashed('tips')); fill(rocks, 'rocks'); fill(posts, 'posts'); fill(caps, 'posts');
    packed = true;
  }
  function reset(nextSeed) {
    for (const c of chunks.values()) removeChunk(c);
    chunks.clear(); queue.length = 0; seed = nextSeed; centre = ''; cameraReady = false; packed = false; smashKeys = new Set(); smashSeen = 0;
    for (const p of particles) p.age = 9; for (const p of pieces) p.age = 9;
  }
  function stream(p) {
    const cu = Math.round(roadU(p.x, p.z) / CHUNK), cz = Math.floor(p.z / CHUNK), key = `${cu}/${cz}`;
    if (Math.hypot(p.x - originX, p.z - originZ) > REBASE || !cameraReady) {
      const dx = p.x - originX, dz = p.z - originZ;
      originX = Math.round(p.x); originZ = Math.round(p.z);
      if (cameraReady) {camera.position.x -= Math.round(dx); camera.position.z -= Math.round(dz); look.x -= Math.round(dx); look.z -= Math.round(dz);
        for (const q of particles) {q.x -= Math.round(dx); q.z -= Math.round(dz);} for (const q of pieces) {q.x -= Math.round(dx); q.z -= Math.round(dz);}}
      for (const c of chunks.values()) place(c);
      packed = false;
    }
    if (key !== centre) {
      centre = key;
      for (const [id, c] of chunks) if (Math.abs(c.cu - cu) > KEEP || Math.abs(c.cz - cz) > KEEP) {removeChunk(c); chunks.delete(id); packed = false;}
      queue.length = 0;
      for (let dz = -RADIUS; dz <= RADIUS; dz++) for (let du = -RADIUS; du <= RADIUS; du++) if (!chunks.has(`${cu + du}/${cz + dz}`)) queue.push([cu + du, cz + dz, Math.max(Math.abs(du), Math.abs(dz)) + (dz < 0 ? .5 : 0)]);
      queue.sort((a, b) => a[2] - b[2]);
    }
    const started = performance.now();
    let built = 0;
    while (queue.length && (built === 0 || performance.now() - started < BUDGET_MS || (!cameraReady && queue[0][2] <= 1))) {
      const [u, z] = queue.shift(), c = buildChunk(u, z);
      chunks.set(`${u}/${z}`, c); place(c); built++; packed = false;
    }
    building = queue.length; buildMs = built ? performance.now() - started : 0;
    if (!packed) repack();
  }
  function emit(x, y, z, vx, vy, vz, life, size, tint) {
    const q = particles[nextParticle]; nextParticle = (nextParticle + 1) % SMOKE;
    q.age = 0; q.life = life; q.x = x; q.y = y; q.z = z; q.vx = vx; q.vy = vy; q.vz = vz; q.size = size; q.r = tint[0]; q.g = tint[1]; q.b = tint[2];
  }
  const DUST = [.86, .74, .55], SMOKE_TINT = [.93, .92, .9], BOOST_TINT = [1, .78, .45];
  let emitDebt = 0;

  function draw(ctx, s, options = {}) {
    if (disposed) throw new Error('Renderer was disposed.');
    if (!s?.vehicle) {renderGame(ctx, null, options); return;}
    attachedCanvas = ctx.canvas; renderers.set(ctx.canvas, api);
    const p = s.vehicle;
    audio.update(p.speed < 0 ? {...s, vehicle: {...p, speed: -p.speed}} : s);
    if (seed !== s.seed) reset(s.seed);
    stream(p);
    // Gates near the car; the arch marks the next one ahead.
    const near = gatesNear(p.z, 0, 2), ahead = nextGate(p);
    gateMeshes.forEach((m, i) => {
      const gt = near[i];
      m.visible = !!gt;
      if (!gt) return;
      m.position.set(gt.x - originX, surfaceAt(gt.x, gt.z, seed), gt.z - originZ); m.rotation.set(0, gt.heading, 0);
    });
    arch.visible = !!ahead && ahead.distance < 320;
    if (arch.visible) {const gt = ahead.gate; arch.position.set(gt.x - originX, surfaceAt(gt.x, gt.z, seed), gt.z - originZ); arch.rotation.set(0, gt.heading, 0);}
    const width = options.width ?? ctx.canvas.width, height = options.height ?? ctx.canvas.height;
    const factor = Math.min(1, Math.sqrt(maxPixels / (width * height))), w = Math.max(1, Math.round(width * factor)), h = Math.max(1, Math.round(height * factor));
    if (canvas.width !== w || canvas.height !== h) {renderer.setSize(w, h, false); camera.aspect = w / h;}
    const now = options.time ?? performance.now() / 1000, dt = clamp(now - lastRender, 0, .05); lastRender = now;
    const reduced = options.reducedMotion ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    const x = p.x - originX, z = p.z - originZ, speed = Math.abs(p.speed), travel = p.yaw + (p.drift || 0);
    // The car.
    car.position.set(x, p.y + (p.airborne ? 0 : p.suspension || 0), z);
    car.rotation.set(-p.pitch, p.yaw, -p.roll, 'YXZ');
    body.rotation.z = (p.steer || 0) * speed * .0012; body.position.y = (p.suspension || 0) * .3;
    hubs.forEach(hub => {hub.rotation.y = hub.position.z > 0 ? -(p.steer || 0) * .5 : 0;});
    spinners.forEach(spin => {spin.rotation.x = p.wheelSpin || 0;});
    const flame = p.boost ? .7 + .3 * Math.sin(now * 53) : 0;
    flames.forEach((f, i) => {f.visible = flame > 0 && !reduced; f.scale.set(1, 1, flame * (p.padTime > 0 ? 2.2 : 1.5) * (1 + .15 * Math.sin(now * 71 + i)));});
    glows.forEach((g, i) => {g.visible = flame > 0 && !reduced; g.scale.setScalar((p.padTime > 0 ? 1.7 : 1.2) * (.85 + .15 * Math.sin(now * 47 + i * 2)));});
    // Dust from the rear wheels, tyre smoke while sliding.
    const sin = Math.sin(p.yaw), cos = Math.cos(p.yaw);
    if (!reduced && dt > 0 && cameraReady) {
      const rate = (p.dust || 0) * 70 + (p.drifting ? 40 : 0) + (p.boost ? 10 : 0);
      emitDebt += rate * dt;
      while (emitDebt >= 1) {
        emitDebt -= 1;
        const side = nextParticle % 2 ? 1 : -1, wx = x + cos * side * .9 - sin * 1.4, wz = z - sin * side * .9 - cos * 1.4;
        const tint = p.drifting && !p.offroad ? SMOKE_TINT : p.boost && !p.offroad ? BOOST_TINT : DUST, spread = (hash(nextParticle, 7, Math.floor(now * 10)) - .5) * 3;
        emit(wx, p.y + .35, wz, -sin * speed * .12 + cos * spread, 1 + hash(nextParticle, 3, 1) * 1.5, -cos * speed * .12 - sin * spread, .9 + (p.drifting ? .6 : 0), .9 + speed * .03, tint);
      }
    }
    let alive = 0;
    for (const q of particles) {
      q.age += dt;
      if (q.age >= q.life) continue;
      q.x += q.vx * dt; q.y += q.vy * dt; q.z += q.vz * dt; q.vx *= .97; q.vz *= .97;
      const k = q.age / q.life, size = q.size * (1 + k * 2.6) * (1 - k * k);
      dummy.position.set(q.x, q.y, q.z); dummy.quaternion.copy(camera.quaternion); dummy.scale.set(size, size, 1); dummy.updateMatrix();
      smoke.setMatrixAt(alive, dummy.matrix); smoke.instanceColor.setXYZ(alive, q.r, q.g, q.b); alive++;
    }
    smoke.count = alive; smoke.instanceMatrix.needsUpdate = true; smoke.instanceColor.needsUpdate = true;
    // Smashed cacti break into pieces once, then stay gone.
    if ((p.lastSmash?.id || 0) !== smashSeen || p.smashed?.length !== smashKeys.size) {
      const fresh = (p.smashed || []).filter(c => !smashKeys.has(c.key));
      smashKeys = new Set((p.smashed || []).map(c => c.key)); packed = false;
      if (smashSeen && !reduced) for (const c of fresh) for (let i = 0; i < 6; i++) {
        const q = pieces[nextPiece]; nextPiece = (nextPiece + 1) % SHARDS;
        Object.assign(q, {age: 0, x: c.x - originX, y: c.y + 1 + i * .4, z: c.z - originZ, vx: Math.sin(c.yaw) * c.speed * .5 + (hash(i, 1, c.speed) - .5) * 8, vy: 5 + hash(i, 2, c.speed) * 7, vz: Math.cos(c.yaw) * c.speed * .5 + (hash(i, 3, c.speed) - .5) * 8, spin: hash(i, 4, 1) * 9, s: .7 + hash(i, 5, 2) * .6});
      }
      smashSeen = p.lastSmash?.id || 0;
    }
    let shown = 0;
    for (const q of pieces) {
      if (q.age > 1.8) continue;
      q.age += dt; q.vy -= 20 * dt; q.x += q.vx * dt; q.y = Math.max(q.y + q.vy * dt, (surfaceAt(q.x + originX, q.z + originZ, seed)) + .2); q.z += q.vz * dt;
      dummy.position.set(q.x, q.y, q.z); dummy.rotation.set(q.age * q.spin, q.age * q.spin * .7, 0); dummy.scale.setScalar(q.s * (1 - Math.max(0, q.age - 1.3) / .5)); dummy.updateMatrix();
      shards.setMatrixAt(shown++, dummy.matrix);
    }
    shards.count = shown; shards.instanceMatrix.needsUpdate = true;
    if (!packed) repack();
    padMat.map.offset.y = -(now * 1.6 % 1);
    // Camera: low behind the car, swinging with slides; the hood view sits on the roof.
    const jumped = cameraReady && Math.hypot(p.x - previous.x, p.z - previous.z) > 60, snap = !cameraReady || jumped || p.camera !== previous.camera;
    if (snap) camYaw = travel;
    else camYaw += Math.atan2(Math.sin(travel - camYaw), Math.cos(travel - camYaw)) * (1 - Math.exp(-dt * (p.speed < 0 ? 2 : 5)));
    const kick = p.padTime > 0 ? 1 : p.boosting ? .65 : 0;
    fovKick += (kick - fovKick) * (1 - Math.exp(-dt * (kick > fovKick ? 6 : 2.5)));
    if (p.camera === 1) {
      camera.fov = 70 + clamp(speed / 60, 0, 1) * 8 + (reduced ? 0 : fovKick * 6);
      wanted.set(x + sin * .3, p.y + 2.45 + (p.suspension || 0), z + cos * .3);
      target.set(x + Math.sin(p.yaw) * 20, p.y + 1.5 + Math.sin(-p.pitch) * 20, z + Math.cos(p.yaw) * 20);
      camera.position.copy(wanted); look.copy(target);
    } else {
      const distance = 7.4 + Math.min(speed, 60) * .028 + (p.airborne ? 1.5 : 0), rise = 2.7 + Math.min(speed, 60) * .008 + (p.airborne ? .8 : 0);
      camera.fov = 56 + clamp(speed / 60, 0, 1) * 14 + (reduced ? 0 : fovKick * 8);
      wanted.set(x - Math.sin(camYaw) * distance, p.y + rise, z - Math.cos(camYaw) * distance);
      target.set(x + Math.sin(camYaw) * 5, p.y + 1.15, z + Math.cos(camYaw) * 5);
      if (snap) {camera.position.copy(wanted); look.copy(target);}
      else {const a = 1 - Math.exp(-dt * 9); camera.position.lerp(wanted, a); look.lerp(target, 1 - Math.exp(-dt * 14));}
      camera.position.y = Math.max(camera.position.y, surfaceAt(camera.position.x + originX, camera.position.z + originZ, seed) + 1.2);
    }
    camera.updateProjectionMatrix();
    if (!reduced && (p.shake || 0) > 0) {camera.position.x += Math.sin(now * 91) * p.shake * .35; camera.position.y += Math.cos(now * 73) * p.shake * .28;}
    if (!reduced && p.offroad && speed > 5) camera.position.y += Math.sin(now * 37) * Math.min(.06, speed * .002);
    camera.lookAt(look); cameraReady = true; previous.x = p.x; previous.z = p.z; previous.camera = p.camera;
    // The sun sits behind the camera: it lights the car's back and lays its shadow ahead of it,
    // so a jump's height is easy to read.
    sky.position.copy(camera.position);
    const sx = Math.sin(camYaw), sz = Math.cos(camYaw);
    sunTarget.position.set(x, p.y, z); sun.position.set(x - sx * 55 + sz * 30, p.y + 110, z - sz * 55 - sx * 30);
    renderer.render(world, camera);
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(canvas, 0, 0, width, height);
    if (!options.gameplayOnly) hud(ctx, s, width, height, now);
    ctx.restore();
    last.calls = renderer.info.render.calls; last.triangles = renderer.info.render.triangles;
    last.w = w; last.h = h; last.x = x; last.y = p.y; last.z = z; last.dust = alive; last.pieces = shown; last.drawn = true;
  }
  // Built only when asked, so drawing a frame allocates no report.
  const last = {drawn: false, calls: 0, triangles: 0, w: 0, h: 0, x: 0, y: 0, z: 0, dust: 0, pieces: 0};
  const stats = () => last.drawn ? {kind: 'car', chunks: chunks.size, queued: building, buildMs: Math.round(buildMs * 100) / 100, chunk: centre,
    drawCalls: last.calls, triangles: last.triangles, geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, webgl: true,
    buffer: [last.w, last.h], fov: Math.round(camera.fov * 10) / 10, vehicle: [last.x, last.y, last.z], camera: camera.position.toArray(),
    frontWheels: hubs.filter(h => h.position.z > 0).map(h => h.rotation.y), dust: last.dust, flames: flames[0].visible, pieces: last.pieces,
    sound: audio.stats(), instances: {cactus: trunks.count, rocks: rocks.count, posts: posts.count}} : {};
  const api = {draw, stats, dispose() {
    if (disposed) return; disposed = true; audio.dispose(); if (attachedCanvas) renderers.delete(attachedCanvas);
    for (const c of chunks.values()) removeChunk(c); chunks.clear();
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose());
    for (const inst of [trunks, tips, rocks, posts, caps, smoke, shards]) inst.dispose();
    renderer.dispose(); renderer.forceContextLoss();
  }};
  return api;
}

// ---------------------------------------------------------------------------------------------
// HUD: speed and nitro top right, the live wheel and pedals bottom left, one line of help at the
// bottom, and short pop-ups for the moments. Everything sits on a 1280x720 frame.
function panel(ctx, x, y, w, h, r, fill) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();}
function text(ctx, value, x, y, size, weight, color, align = 'left', spacing = 0) {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle';
  if ('letterSpacing' in ctx) ctx.letterSpacing = `${spacing}px`;
  ctx.fillText(String(value), x, y);
  if ('letterSpacing' in ctx && spacing) ctx.letterSpacing = '0px';
}
const TONES = {warn: '#ffc35a', go: '#8fe3a0'};
const CHIPS = [['BOOST', 0], ['DRIFT', 2]];
const MOMENT_COLORS = {air: '#8fd8ff', pad: '#ffb347', drift: '#ff8ad8', drifting: '#ff8ad8', smash: '#9be37f', reset: '#fff4d6', flying: '#8fd8ff', gate: '#ffd04a', miss: '#fff4d6'};
// The gates panel, top left: the chain and points, and the next gate's lane and distance.
function gatesPanel(ctx, p, now) {
  const state = p.gates, ahead = gateAhead(p);
  if (!state || !ahead && !state.passed && !state.missed) return;
  panel(ctx, 28, 72, 300, ahead ? 82 : 52, 14, 'rgba(28,32,30,.74)');
  text(ctx, 'LANE GATES', 44, 90, 11, 800, '#ffd9a0', 'left', 1.6);
  text(ctx, state.score, 44, 115, 24, 800, '#fffaf0');
  ctx.font = `800 24px ${FONT}`; const scoreWidth = ctx.measureText(String(state.score)).width;
  const chain = Math.min(GATES.chainMax, state.chain);
  text(ctx, chain ? `CHAIN x${chain}` : 'NO CHAIN', 56 + scoreWidth, 116, 12, 800, chain ? '#ffd04a' : 'rgba(255,247,227,.6)', 'left', 1.2);
  if (state.bestChain > 1) text(ctx, `BEST x${Math.min(GATES.chainMax, state.bestChain)}`, 314, 90, 10, 800, 'rgba(255,247,227,.7)', 'right', 1.2);
  if (!ahead) return;
  ctx.fillStyle = ahead.inLane ? '#7fe08f' : '#ffd04a'; ctx.beginPath(); ctx.arc(50, 140, 5, 0, TAU); ctx.fill();
  const arrow = ahead.lane === 'LEFT' ? '◀' : '▶';
  text(ctx, ahead.inLane ? `In lane · gate in ${ahead.metres} m · +${ahead.worth}` : `${arrow} ${ahead.lane === 'LEFT' ? 'Left' : 'Right'} lane · ${ahead.metres} m · +${ahead.worth}`, 62, 140, 14, 700, '#fff8e8');
}
function hud(ctx, s, w, h, now) {
  const scale = Math.min(w / 1280, h / 720);
  ctx.translate((w - 1280 * scale) / 2, (h - 720 * scale) / 2); ctx.scale(scale, scale);
  const p = s.vehicle, mode = demoMode(p, 'car'), keys = KEYS[mode] || KEYS.wheel, motion = usesMotion(p, 'car');
  const tiltLive = p.motion?.tilt === 'on' && p.motion?.receiving;
  ctx.shadowColor = 'rgba(40,24,6,.35)'; ctx.shadowBlur = 8;
  text(ctx, 'CAR DEMO', 34, 34, 13, 800, '#fff7e3', 'left', 2.4);
  text(ctx, mode.toUpperCase(), 34, 54, 11, 700, 'rgba(255,247,227,.75)', 'left', 2);
  // Speed, gear and nitro.
  const kmh = Math.round(Math.abs(p.speed) * 3.6);
  text(ctx, kmh, 1196, 64, 64, 800, '#fffaf0', 'right');
  text(ctx, 'KM/H', 1196, 104, 12, 800, 'rgba(255,247,227,.85)', 'right', 2);
  ctx.shadowBlur = 0;
  panel(ctx, 1206, 36, 44, 52, 10, 'rgba(28,32,30,.72)');
  text(ctx, 'GEAR', 1228, 47, 9, 800, '#cfd6c4', 'center', 1.2);
  text(ctx, p.speed < -.5 ? 'R' : p.gear, 1228, 71, 26, 800, '#fff6dc', 'center');
  const nitro = clamp(p.nitro ?? 0, 0, 1), full = nitro >= .999;
  panel(ctx, 1010, 118, 240, 50, 12, 'rgba(28,32,30,.74)');
  text(ctx, 'NITRO', 1024, 135, 11, 800, '#ffd9a0', 'left', 1.6);
  if (full) {ctx.shadowColor = 'rgba(255,150,40,.9)'; ctx.shadowBlur = 6 + 6 * Math.sin(now * 6);}
  for (let i = 0; i < 10; i++) panel(ctx, 1084 + i * 15.5, 127, 11.5, 16, 3, nitro * 10 > i + .05 ? (p.boosting ? '#ffe08a' : '#ff9a3c') : 'rgba(255,255,255,.14)');
  ctx.shadowBlur = 0;
  text(ctx, `HOLD ${keys.boost.toUpperCase()}`, 1236, 156, 9.5, 800, p.boosting ? '#ffe08a' : 'rgba(255,247,227,.7)', 'right', 1.2);
  // The live wheel: it turns the moment the phone tilts.
  panel(ctx, 28, 566, 268, 124, 18, 'rgba(26,30,28,.78)');
  const steer = clamp(p.input?.x || 0, -1, 1), wx = 92, wy = 620;
  ctx.save(); ctx.translate(wx, wy); ctx.rotate(steer * Math.PI / 2);
  ctx.lineWidth = 8; ctx.strokeStyle = motion && !tiltLive ? '#8f8a7c' : '#f4ead2'; ctx.beginPath(); ctx.arc(0, 0, 34, 0, TAU); ctx.stroke();
  ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(-31, 4); ctx.lineTo(-10, 6); ctx.moveTo(31, 4); ctx.lineTo(10, 6); ctx.moveTo(0, 12); ctx.lineTo(0, 31); ctx.stroke();
  ctx.fillStyle = ctx.strokeStyle; ctx.beginPath(); ctx.arc(0, 4, 10, 0, TAU); ctx.fill();
  ctx.fillStyle = '#ff8a3c'; ctx.beginPath(); ctx.roundRect(-4, -40, 8, 12, 3); ctx.fill();
  ctx.restore();
  const status = !motion ? (mode === 'keyboard' ? 'KEYS' : 'STICK') : tiltLive ? 'TILT ON' : p.motion?.tilt === 'on' ? 'MOVE PHONE' : 'TILT OFF';
  ctx.fillStyle = !motion || tiltLive ? '#7fe08f' : '#ffb347'; ctx.beginPath(); ctx.arc(wx - 32, 674, 4.5, 0, TAU); ctx.fill();
  text(ctx, status, wx - 22, 674, 11, 800, '#f4ead2', 'left', 1.2);
  const pedal = (x, label, value, color) => {
    panel(ctx, x, 588, 26, 64, 7, 'rgba(255,255,255,.12)');
    const fill = clamp(value, 0, 1) * 64; if (fill > 0) panel(ctx, x, 652 - fill, 26, fill, 7, color);
    text(ctx, label, x + 13, 670, 9.5, 800, '#f4ead2', 'center', .4);
  };
  pedal(146, keys.gas, p.gas, '#7fe08f'); pedal(186, keys.brake, p.brake, '#ff7a64');
  const held = p.input?.keys || [];
  CHIPS.forEach(([name, index], i) => {
    const on = held.includes(index), label = mode === 'keyboard' ? [keys.boost, keys.drift][i] : name;
    panel(ctx, 226, 588 + i * 34, 60, 30, 8, on ? '#ffb347' : 'rgba(255,255,255,.12)');
    text(ctx, label, 256, 604 + i * 34, 11, 800, on ? '#2b1d0c' : '#f4ead2', 'center', .6);
  });
  // One line of help, at most.
  const help = guide(p, mode);
  if (help) {
    ctx.font = `600 19px ${FONT}`; const width = Math.min(820, ctx.measureText(help.tv).width + 56);
    panel(ctx, 640 - width / 2 + 120, 646, width, 44, 22, 'rgba(26,30,28,.82)');
    ctx.fillStyle = TONES[help.tone] || '#f4ead2'; ctx.beginPath(); ctx.arc(640 - width / 2 + 142, 668, 5, 0, TAU); ctx.fill();
    text(ctx, help.tv, 640 + 128 + 6, 668, 19, 600, '#fff8e8', 'center');
  }
  gatesPanel(ctx, p, now);
  // The moment: big, short and centred above the car. A gate just passed or missed comes first.
  const pop = gateWords(p, s.time) || moment(p, s.time);
  if (pop && !p.paused) {
    const age = clamp(s.time - pop.at, 0, 9), grow = Math.min(1, age / .16), fade = pop.kind === 'drifting' || pop.kind === 'flying' ? 1 : clamp((1.6 - age) / .4, 0, 1);
    ctx.save(); ctx.globalAlpha = fade; ctx.translate(640, 176); ctx.scale(.7 + .3 * grow + .08 * Math.sin(Math.min(age, .3) * 10), .7 + .3 * grow);
    ctx.lineJoin = 'round'; ctx.font = `900 ${['drifting', 'flying', 'miss'].includes(pop.kind) ? 34 : 50}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.lineWidth = 9; ctx.strokeStyle = 'rgba(30,22,14,.55)'; ctx.strokeText(pop.text, 0, 0);
    ctx.fillStyle = MOMENT_COLORS[pop.kind] || '#fff'; ctx.fillText(pop.text, 0, 0);
    ctx.restore();
  }
  if (p.paused || !p.connected) {ctx.fillStyle = 'rgba(20,16,10,.35)'; ctx.fillRect(-2000, -2000, 5280, 4720);}
  if (!p.connected) {
    panel(ctx, 454, 270, 372, 108, 20, 'rgba(26,30,28,.9)');
    text(ctx, 'Phone disconnected', 640, 306, 28, 800, '#fff8e8', 'center');
    text(ctx, 'Reconnect to keep driving.', 640, 344, 17, 600, '#e9dcc0', 'center');
  } else if (p.menu) drawMenu(ctx, p, carMenu(p), {foot: menuFoot(mode, s.players?.[0]?.source), accent: '#ffc35a', font: FONT});
}
