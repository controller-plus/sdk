// Plane Demo's TV: a WebGL world of hills, a river, forests, rocks and clouds, the ring course,
// the plane and fireworks, composited into the host's 2D canvas with a quiet HUD on top.
//
// Smooth by construction: terrain chunks are built a few per frame (never a burst when the
// plane crosses into new land), each chunk owns fixed blocks in the shared instanced meshes
// (adding one never rewrites the others), there is no shadow map (a soft blob shadow under the
// plane instead), nothing is allocated per frame in the hot paths, and the WebGL buffer is
// capped at 1920 x 1080. All shapes and textures are generated locally.
import * as T from '../../vendor/three/three.module.min.js';
import {chunkSize, CHUNK_RADIUS, TERRAIN_SEGMENTS, chunkObjects, groundHeight, terrainHeight, riverX, surfaceStrip, hash, rockShape, flightSurface} from './demo-world.mjs';
import {flightAttitude, rotate} from './demo-flight.mjs';
import {createKit, skyDome, puffMesh, puffTexture, glowTexture, buildPlane} from './flight-art.mjs';
import {createPlaneSound} from './plane-sound.mjs';
import {renderGame} from './render.mjs';
import {planeStatus, currentTip, LINE, linePoints, planeMenu} from './plane-demo.mjs';
import {drawMenu, menuFoot} from './pause-menu.mjs';
queueMicrotask(() => import('./scene.mjs').then(({registerSceneRenderer}) =>
  registerSceneRenderer('plane-3d', () => import('./plane-scene.mjs'))));

const renderers = new WeakMap();
export function renderPlane(ctx, state, options = {}) {
  if (!state?.vehicle) {renderGame(ctx, null, options); return;}
  let scene = renderers.get(ctx.canvas);
  if (!scene) {scene = createRenderer({sound: options.sound}); renderers.set(ctx.canvas, scene);}
  scene.draw(ctx, state, options);
}
export const planeRenderStats = canvas => renderers.get(canvas)?.stats() || null;
export function disposePlaneRenderer(canvas) {renderers.get(canvas)?.dispose(); renderers.delete(canvas);}

const SIZE = chunkSize('plane'), N = TERRAIN_SEGMENTS, R = CHUNK_RADIUS, SLOTS = (2 * R + 1) ** 2;
const GROVES = 18, PER = {trunk: 57 + GROVES * 3, pine: 114 + GROVES * 3, crown: 57 + GROVES * 3, rock: 19, puff: 14};
const SUN = new T.Vector3(-.62, .5, .6).normalize();
const SKY = {top: '#2a6fc2', horizon: '#cfe2ec', glow: '#fff1d2', fog: '#c6dce7'};
const FONT = '"Avenir Next", "Trebuchet MS", system-ui, sans-serif';
const GOLD = '#ffc63d', INK = '#12303a';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const TAU = Math.PI * 2;
// The view re-centres every 2.5 km (moving groups only). Forest and cloud instances are stored
// relative to a fixed anchor, so they are rewritten only after a 60 km flight from it.
const REBASE = 2500, REANCHOR = 60000;

export function createRenderer({maxPixels = 1920 * 1080, sound = null} = {}) {
  const audio = createPlaneSound({sound});
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
  const kit = createKit(T), world = new T.Scene(), camera = new T.PerspectiveCamera(56, 16 / 9, 1.5, 3000);
  world.fog = new T.Fog(SKY.fog, 520, 1650);
  world.add(new T.HemisphereLight('#e4f1ff', '#6f8657', 1.55));
  const sun = new T.DirectionalLight('#fff1d6', 2.5); sun.position.copy(SUN).multiplyScalar(100); world.add(sun);
  const sky = skyDome(kit, {top: SKY.top, horizon: SKY.horizon, glow: SKY.glow, sun: SUN.toArray()});
  sky.material.toneMapped = false; world.add(sky);

  const forest = new T.Group(); world.add(forest);
  // ---------------------------------------------------------------- materials and shapes
  const lambert = (color, extras = {}) => kit.mat(new T.MeshLambertMaterial({color, ...extras}));
  const terrainMat = lambert('#ffffff', {vertexColors: true});
  const water = kit.mat(new T.MeshStandardMaterial({color: '#3f97b4', roughness: .25, metalness: .2, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4}));
  const bank = lambert('#d7cc9c', {polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2});
  const white = new T.Color('#ffffff');
  function instanced(geometry, material, count) {
    const mesh = new T.InstancedMesh(kit.geo(geometry), material, count);
    mesh.frustumCulled = false; mesh.count = count;
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
    for (let i = 0; i < count; i++) {mesh.setMatrixAt(i, ZERO); mesh.setColorAt(i, white);}
    forest.add(mesh); return mesh;
  }
  const ZERO = new T.Matrix4().makeScale(0, 0, 0);
  const trunks = instanced(new T.CylinderGeometry(.6, 1, 1, 6), lambert('#7b5a3e'), SLOTS * PER.trunk);
  const pines = instanced(new T.ConeGeometry(1, 1, 7), lambert('#ffffff'), SLOTS * PER.pine);
  const crowns = instanced(new T.IcosahedronGeometry(1, 0), lambert('#ffffff', {flatShading: true}), SLOTS * PER.crown);
  const rocks = instanced(new T.DodecahedronGeometry(1, 0), lambert('#ffffff', {flatShading: true}), SLOTS * PER.rock);
  const puffTex = puffTexture(kit), glowTex = glowTexture(kit);
  const clouds = puffMesh(kit, SLOTS * PER.puff, {texture: puffTex, light: '#ffffff', shade: '#bccbd8'});
  clouds.count = SLOTS * PER.puff; forest.add(clouds);
  const ringClouds = puffMesh(kit, 3 * 22, {texture: puffTex, light: '#ffffff', shade: '#c4d0dc'}); world.add(ringClouds);

  // ---------------------------------------------------------------- the plane
  const plane = buildPlane(kit); world.add(plane.group);
  const blobTex = kit.tex((() => {
    const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d');
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(0,0,0,.85)'); r.addColorStop(.55, 'rgba(0,0,0,.45)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new T.CanvasTexture(c);
  })());
  const blob = new T.Mesh(kit.geo(new T.PlaneGeometry(1, 1)), kit.mat(new T.MeshBasicMaterial({map: blobTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8, color: '#203018'})));
  blob.rotation.x = -Math.PI / 2; world.add(blob);

  // ---------------------------------------------------------------- rings
  const ringGeo = kit.geo(new T.TorusGeometry(12, .9, 12, 56)), glowGeo = kit.geo(new T.TorusGeometry(12, 3.2, 8, 48));
  const innerGeo = kit.geo(new T.TorusGeometry(LINE.clean, .32, 8, 40));
  const ringActors = Array.from({length: 3}, (_, i) => {
    const group = new T.Group();
    const body = new T.Mesh(ringGeo, kit.mat(new T.MeshStandardMaterial({color: i ? '#fff2cf' : '#ffcc4a', emissive: i ? '#c9b98f' : '#ffaa12', emissiveIntensity: i ? .45 : 1.15, roughness: .35, metalness: .25})));
    const halo = new T.Mesh(glowGeo, kit.mat(new T.MeshBasicMaterial({color: i ? '#fff4d8' : '#ffc23a', transparent: true, opacity: i ? .1 : .22, blending: T.AdditiveBlending, depthWrite: false})));
    group.add(body, halo); world.add(group); group.visible = false;
    // The inner circle of the ring to fly through: the clean line. It lights up while the plane is lined up with it.
    let inner = null;
    if (!i) {inner = new T.Mesh(innerGeo, kit.mat(new T.MeshBasicMaterial({color: '#fff3c4', transparent: true, opacity: .3, blending: T.AdditiveBlending, depthWrite: false}))); group.add(inner);}
    return {group, body, halo, inner, id: null};
  });
  const bursts = Array.from({length: 2}, () => {
    const mesh = new T.Mesh(ringGeo, kit.mat(new T.MeshBasicMaterial({color: '#ffd76a', transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false})));
    mesh.visible = false; world.add(mesh); return {mesh, at: -10, x: 0, y: 0, z: 0, q: new T.Quaternion()};
  });

  // ---------------------------------------------------------------- flares and fireworks
  const sphere = kit.geo(new T.SphereGeometry(1, 10, 8));
  const flares = new T.InstancedMesh(sphere, kit.mat(new T.MeshBasicMaterial({color: '#ffe2a0'})), 8); flares.frustumCulled = false; world.add(flares);
  const trail = puffMesh(kit, 128, {texture: glowTex, light: '#efe6d6', shade: '#d6cfc2'}); world.add(trail);
  const SPARKS = 8 * 56, sparkPositions = new Float32Array(SPARKS * 3), sparkColors = new Float32Array(SPARKS * 3);
  const sparkGeometry = kit.geo(new T.BufferGeometry());
  sparkGeometry.setAttribute('position', new T.BufferAttribute(sparkPositions, 3).setUsage(T.DynamicDrawUsage));
  sparkGeometry.setAttribute('color', new T.BufferAttribute(sparkColors, 3).setUsage(T.DynamicDrawUsage));
  const sparks = new T.Points(sparkGeometry, kit.mat(new T.PointsMaterial({size: 2.6, map: glowTex, vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false})));
  sparks.frustumCulled = false; world.add(sparks);
  const FIREWORK = ['#ffd45c', '#ff6fae', '#6fe0ff', '#9dff7a', '#ffffff', '#ff9a4a'].map(c => new T.Color(c));
  const SPARK_DIRS = Array.from({length: 56}, (_, i) => {
    const y = 1 - (i + .5) / 56 * 2, r = Math.sqrt(1 - y * y), a = i * 2.39996;
    return [Math.cos(a) * r, y, Math.sin(a) * r];
  });

  // ---------------------------------------------------------------- balloons (scenery)
  const balloonColors = ['#e86a3c', '#f2c94c', '#5fb3c9'];
  const balloons = balloonColors.map((color, i) => {
    const root = new T.Group(), std = c => kit.mat(new T.MeshStandardMaterial({color: c, roughness: .7}));
    const env = new T.Mesh(sphere, std(color)); env.scale.set(9, 11.5, 9); root.add(env);
    const band = new T.Mesh(sphere, std('#fff6e4')); band.scale.set(9.2, 3, 9.2); band.position.y = -2; root.add(band);
    const basket = new T.Mesh(kit.geo(new T.BoxGeometry(3, 2.2, 3)), std('#6b4a2e')); basket.position.y = -16.5; root.add(basket);
    world.add(root); root.userData.index = i; return root;
  });

  // ---------------------------------------------------------------- terrain chunks
  const chunks = new Map(), pending = [], freeSlots = Array.from({length: SLOTS}, (_, i) => SLOTS - 1 - i);
  let seed = null, centreKey = '', originX = 0, originZ = 0, anchorX = 0, anchorZ = 0, buildMs = 0, built = 0, disposed = false;
  const m4 = new T.Matrix4(), q4 = new T.Quaternion(), v3 = new T.Vector3(), s3 = new T.Vector3(), e3 = new T.Euler(), c3 = new T.Color();
  const grassDeep = new T.Color('#3f7f45'), grassLight = new T.Color('#9fc05c'), meadow = new T.Color('#d9c56e');
  const sand = new T.Color('#dccb98'), stone = new T.Color('#9d9886'), snow = new T.Color('#f3f5f6');
  const pineDark = new T.Color('#2f5f3b'), pineLight = new T.Color('#4c7a43'), leafDark = new T.Color('#6f9a45'), leafLight = new T.Color('#a8bf55');
  const rockA = new T.Color('#a9806a'), rockB = new T.Color('#9a9488');
  function setAt(mesh, index, x, y, z, sx, sy, sz, rx = 0, ry = 0, rz = 0) {
    v3.set(x, y, z); s3.set(sx, sy, sz); q4.setFromEuler(e3.set(rx, ry, rz)); m4.compose(v3, q4, s3); mesh.setMatrixAt(index, m4);
  }
  function touch(mesh, slot, per) {
    mesh.instanceMatrix.addUpdateRange(slot * per * 16, per * 16); mesh.instanceMatrix.needsUpdate = true;
    mesh.instanceColor.addUpdateRange(slot * per * 3, per * 3); mesh.instanceColor.needsUpdate = true;
  }
  function clearSlot(slot) {
    for (const [mesh, per] of [[trunks, PER.trunk], [pines, PER.pine], [crowns, PER.crown], [rocks, PER.rock]]) {
      for (let i = 0; i < per; i++) mesh.setMatrixAt(slot * per + i, ZERO);
      touch(mesh, slot, per);
    }
    for (let i = 0; i < PER.puff; i++) {clouds.setMatrixAt(slot * PER.puff + i, ZERO); clouds.userData.alpha.array[slot * PER.puff + i] = 0;}
    clouds.instanceMatrix.addUpdateRange(slot * PER.puff * 16, PER.puff * 16); clouds.instanceMatrix.needsUpdate = true;
    clouds.userData.alpha.addUpdateRange(slot * PER.puff, PER.puff); clouds.userData.alpha.needsUpdate = true;
  }
  function groundColor(x, z, y, i, j, cx, cz) {
    const tone = .5 + Math.sin(x / 195 + z / 231) * .25 + Math.sin(x / 61 - z / 47) * .1;
    c3.copy(grassDeep).lerp(grassLight, clamp(tone, 0, 1));
    const field = clamp((Math.sin(x / 115 + Math.cos(z / 220)) * Math.sin(z / 143) + .1) * 1.6, 0, .7);
    c3.lerp(meadow, field * clamp(1 - (y - 60) / 120, 0, 1));
    const river = Math.abs(x - riverX(z));
    if (river < 70) c3.lerp(sand, clamp((70 - river) / 40, 0, .85));
    c3.lerp(stone, clamp((y - 170) / 160, 0, .85));
    c3.lerp(snow, clamp((y - 430) / 70, 0, 1));
    return c3.multiplyScalar(.95 + hash(i + cx * N, j + cz * N, seed) * .08);
  }
  function buildChunk(cx, cz) {
    const started = performance.now();
    const vertices = new Float32Array((N + 1) * (N + 1) * 3), normals = new Float32Array(vertices.length), colors = new Float32Array(vertices.length);
    const heights = new Float32Array((N + 3) * (N + 3)), step = SIZE / N;
    // One height per vertex, plus a border, so normals need no extra samples.
    for (let j = -1; j <= N + 1; j++) for (let i = -1; i <= N + 1; i++) heights[(j + 1) * (N + 3) + i + 1] = groundHeight((cx + i / N) * SIZE, (cz + j / N) * SIZE, seed, 'plane');
    const H = (i, j) => heights[(j + 1) * (N + 3) + i + 1];
    for (let j = 0, k = 0; j <= N; j++) for (let i = 0; i <= N; i++, k += 3) {
      const x = (cx + i / N) * SIZE, z = (cz + j / N) * SIZE, y = H(i, j);
      vertices[k] = i * step; vertices[k + 1] = y; vertices[k + 2] = j * step;
      const dx = H(i - 1, j) - H(i + 1, j), dz = H(i, j - 1) - H(i, j + 1), length = Math.hypot(dx, 2 * step, dz);
      normals[k] = dx / length; normals[k + 1] = 2 * step / length; normals[k + 2] = dz / length;
      const c = groundColor(x, z, y, i, j, cx, cz); colors[k] = c.r; colors[k + 1] = c.g; colors[k + 2] = c.b;
    }
    const indices = [];
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {const a = j * (N + 1) + i, b = a + N + 1; indices.push(a, b, a + 1, b, b + 1, a + 1);}
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.BufferAttribute(vertices, 3)); g.setAttribute('normal', new T.BufferAttribute(normals, 3));
    g.setAttribute('color', new T.BufferAttribute(colors, 3)); g.setIndex(indices); g.computeBoundingSphere();
    const mesh = new T.Mesh(g, terrainMat); world.add(mesh);
    const chunk = {cx, cz, mesh, strips: [], slot: freeSlots.pop()};
    // The river: clipped from the terrain's own triangles, only where it actually runs.
    let low = Infinity, high = -Infinity;
    for (let k = 0; k <= 8; k++) {const x = riverX((cz + k / 8) * SIZE); low = Math.min(low, x); high = Math.max(high, x);}
    if (high > cx * SIZE - 50 && low < (cx + 1) * SIZE + 50) {
      const flat = Array.from(vertices);
      for (const [material, width, lift] of [[bank, 34, .035], [water, 26, .055]]) {
        const strip = surfaceStrip(flat, indices, {originX: cx * SIZE, originZ: cz * SIZE, center: riverX, width, lift});
        if (!strip.length) continue;
        const sg = new T.BufferGeometry(); sg.setAttribute('position', new T.Float32BufferAttribute(strip, 3)); sg.computeVertexNormals();
        const sm = new T.Mesh(sg, material); world.add(sm); chunk.strips.push(sm);
      }
    }
    // Forest groves, rocks and clouds go into this chunk's own blocks of the shared meshes.
    const slot = chunk.slot, counts = {trunk: 0, pine: 0, crown: 0, rock: 0};
    const put = (mesh, kind, color, ...args) => {
      if (counts[kind] >= PER[kind]) return;
      const index = slot * PER[kind] + counts[kind]++;
      setAt(mesh, index, ...args); mesh.setColorAt(index, color);
    };
    for (const o of chunkObjects(cx, cz, seed, 'plane')) {
      const x = o.x - anchorX, z = o.z - anchorZ, s = o.scale;
      if (o.type === 'rock') {
        const shape = rockShape(o, seed, 'plane');
        put(rocks, 'rock', c3.copy(rockA).lerp(rockB, hash(cx + 3, cz + Math.round(o.x), seed)), shape.center[0] - anchorX, shape.center[1], shape.center[2] - anchorZ, ...shape.axes, ...shape.rotation);
        continue;
      }
      const pine = hash(Math.round(o.x), Math.round(o.z), seed + 5) > .45;
      for (let i = 0; i < 3; i++) {
        const xx = x + Math.sin(o.angle + i * 2.4) * i * 7, zz = z + Math.cos(o.angle + i * 2.4) * i * 7;
        const y = terrainHeight(xx + anchorX, zz + anchorZ, seed, 'plane'), height = (6 + i) * s, tint = hash(i, Math.round(o.x + o.z), seed + 9);
        put(trunks, 'trunk', white, xx, y + height * .2, zz, .35 * s, height * .45, .35 * s);
        if (pine) for (let tier = 0; tier < 2; tier++)
          put(pines, 'pine', c3.copy(pineDark).lerp(pineLight, tint), xx, y + height * (.5 + tier * .3), zz, s * (2.9 - tier * .9), height * .62, s * (2.9 - tier * .9));
        else put(crowns, 'crown', c3.copy(leafDark).lerp(leafLight, tint), xx, y + height * .75, zz, 3.3 * s, 3.9 * s, 3.1 * s, 0, o.angle, 0);
      }
    }
    // Extra groves, clustered into woods, keep the hills from looking bare. Scenery only.
    for (let k = 0; k < GROVES; k++) {
      const gx = (cx + hash(k, cx * 7 + cz, seed + 21)) * SIZE, gz = (cz + hash(cz * 5 + k, cx, seed + 22)) * SIZE;
      const woods = Math.sin(gx / 310 + seed) * Math.cos(gz / 270) + Math.sin(gx / 97 - gz / 133) * .35;
      if (woods < -.15 || Math.abs(gx - riverX(gz)) < 50) continue;
      const pine = woods > .45 || hash(k, cz, seed + 23) > .6, s = .8 + hash(cx, k, seed + 24) * .7;
      for (let i = 0; i < 3; i++) {
        const xx = gx + Math.sin(k + i * 2.1) * (4 + i * 6) - anchorX, zz = gz + Math.cos(k * 1.3 + i * 2.1) * (4 + i * 6) - anchorZ;
        const y = terrainHeight(xx + anchorX, zz + anchorZ, seed, 'plane');
        if (y > 380) continue;
        const height = (6.5 + i * 1.5) * s, tint = hash(k + i, cz - cx, seed + 25);
        put(trunks, 'trunk', white, xx, y + height * .2, zz, .33 * s, height * .45, .33 * s);
        if (pine) put(pines, 'pine', c3.copy(pineDark).lerp(pineLight, tint), xx, y + height * .62, zz, s * 2.6, height * .95, s * 2.6);
        else put(crowns, 'crown', c3.copy(leafDark).lerp(leafLight, tint), xx, y + height * .75, zz, 3.2 * s, 3.8 * s, 3 * s, 0, k, 0);
      }
    }
    for (const [mesh, kind] of [[trunks, 'trunk'], [pines, 'pine'], [crowns, 'crown'], [rocks, 'rock']]) {
      for (let i = counts[kind]; i < PER[kind]; i++) mesh.setMatrixAt(slot * PER[kind] + i, ZERO);
      touch(mesh, slot, PER[kind]);
    }
    // Fair-weather clouds: about half the chunks carry one, high above the hills.
    const alpha = clouds.userData.alpha.array, base = slot * PER.puff;
    // Fair-weather cumulus: a flat base and a rounded top, over about half the chunks.
    const cloudy = hash(cx, cz, seed + 9) > .5, puffs = cloudy ? 10 + Math.floor(hash(cz, cx, seed + 2) * 5) : 0;
    const ccx = (cx + .2 + hash(cx, cz, seed) * .6) * SIZE, ccz = (cz + .2 + hash(cz, cx, seed + 7) * .6) * SIZE, ccy = 330 + hash(cz, cx, seed + 4) * 130;
    for (let i = 0; i < PER.puff; i++) {
      if (i < puffs) {
        const across = (hash(i, cx, seed + 1) - .5) * 2, size = 56 + hash(i, cx, seed + 11) * 46 - Math.abs(across) * 22;
        const lift = (1 - Math.abs(across)) * 34 * hash(i, cz, seed + 2) + size * .28;
        setAt(clouds, base + i, ccx + across * 120 - anchorX, ccy + lift, ccz + (hash(i, cz, seed + 3) - .5) * 90 - anchorZ, size, size, size);
        alpha[base + i] = .82 + hash(i, cz, seed) * .16;
      } else {clouds.setMatrixAt(base + i, ZERO); alpha[base + i] = 0;}
    }
    clouds.instanceMatrix.addUpdateRange(base * 16, PER.puff * 16); clouds.instanceMatrix.needsUpdate = true;
    clouds.userData.alpha.addUpdateRange(base, PER.puff); clouds.userData.alpha.needsUpdate = true;
    chunk.mesh.position.set(cx * SIZE - originX, 0, cz * SIZE - originZ);
    for (const strip of chunk.strips) strip.position.copy(chunk.mesh.position);
    built++;
    buildMs = Math.max(buildMs, performance.now() - started);
    return chunk;
  }
  function removeChunk(key) {
    const chunk = chunks.get(key);
    if (!chunk) return;
    world.remove(chunk.mesh); chunk.mesh.geometry.dispose();
    for (const strip of chunk.strips) {world.remove(strip); strip.geometry.dispose();}
    clearSlot(chunk.slot); freeSlots.push(chunk.slot); chunks.delete(key);
  }
  function rebuildAll() {
    for (const key of [...chunks.keys()]) removeChunk(key);
    pending.length = 0; centreKey = '';
  }
  // Which chunks the view needs; the nearest are built first, a few per frame.
  function want(px, pz) {
    const cx = Math.floor(px / SIZE), cz = Math.floor(pz / SIZE), key = `${cx}/${cz}`;
    if (key === centreKey) return;
    centreKey = key;
    const needed = new Set();
    for (let dz = -R; dz <= R; dz++) for (let dx = -R; dx <= R; dx++) needed.add(`${cx + dx}/${cz + dz}`);
    for (const k of [...chunks.keys()]) if (!needed.has(k)) removeChunk(k);
    pending.length = 0;
    for (const k of needed) if (!chunks.has(k)) {const [x, z] = k.split('/').map(Number); pending.push({x, z, d: Math.hypot(x - cx, z - cz)});}
    pending.sort((a, b) => b.d - a.d);
  }
  function buildSome(budget) {
    const start = performance.now();
    do {
      const next = pending.pop();
      if (!next) break;
      const key = `${next.x}/${next.z}`;
      if (!chunks.has(key)) chunks.set(key, buildChunk(next.x, next.z));
    } while (performance.now() - start < budget);
  }
  function rebase(px, pz) {
    originX = Math.round(px / SIZE) * SIZE; originZ = Math.round(pz / SIZE) * SIZE;
    for (const chunk of chunks.values()) {
      chunk.mesh.position.set(chunk.cx * SIZE - originX, 0, chunk.cz * SIZE - originZ);
      for (const strip of chunk.strips) strip.position.copy(chunk.mesh.position);
    }
    forest.position.set(anchorX - originX, 0, anchorZ - originZ);
  }
  function reanchor(px, pz) {
    rebuildAll();
    anchorX = Math.round(px / SIZE) * SIZE; anchorZ = Math.round(pz / SIZE) * SIZE;
    rebase(px, pz);
  }

  // ---------------------------------------------------------------- per-frame state
  let kindSeed = null, cameraReady = false, previousTime = null, previousCamera = -1, lastRender = 0, stats = {}, previousX = null, previousY = 0, previousZ = 0;
  let lastRingIds = '', burstIndex = 0, lastEvent = 0, eventShown = null, ringCloudsKey = '';
  const target = new T.Vector3(), wanted = new T.Vector3(), cameraLook = new T.Vector3(), camUp = new T.Vector3(0, 1, 0);
  const attitudeQ = new T.Quaternion(), levelQ = new T.Quaternion(), cameraQ = new T.Quaternion(), yAxis = new T.Vector3(0, 1, 0);
  const ringQ = new T.Quaternion(), zAxis = new T.Vector3(0, 0, 1), dir = new T.Vector3(), projected = new T.Vector3();
  let fov = 56, veil = 0, attached = null;

  function placeRingClouds(list) {
    const key = list.map(r => r.cloud ? r.id : '').join(',');
    if (key === ringCloudsKey) return;
    ringCloudsKey = key;
    const alpha = ringClouds.userData.alpha.array;
    let n = 0;
    for (const r of list) {
      if (!r.cloud) continue;
      // A bank of cloud the ring sits in: puffs around the opening and a veil just before it.
      for (let i = 0; i < 22; i++) {
        const a = i / 22 * TAU + hash(r.id, i, 3) * .5, rad = i < 14 ? 22 + hash(i, r.id, 5) * 16 : 12 + hash(i, r.id, 6) * 14;
        const along = i < 14 ? (hash(r.id, i, 8) - .5) * 30 : -26 - hash(r.id, i, 9) * 30;
        const side = new T.Vector3(r.dz, 0, -r.dx).normalize(), upv = new T.Vector3().crossVectors(new T.Vector3(r.dx, r.dy, r.dz), side).normalize();
        const x = r.x + r.dx * along + side.x * Math.cos(a) * rad + upv.x * Math.sin(a) * rad;
        const y = r.y + r.dy * along + side.y * Math.cos(a) * rad + upv.y * Math.sin(a) * rad * .7;
        const z = r.z + r.dz * along + side.z * Math.cos(a) * rad + upv.z * Math.sin(a) * rad;
        const size = i < 14 ? 26 + hash(r.id, i, 2) * 20 : 18 + hash(r.id, i, 4) * 14;
        ringClouds.userData.world ??= [];
        ringClouds.userData.world[n] = [x, y, z, size];
        alpha[n] = i < 14 ? .92 : .4; n++;
      }
    }
    ringClouds.count = n;
    ringClouds.userData.alpha.needsUpdate = true;
  }

  function draw(ctx, s, options = {}) {
    if (disposed) throw new Error('Renderer was disposed.');
    if (!s?.vehicle) {renderGame(ctx, null, options); return;}
    attached = ctx.canvas; renderers.set(ctx.canvas, api);
    const p = s.vehicle, reduced = options.reducedMotion ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    audio.update(s, {reduced});
    if (previousTime !== null && s.time < previousTime - .5) {lastEvent = p.eventId || 0; eventShown = null; for (const b of bursts) b.at = -10; ringCloudsKey = ''; cameraReady = false;}
    if (kindSeed !== s.seed || Math.abs(p.x - anchorX) > REANCHOR || Math.abs(p.z - anchorZ) > REANCHOR) {kindSeed = seed = s.seed; reanchor(p.x, p.z); cameraReady = false;}
    else if (Math.abs(p.x - originX) > REBASE || Math.abs(p.z - originZ) > REBASE) {
      // Keep the camera where it was in the world, so the move is invisible.
      const ox = originX, oz = originZ; rebase(p.x, p.z);
      camera.position.x += ox - originX; camera.position.z += oz - originZ; cameraLook.x += ox - originX; cameraLook.z += oz - originZ;
    }
    want(p.x, p.z);
    // The first frame builds what the camera sees close up; the rest arrive a few per frame.
    buildMs = 0;
    buildSome(chunks.size < 9 ? 40 : 2.5);
    const width = options.width ?? ctx.canvas.width, height = options.height ?? ctx.canvas.height;
    const factor = Math.min(1, Math.sqrt(maxPixels / (width * height))), w = Math.max(2, Math.round(width * factor)), h = Math.max(2, Math.round(height * factor));
    if (canvas.width !== w || canvas.height !== h) {renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();}
    const now = options.time ?? performance.now() / 1000, dt = clamp(now - lastRender, 0, .05); lastRender = now;
    const x = p.x - originX, z = p.z - originZ;

    // The plane, at its attitude advanced to the drawn moment.
    const attitude = flightAttitude(p, s.time);
    attitudeQ.fromArray(attitude);
    plane.group.position.set(x, p.y, z); plane.group.quaternion.copy(attitudeQ);
    plane.propeller.rotation.z = p.propeller;
    plane.ailerons.forEach((a, i) => a.rotation.x = p.aileron * (i === 0 ? 1 : -1) * .38);
    plane.elevator.rotation.x = p.elevator * .35; plane.rudder.rotation.y = p.rudder;
    plane.propBlur.visible = !reduced;
    // Soft shadow on the ground under the plane, along the sun.
    const ground = flightSurface(p.x, p.z, seed).height, above = p.y - ground;
    const sx = p.x - SUN.x / SUN.y * above, sz = p.z - SUN.z / SUN.y * above, shadowY = terrainHeight(sx, sz, seed, 'plane');
    blob.visible = above < 160; blob.position.set(sx - originX, shadowY + .3, sz - originZ);
    blob.scale.set(13, 8, 1); blob.rotation.set(-Math.PI / 2, 0, p.yaw);
    blob.material.opacity = clamp(1 - above / 160, 0, 1) * .55;

    // Rings: the one to fly through glows gold; the next two are paler.
    const list = p.rings?.list || [];
    placeRingClouds(list);
    ringActors.forEach((actor, i) => {
      const r = list[i];
      actor.group.visible = !!r;
      if (!r) return;
      actor.group.position.set(r.x - originX, r.y, r.z - originZ);
      ringQ.setFromUnitVectors(zAxis, dir.set(r.dx, r.dy, r.dz));
      actor.group.quaternion.copy(ringQ);
      const pulse = i === 0 && !reduced ? 1 + Math.sin(now * 5) * .035 : 1;
      actor.group.scale.setScalar(pulse);
      actor.halo.material.opacity = i === 0 ? .2 + (reduced ? 0 : Math.sin(now * 5) * .06) : .08;
      if (actor.inner) {
        const aim = p.line?.ringId === r.id ? p.line.aim : null, on = aim !== null && aim <= LINE.clean;
        actor.inner.material.opacity = on ? .95 : .3; actor.inner.material.color.set(on ? '#ffffff' : '#fff3c4');
      }
    });
    // A passed ring flies apart in light.
    if (p.event && p.event.id !== lastEvent) {
      lastEvent = p.event.id;
      if (s.time - p.event.at < 1.5) eventShown = {...p.event, shownAt: now};
      if (p.event.kind === 'ring') {
        const b = bursts[burstIndex++ % bursts.length];
        b.at = now; b.x = p.x; b.y = p.y; b.z = p.z; b.q.copy(attitudeQ);
      }
    }
    for (const b of bursts) {
      const age = now - b.at;
      b.mesh.visible = age < .45;
      if (!b.mesh.visible) continue;
      b.mesh.position.set(b.x - originX, b.y, b.z - originZ); b.mesh.quaternion.copy(b.q);
      b.mesh.scale.setScalar(1 + age * 1.1); b.mesh.material.opacity = (1 - age / .45) * .38;
    }
    // Ring clouds are placed in world space; shift them with the floating origin.
    const rw = ringClouds.userData.world || [];
    for (let i = 0; i < ringClouds.count; i++) {const [cx0, cy0, cz0, size] = rw[i]; setAt(ringClouds, i, cx0 - originX, cy0, cz0 - originZ, size, size, size);}
    ringClouds.instanceMatrix.needsUpdate = true;

    // Flares, smoke and fireworks.
    let flareCount = 0, smoke = 0, sparkCount = 0;
    const talpha = trail.userData.alpha.array;
    for (const f of p.flares || []) {
      if (f.active && flareCount < 8) {setAt(flares, flareCount++, f.x - originX, f.y, f.z - originZ, .5, .5, .5);}
      if (!reduced) for (const [xx, yy, zz, at] of f.trail) {
        const age = f.age - at;
        if (age > 1.1 || smoke >= 128) continue;
        const size = (.6 + age * 2.4);
        setAt(trail, smoke, xx - originX, yy + age * .8, zz - originZ, size, size, size); talpha[smoke++] = Math.max(0, .5 - age * .45);
      }
      if (f.burst && sparkCount + 56 <= SPARKS) {
        const age = f.age - f.burst[3];
        if (age >= 0 && age < 1.6) {
          const color = FIREWORK[f.id % FIREWORK.length], fade = Math.max(0, 1 - age / 1.6), reach = 26 * (1 - Math.exp(-age * 3.2));
          for (const [dx, dy, dz] of SPARK_DIRS) {
            const k = sparkCount * 3;
            sparkPositions[k] = f.burst[0] - originX + dx * reach; sparkPositions[k + 1] = f.burst[1] + dy * reach - 6 * age * age; sparkPositions[k + 2] = f.burst[2] - originZ + dz * reach;
            sparkColors[k] = color.r * fade; sparkColors[k + 1] = color.g * fade; sparkColors[k + 2] = color.b * fade; sparkCount++;
          }
        }
      }
    }
    flares.count = flareCount; flares.instanceMatrix.needsUpdate = true;
    trail.count = smoke; trail.instanceMatrix.needsUpdate = true; trail.userData.alpha.needsUpdate = true;
    sparkGeometry.setDrawRange(0, sparkCount);
    sparkGeometry.attributes.position.needsUpdate = sparkCount > 0; sparkGeometry.attributes.color.needsUpdate = sparkCount > 0;

    // Balloons drift near the pilot, well clear of the ring path.
    balloons.forEach((b, i) => {
      let anchor = b.userData.anchor;
      if (!anchor || Math.hypot(anchor.x - p.x, anchor.z - p.z) > SIZE * 3.2) {
        const cx = Math.floor(p.x / SIZE), cz = Math.floor(p.z / SIZE);
        b.userData.anchor = anchor = {x: (cx + .5 + (i - 1) * 1.1) * SIZE, z: (cz + 1.2 + i * .7) * SIZE};
      }
      b.position.set(anchor.x - originX, terrainHeight(anchor.x, anchor.z, seed, 'plane') + 190 + i * 45 + Math.sin(now * .4 + i) * 3, anchor.z - originZ);
    });

    // Chase camera: a little behind and above, following part of the bank in a turn and all of
    // it through a loop, with a wider lens as the speed rises.
    const fwd = rotate(attitude, [0, 0, 1]), steep = clamp((Math.abs(fwd[1]) - .55) / .35, 0, 1), far = p.camera === 1;
    const heading = Math.hypot(fwd[0], fwd[2]) > .05 ? Math.atan2(fwd[0], fwd[2]) : p.yaw;
    levelQ.setFromAxisAngle(yAxis, heading);
    const upNow = rotate(attitude, [0, 1, 0]);
    // Upside down, follow the plane fully so the view never flips around the nose.
    const follow = upNow[1] < 0 ? 1 : (far ? .35 : .6) + (1 - (far ? .35 : .6)) * steep;
    cameraQ.copy(levelQ).slerp(attitudeQ, follow);
    const distance = far ? 36 : 22 + clamp((p.speed - 40) / 40, 0, 1) * 4, rise = far ? 11 : 6;
    wanted.set(0, rise, -distance).applyQuaternion(cameraQ).add(v3.set(x, p.y, z));
    target.set(0, 1.5, 14).applyQuaternion(attitudeQ).add(v3.set(x, p.y, z));
    camUp.set(0, 1, 0).applyQuaternion(cameraQ);
    // A jump in time or place (a restored trip, a host moving the plane) cuts to the new view.
    const jumped = previousTime !== null && Math.abs(s.time - previousTime) > 1 || previousX !== null && Math.hypot(p.x - previousX, p.y - previousY, p.z - previousZ) > 100;
    if (!cameraReady || jumped || p.camera !== previousCamera || s.time < previousTime) {camera.position.copy(wanted); cameraLook.copy(target); cameraReady = true;}
    else {const a = 1 - Math.exp(-dt * (reduced ? 14 : 6.5)); camera.position.lerp(wanted, a); cameraLook.lerp(target, 1 - Math.exp(-dt * 12));}
    if (!reduced && p.shake > 0) {camera.position.x += Math.sin(now * 91) * p.shake * .45; camera.position.y += Math.cos(now * 73) * p.shake * .35;}
    const floor = terrainHeight(camera.position.x + originX, camera.position.z + originZ, seed, 'plane') + 3;
    if (camera.position.y < floor) camera.position.y = floor;
    camera.up.copy(camUp); camera.lookAt(cameraLook);
    const wantFov = reduced ? 56 : 54 + clamp((p.speed - 38) / 46, 0, 1) * 12 + (p.ringBoost > 0 ? 3 : 0);
    fov += (wantFov - fov) * (1 - Math.exp(-dt * 4));
    if (Math.abs(camera.fov - fov) > .01) {camera.fov = fov; camera.updateProjectionMatrix();}
    previousTime = s.time; previousCamera = p.camera; previousX = p.x; previousY = p.y; previousZ = p.z;
    sky.position.copy(camera.position);
    // Flying through a cloud whites out the view for a moment.
    let inside = 0;
    for (let i = 0; i < ringClouds.count; i++) {
      const [cx0, cy0, cz0, size] = rw[i], d = Math.hypot(cx0 - originX - camera.position.x, cy0 - camera.position.y, cz0 - originZ - camera.position.z);
      inside = Math.max(inside, clamp(1.25 - d / (size * .5), 0, 1));
    }
    veil += (inside - veil) * (1 - Math.exp(-dt * 10));
    renderer.render(world, camera);

    // Compose: the 3D frame, wind streaks at speed, the cloud veil, then the HUD.
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(canvas, 0, 0, width, height);
    if (!reduced) streaks(ctx, width, height, p, now);
    if (veil > .02) {ctx.fillStyle = `rgba(246,249,252,${(veil * .8).toFixed(3)})`; ctx.fillRect(0, 0, width, height);}
    if (!options.gameplayOnly) hud(ctx, s, width, height, now, {eventShown, camera, originX, originZ, reduced});
    ctx.restore();
    const info = renderer.info, f = frameInfo;
    f.calls = info.render.calls; f.triangles = info.render.triangles; f.geometries = info.memory.geometries; f.textures = info.memory.textures;
    f.w = w; f.h = h; f.x = x; f.y = p.y; f.z = z; f.list = list; f.flareCount = flareCount; f.smoke = smoke; f.sparkCount = sparkCount; f.drawn = true;
    stats = null;
  }
  // The numbers of the last frame, kept in one object; stats() builds its report only when asked.
  const frameInfo = {drawn: false};
  function currentStats() {
    if (stats || !frameInfo.drawn) return stats || {};
    const {w, h, x, z, y, list, flareCount, smoke, sparkCount} = frameInfo, info = frameInfo;
    return stats = {kind: 'plane', renderer: 'plane-3d', chunks: chunks.size, chunk: centreKey, pending: pending.length, built, buildMs: Math.round(buildMs * 100) / 100,
      drawCalls: info.calls, triangles: info.triangles, geometries: info.geometries, textures: info.textures,
      webgl: true, buffer: [w, h], vehicle: [x, y, z], camera: camera.position.toArray(), cameraUp: camera.up.toArray(), fov: Math.round(fov * 10) / 10,
      attitude: plane.group.quaternion.toArray(), propeller: plane.propeller.rotation.z,
      controlSurfaces: {left: plane.ailerons[0].rotation.x, right: plane.ailerons[1].rotation.x, elevator: plane.elevator.rotation.x, rudder: plane.rudder.rotation.y},
      rings: list.map(r => r.id), ringClouds: ringClouds.count, flares: flareCount, smoke, sparks: sparkCount, veil: Math.round(veil * 100) / 100,
      shadow: blob.visible, sound: audio.stats()};
  }

  // Wind streaks: thin lines rushing past the edges of the view when the plane is fast.
  const STREAKS = Array.from({length: 26}, (_, i) => ({a: i * 2.3999 % TAU, r: .55 + (i * .618 % 1) * .5, speed: .8 + (i * .37 % 1) * .7}));
  function streaks(ctx, w, h, p, now) {
    const amount = clamp((p.speed - 52) / 30, 0, 1) + (p.ringBoost > 0 ? .5 * p.ringBoost / 1.6 : 0);
    if (amount < .03) return;
    const cx = w / 2, cy = h * .46, reach = Math.hypot(w, h) * .55;
    ctx.strokeStyle = '#ffffff'; ctx.lineCap = 'round'; ctx.lineWidth = Math.max(1, h / 540);
    for (const st of STREAKS) {
      const t = (now * st.speed * (1 + amount) + st.r) % 1, r0 = reach * (st.r + t * .5), r1 = r0 + reach * .12 * (.5 + amount);
      ctx.globalAlpha = Math.min(.4, amount * .35) * Math.sin(t * Math.PI);
      ctx.beginPath(); ctx.moveTo(cx + Math.cos(st.a) * r0, cy + Math.sin(st.a) * r0 * .7); ctx.lineTo(cx + Math.cos(st.a) * r1, cy + Math.sin(st.a) * r1 * .7); ctx.stroke();
    }
    ctx.globalAlpha = 1;
  }

  const api = {draw, stats: currentStats, dispose() {
    if (disposed) return; disposed = true; audio.dispose(); if (attached) renderers.delete(attached);
    for (const key of [...chunks.keys()]) removeChunk(key);
    for (const mesh of [trunks, pines, crowns, rocks, clouds, ringClouds, flares, trail]) mesh.dispose();
    kit.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }};
  return api;
}

// ======================================================================================
// HUD, in a 1280 x 720 frame scaled to the canvas. One short line at a time.

const TIP_TEXT = {
  ring: () => 'Fly through the ring',
  line: () => 'Fly straight from ring to ring: the inner circle lights up on a clean line',
  turn: m => m === 'keyboard' ? 'Left and right arrows turn' : m === 'gamepad' ? 'The left stick turns' : 'Tilt left or right to turn',
  loop: m => m === 'keyboard' ? 'Tap the down arrow twice to loop' : m === 'gamepad' ? 'Pull the left stick all the way back to loop' : 'Pull the phone all the way back to loop',
  roll: m => m === 'keyboard' ? 'Tap left or right twice to roll' : m === 'gamepad' ? 'L or R rolls' : 'Tilt all the way to one side to roll',
  boost: m => m === 'keyboard' ? 'Hold Y to boost' : 'Hold BOOST for full speed',
  fire: m => m === 'keyboard' ? 'Space launches fireworks' : 'FIRE launches fireworks',
};
const EVENT_TEXT = {ring: e => e.clean ? `CLEAN x${e.chain}` : `RING ${e.n}`, loop: () => 'LOOP!', roll: () => 'ROLL!', miss: () => 'Missed. New rings ahead'};
// The small line under a ring's word: what the pass earned, and a chain that just ended.
const EVENT_NOTE = {
  ring: e => e.points === undefined ? '' : e.clean ? `+${e.points}${e.fast ? '  ·  fast x2' : ''}` : `Lined up late +${e.points}${e.lost > 1 ? `  ·  chain x${Math.min(LINE.chainMax, e.lost)} over` : ''}`,
  miss: e => e.lost > 1 ? `Chain x${Math.min(LINE.chainMax, e.lost)} over` : '',
};
function text(ctx, value, x, y, size, weight = 800, color = '#ffffff', align = 'left') {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(String(value), x, y);
}
// A dark outline instead of a blurred shadow: as readable, and no blur pass per draw.
function shadowText(ctx, value, x, y, size, weight, color, align) {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, size * .14); ctx.strokeStyle = 'rgba(8,24,32,.5)';
  ctx.strokeText(String(value), x, y + 1); ctx.fillStyle = color; ctx.fillText(String(value), x, y);
}
function pill(ctx, x, y, w, h, fill) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();}

function hud(ctx, s, w, h, now, {eventShown, camera, originX, originZ, reduced}) {
  const scale = Math.min(w / 1280, h / 720);
  ctx.translate((w - 1280 * scale) / 2, (h - 720 * scale) / 2); ctx.scale(scale, scale);
  const p = s.vehicle, status = planeStatus(p), mode = p.mode || 'flight', rings = p.rings || {passed: 0, streak: 0};
  // Rings, top left.
  ctx.strokeStyle = 'rgba(255,190,60,.35)'; ctx.lineWidth = 10; ctx.beginPath(); ctx.arc(58, 62, 17, 0, TAU); ctx.stroke();
  ctx.strokeStyle = GOLD; ctx.lineWidth = 5; ctx.beginPath(); ctx.arc(58, 62, 17, 0, TAU); ctx.stroke();
  shadowText(ctx, rings.passed, 88, 62, 44, 900, '#ffffff');
  text(ctx, 'RINGS', 40, 100, 12, 800, 'rgba(255,255,255,.9)');
  if (rings.streak > 1) text(ctx, `STREAK ${rings.streak}`, 92, 100, 12, 900, GOLD);
  linePanel(ctx, p);
  // Speed and height, top right.
  shadowText(ctx, Math.round(p.speed * 3.6), 1240, 60, 40, 900, '#ffffff', 'right');
  text(ctx, 'KM/H', 1240, 92, 12, 800, 'rgba(255,255,255,.9)', 'right');
  text(ctx, `HEIGHT ${Math.max(0, Math.round(p.y))} M`, 1240, 112, 12, 800, 'rgba(255,255,255,.75)', 'right');
  // The moment: a ring, a stunt, or a miss explained.
  if (eventShown && now - eventShown.shownAt < 1.4 && now >= eventShown.shownAt) {
    const age = now - eventShown.shownAt, pop = reduced ? 1 : 1 + Math.max(0, .25 - age) * 1.6, alpha = Math.min(1, (1.4 - age) / .35);
    ctx.save(); ctx.globalAlpha = alpha; ctx.translate(640, 196); ctx.scale(pop, pop);
    const miss = eventShown.kind === 'miss';
    shadowText(ctx, EVENT_TEXT[eventShown.kind]?.(eventShown) ?? '', 0, 0, miss ? 26 : 50, 900, miss ? '#ffffff' : eventShown.kind === 'ring' ? GOLD : '#ffffff', 'center');
    const note = EVENT_NOTE[eventShown.kind]?.(eventShown);
    if (note) shadowText(ctx, note, 0, miss ? 30 : 44, 20, 800, eventShown.clean ? GOLD : '#ffffff', 'center');
    ctx.restore();
  }
  if ((p.assist?.ground ?? 0) > .6 || p.rescue > 0) {
    pill(ctx, 566, 236, 148, 30, 'rgba(255,177,61,.92)'); text(ctx, 'PULLING UP', 640, 251, 13, 900, INK, 'center');
  }
  ringArrow(ctx, p, camera, originX, originZ, w, h, scale, now, reduced);
  // One line at the bottom: the controller's state if it needs a hand, otherwise the next tip.
  const needsHelp = !['tilt', 'gamepad', 'keyboard'].includes(status.state);
  const tip = currentTip(p), line = needsHelp ? status.tv : tip ? TIP_TEXT[tip](mode) : '';
  if (line) {
    ctx.font = `700 19px ${FONT}`; const width = ctx.measureText(line).width + 44;
    pill(ctx, 640 - width / 2, 658, width, 38, needsHelp ? 'rgba(255,240,214,.95)' : 'rgba(10,32,42,.55)');
    text(ctx, line, 640, 678, 19, 700, needsHelp ? INK : '#ffffff', 'center');
  }
  controller(ctx, p, status, now);
  if (p.paused || !p.connected) {ctx.fillStyle = 'rgba(8,24,30,.4)'; ctx.fillRect(-2000, -2000, 5280, 4720);}
  if (!p.connected) {
    pill(ctx, 440, 318, 400, 84, 'rgba(255,252,240,.96)');
    text(ctx, 'Controller disconnected', 640, 346, 26, 800, INK, 'center');
    text(ctx, status.tv, 640, 378, 15, 600, '#40626a', 'center');
  } else if (p.menu) drawMenu(ctx, p, planeMenu(p), {y: 214, foot: menuFoot(mode, s.players?.[0]?.source), accent: GOLD, ink: INK, panel: 'rgba(10,32,42,.92)', text: '#ffffff', soft: 'rgba(255,255,255,.75)', font: FONT});
}

// The clean line, under the rings: points, the chain, and what the next clean ring is worth.
// It appears once the first ring is behind the pilot, so the opening seconds stay uncluttered.
function linePanel(ctx, p) {
  const line = p.line, rings = p.rings;
  if (!line || !rings || rings.passed < 1) return;
  pill(ctx, 28, 118, 262, 66, 'rgba(10,32,42,.52)');
  text(ctx, 'CLEAN LINE', 46, 136, 11, 900, 'rgba(255,255,255,.85)');
  const chain = Math.min(LINE.chainMax, line.chain);
  text(ctx, chain ? `x${chain}` : 'NO CHAIN', 272, 136, 11, 900, chain ? GOLD : 'rgba(255,255,255,.6)', 'right');
  shadowText(ctx, line.score, 46, 161, 24, 900, '#ffffff');
  ctx.font = `900 24px ${FONT}`; const w = ctx.measureText(String(line.score)).width;
  const on = line.aim !== null && line.aim <= LINE.clean;
  text(ctx, on ? 'Lined up' : `Next clean +${linePoints(line.chain + 1, false)}`, 58 + w, 162, 13, 800, on ? GOLD : 'rgba(255,255,255,.85)');
}

// The live controller, bottom left: what the phone sends right now. The phone turns as far as
// it is tilted, an arrow shows a climb or dive, the lever shows the speed setting, and the keys
// light as they are pressed.
function controller(ctx, p, status, now) {
  const input = p.input || {x: 0, y: 0, throttle: 0, keys: []}, mode = p.mode || 'flight', ok = ['tilt', 'gamepad', 'keyboard'].includes(status.state);
  const x0 = 34, y0 = 622, lx = x0 + 112;
  const label = mode === 'flight' ? (['tilt', 'waiting'].includes(status.state) ? 'TILT ON' : status.state === 'drag' ? 'DRAG' : 'TILT OFF') : mode === 'gamepad' ? 'GAMEPAD' : 'KEYBOARD';
  ctx.font = `900 12px ${FONT}`;
  // As wide as its longest word needs, with the round end's room after it.
  pill(ctx, x0 - 12, y0 - 40, Math.max(236, lx + 38 + ctx.measureText(label).width + 26 - (x0 - 12)), 80, 'rgba(10,32,42,.52)');
  ctx.save(); ctx.translate(x0 + 40, y0 - 2);
  if (mode === 'flight') {
    ctx.rotate(input.x * 40 * Math.PI / 180);
    ctx.scale(1, 1 - Math.abs(input.y) * .28);
    ctx.fillStyle = ok ? '#f6fbff' : 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.roundRect(-34, -18, 68, 36, 8); ctx.fill();
    ctx.fillStyle = ok ? '#1f6f86' : '#8aa1a8'; ctx.beginPath(); ctx.roundRect(-28, -12, 56, 24, 4); ctx.fill();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
  } else if (mode === 'gamepad') {
    ctx.strokeStyle = 'rgba(255,255,255,.8)'; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.arc(0, 0, 24, 0, TAU); ctx.stroke();
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(input.x * 15, input.y * 15, 10, 0, TAU); ctx.fill();
  } else {
    const keys = new Set(input.keys);
    for (const [k, dx, dy, glyph] of [[12, 0, -12, '↑'], [13, 0, 12, '↓'], [14, -24, 12, '←'], [15, 24, 12, '→']]) {
      ctx.fillStyle = keys.has(k) ? '#ffffff' : 'rgba(255,255,255,.28)'; ctx.beginPath(); ctx.roundRect(dx - 10, dy - 10, 20, 20, 4); ctx.fill();
      text(ctx, glyph, dx, dy + 1, 12, 900, keys.has(k) ? INK : '#ffffff', 'center');
    }
  }
  ctx.restore();
  if (mode === 'flight' && Math.abs(input.y) > .08) {
    const up = input.y > 0, len = 9 + Math.abs(input.y) * 15, ax = x0 + 92, ay = y0 - 2, tip = up ? -len : len;
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(ax, ay + tip); ctx.lineTo(ax - 7, ay + tip * .45); ctx.lineTo(ax + 7, ay + tip * .45); ctx.fill();
    ctx.fillRect(ax - 2, Math.min(ay, ay + tip * .5), 4, Math.abs(tip * .5));
  }
  // The speed lever: a track and a knob at the throttle setting (gold while boosting).
  const top = y0 - 28, h = 44, t = p.boosting ? 1 : clamp(p.throttle ?? 0, 0, 1);
  ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.beginPath(); ctx.roundRect(lx - 3, top, 6, h, 3); ctx.fill();
  ctx.fillStyle = p.boosting ? GOLD : '#ffffff'; ctx.beginPath(); ctx.roundRect(lx - 9, top + h * (1 - t) - 4, 18, 8, 4); ctx.fill();
  text(ctx, 'SPEED', lx, y0 + 28, 9, 900, 'rgba(255,255,255,.7)', 'center');
  ctx.fillStyle = ok ? '#7ef0a8' : '#ffc46b'; ctx.beginPath(); ctx.arc(lx + 28, y0 - 14, 4.5, 0, TAU); ctx.fill();
  text(ctx, label, lx + 38, y0 - 14, 12, 900, '#ffffff');
  const keys = p.input?.keys || [], names = mode === 'keyboard' ? ['SPACE', 'SHIFT', 'X', 'Y'] : ['FIRE', 'BRAKE', 'STEADY', 'BOOST'];
  const lit = [0, 1, 2, 3].filter(i => keys.includes(i)).map(i => names[i]).join(' ');
  if (lit) text(ctx, lit, lx + 28, y0 + 10, 11, 900, GOLD);
}

// An arrow at the edge of the view toward the ring to fly through, when it is off screen.
const arrowVec = new T.Vector3();
function ringArrow(ctx, p, camera, originX, originZ, w, h, scale, now, reduced) {
  const ring = p.rings?.list?.[0];
  if (!ring || !camera) return;
  arrowVec.set(ring.x - originX, ring.y, ring.z - originZ).project(camera);
  const behind = arrowVec.z > 1;
  let nx = arrowVec.x, ny = -arrowVec.y;
  if (behind) {nx = -nx; ny = -ny;}
  if (!behind && Math.abs(nx) < .86 && Math.abs(ny) < .8) return;
  const angle = Math.atan2(ny * 9, nx * 16), rx = 560, ry = 290;
  const k = Math.min(rx / Math.abs(Math.cos(angle) || 1e-6), ry / Math.abs(Math.sin(angle) || 1e-6));
  const ax = 640 + Math.cos(angle) * Math.min(k, 600), ay = 360 + Math.sin(angle) * Math.min(k, 320);
  ctx.save(); ctx.translate(ax, ay); ctx.rotate(angle);
  ctx.globalAlpha = reduced ? 1 : .8 + Math.sin(now * 6) * .2;
  ctx.fillStyle = GOLD; ctx.strokeStyle = 'rgba(70,40,0,.55)'; ctx.lineWidth = 3; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(20, 0); ctx.lineTo(-10, -15); ctx.lineTo(-4, 0); ctx.lineTo(-10, 15); ctx.closePath(); ctx.stroke(); ctx.fill();
  ctx.restore();
}
