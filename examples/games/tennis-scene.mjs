// Rally Court's shared screen: a stadium court in three.js, drawn into the host's 2D canvas with a
// quiet HUD on top. Local geometry, shaders and canvas text only; no network assets or fonts.
//
// Cost: the whole static stadium is one merged mesh, every player part is an instanced primitive
// shared by all players (six draws for four players), only moving things cast shadows into one
// 1024 map that covers the court, the crowd moves in its vertex shader, and nothing is allocated
// per frame in the update loop. Players on both teams get a split screen, each from behind their own side.
import * as T from '../../vendor/three/three.module.min.js';
import {COURT, STAR, scoreLabels, promptFor, decidingPoint} from './tennis.mjs';

const FONT = '"Avenir Next", "Trebuchet MS", "Segoe UI", sans-serif';
const PAPER = '#fffdf3', LIME = '#e6f86d', GLASS = 'rgba(10,30,36,.84)', SOFT = '#bfd5d1', INK = '#0f2a2e';
const PALETTE = ['#f0663f', '#33b1cc', '#f2c94c', '#a98be8'];
const SKINS = ['#e8b28a', '#9f6a4a', '#f3cda9', '#77503a'];
const HAIR = ['#2b2522', '#6d452a', '#d8b679', '#1d2933'];
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const smooth = x => x * x * (3 - 2 * x);
const signFor = team => team === 0 ? 1 : -1;
const RACKET_HEAD = .56, RACKET_SCALE = 1.25; // grip to the middle of the strings, in racket units

// The standard binding records each seat's controller mode; older hosts may attach mode or a source.
const controllerOf = p => {
  const mode = p?.controllerMode || p?.mode;
  return mode === 'keyboard' || p?.source === 'keyboard' ? 'keyboard' : mode === 'gamepad' || p?.source === 'gamepad' ? 'gamepad' : 'remote';
};

/** Static geometry merged by vertex colour into one buffer: one draw for a whole stadium. */
class Batch {
  constructor() {this.pos = []; this.nor = []; this.col = []; this.uv = []; this.idx = []; this.count = 0;}
  add(geometry, matrix, color, uvScale = null) {
    const p = geometry.attributes.position, n = geometry.attributes.normal, u = geometry.attributes.uv;
    const normals = new T.Matrix3().getNormalMatrix(matrix), v = new T.Vector3(), c = new T.Color(color);
    for (let i = 0; i < p.count; i++) {
      v.fromBufferAttribute(p, i).applyMatrix4(matrix); this.pos.push(v.x, v.y, v.z);
      v.fromBufferAttribute(n, i).applyMatrix3(normals).normalize(); this.nor.push(v.x, v.y, v.z);
      this.col.push(c.r, c.g, c.b);
      this.uv.push(u ? u.getX(i) * (uvScale?.[0] ?? 1) : 0, u ? u.getY(i) * (uvScale?.[1] ?? 1) : 0);
    }
    if (geometry.index) for (let i = 0; i < geometry.index.count; i++) this.idx.push(this.count + geometry.index.getX(i));
    else for (let i = 0; i < p.count; i++) this.idx.push(this.count + i);
    this.count += p.count;
  }
  build() {
    const g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('color', new T.Float32BufferAttribute(this.col, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2));
    g.setIndex(this.count > 65535 ? new T.Uint32BufferAttribute(this.idx, 1) : new T.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingSphere();
    return g;
  }
}
const M = new T.Matrix4(), Q = new T.Quaternion(), E = new T.Euler(), P = new T.Vector3(), S = new T.Vector3();
function place(x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  return M.compose(P.set(x, y, z), Q.setFromEuler(E.set(rx, ry, rz)), S.set(sx, sy, sz));
}
function canvasTexture(width, height, paint, repeat = false) {
  const c = document.createElement('canvas'); c.width = width; c.height = height;
  paint(c.getContext('2d'), width, height);
  const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = T.RepeatWrapping;
  return t;
}

export function createRenderer({sound, maxPixels = 1920 * 1080} = {}) {
  const surface = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas: surface, antialias: true, alpha: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  renderer.setScissorTest(true);
  const world = new T.Scene();
  world.fog = new T.Fog('#cfe3e4', 70, 190);
  const owned = {geometries: new Set(), materials: new Set(), textures: new Set()};
  const geo = g => {owned.geometries.add(g); return g;};
  const mat = m => {owned.materials.add(m); return m;};
  const tex = t => {owned.textures.add(t); return t;};
  const motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  // Light: a warm low sun from behind the near left corner, a sky fill and a bounce from the court.
  world.add(new T.HemisphereLight('#dcefff', '#5a7d5c', 1.55));
  const sun = new T.DirectionalLight('#fff0d4', 2.7);
  sun.position.set(-14, 26, 10); sun.target.position.set(0, 0, 0); world.add(sun, sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {left: -18, right: 18, top: 18, bottom: -18, near: 8, far: 60});
  sun.shadow.bias = -.0008; sun.shadow.normalBias = .03; sun.shadow.radius = 2.5;

  // Sky: a gradient with a sun glow. Cheap per pixel; no textures.
  const skyMaterial = mat(new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, toneMapped: false,
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 v;void main(){vec3 d=normalize(v);float h=max(d.y,0.);
      vec3 c=mix(vec3(.87,.93,.90),vec3(.30,.60,.86),pow(h,.62));
      float s=max(dot(d,normalize(vec3(-.5,.62,.35))),0.);c+=vec3(.55,.42,.22)*pow(s,40.)+vec3(.9,.8,.6)*pow(s,900.);
      gl_FragColor=vec4(c,1.);}`}));
  world.add(new T.Mesh(geo(new T.SphereGeometry(300, 24, 12)), skyMaterial));

  // ---- The court: a blue hard court inside a green run-off, crisp white lines. ----
  const grain = tex(canvasTexture(256, 256, (c, w, h) => {
    const image = c.createImageData(w, h); let seed = 7;
    for (let i = 0; i < image.data.length; i += 4) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const n = 228 + (seed >>> 24) / 255 * 27;
      image.data[i] = image.data[i + 1] = image.data[i + 2] = n; image.data[i + 3] = 255;
    }
    c.putImageData(image, 0, 0);
  }, true));
  grain.colorSpace = T.NoColorSpace;
  const floor = new Batch(), flat = geo(new T.PlaneGeometry(1, 1));
  floor.add(flat, place(0, 0, 0, 25, 44, 1, -Math.PI / 2), '#2f6f55', [10, 18]);
  floor.add(flat, place(0, .004, 0, 20.1, 38.6, 1, -Math.PI / 2), '#3b8a66', [8, 16]);
  floor.add(flat, place(0, .008, 0, 10.97, 23.77, 1, -Math.PI / 2), '#2e66a3', [5, 11]);
  const line = (x, z, w, d) => floor.add(flat, place(x, .012, z, w, d, 1, -Math.PI / 2), '#f4f8f2');
  for (const x of [-COURT.doubles, -COURT.singles, COURT.singles, COURT.doubles]) line(x, 0, .05, 23.82);
  for (const z of [-COURT.baseline, COURT.baseline]) {line(0, z, 11.02, .05); line(0, z - Math.sign(z) * .07, .05, .14);}
  for (const z of [-COURT.service, COURT.service]) line(0, z, 8.28, .05);
  line(0, 0, .05, 12.8);
  const court = new T.Mesh(geo(floor.build()), mat(new T.MeshStandardMaterial({vertexColors: true, map: grain, roughness: .88, metalness: 0})));
  court.receiveShadow = true; world.add(court);

  // ---- The stadium: one merged, vertex-coloured mesh. ----
  const stadium = new Batch(), box = geo(new T.BoxGeometry(1, 1, 1)), cylinder = geo(new T.CylinderGeometry(1, 1, 1, 10));
  const cube = (color, x, y, z, w, h, d, ry = 0) => stadium.add(box, place(x, y, z, w, h, d, 0, ry), color);
  // Net posts, tape and centre strap. The net cloth is a separate textured strip.
  for (const x of [-6.4, 6.4]) {stadium.add(cylinder, place(x, .54, 0, .05, 1.08, .05), '#1f3b40'); stadium.add(cylinder, place(x, 1.09, 0, .065, .04, .065), '#dde4e0');}
  const netTop = x => .914 + .156 * (x / 6.4) ** 2;
  for (let i = 0; i < 32; i++) {
    const a = -6.4 + i * 12.8 / 32, b = a + 12.8 / 32, y0 = netTop(a), y1 = netTop(b);
    stadium.add(box, place((a + b) / 2, (y0 + y1) / 2 - .025, 0, b - a + .01, .055, .03, 0, 0, Math.atan2(y1 - y0, b - a)), '#f7f6ee');
  }
  cube('#f7f6ee', 0, .45, 0, .05, .9, .035);
  // Stands: tiers of seats on both sides and behind both baselines, with a low wall in front.
  const riser = ['#3a5566', '#344d5d'], seatColors = ['#1f6fa8', '#185d8f'];
  for (const side of [-1, 1]) {
    for (let r = 0; r < 6; r++) {
      cube(riser[r % 2], side * (10.9 + r * .95), .3 + r * .45, 0, .95, .6 + r * .9, 35.5);
      cube(seatColors[r % 2], side * (10.75 + r * .95), .7 + r * .45, 0, .55, .14, 35.5);
    }
    cube('#26394a', side * 16.6, 2.9, 0, .6, 5.8, 36);
    cube('#f1f4f2', side * 16.6, 5.85, 0, .7, .12, 36.2);
    for (let r = 0; r < 4; r++) {
      cube(riser[r % 2], 0, .3 + r * .45, side * (22.4 + r * .95), 26, .6 + r * .9, .95);
      cube(seatColors[r % 2], 0, .7 + r * .45, side * (22.25 + r * .95), 26, .14, .55);
    }
    cube('#26394a', 0, 1.8, side * 26.4, 27, 3.6, .6);
    cube('#f1f4f2', 0, 3.65, side * 26.4, 27.2, .12, .7);
    // Corner blocks close the bowl.
    for (const end of [-1, 1]) cube('#2e4555', side * 13.9, 1.4, end * 20.6, 6.5, 2.8, 3.6);
  }
  // Umpire's chair and players' benches beside the net.
  cube('#1f4f61', -7.4, .9, 0, .7, .1, .7); cube('#1f4f61', -7.4, 1.25, -.3, .7, .7, .08);
  for (const [dx, dz] of [[-.28, -.28], [.28, -.28], [-.28, .28], [.28, .28]]) stadium.add(cylinder, place(-7.4 + dx, .45, dz, .035, .9, .035), '#e9eef0');
  for (const z of [-2.8, 2.8]) {cube('#1f4f61', 8.2, .45, z, .55, .08, 2.6); cube('#e9eef0', 8.2, .22, z - 1.1, .5, .44, .06); cube('#e9eef0', 8.2, .22, z + 1.1, .5, .44, .06);}
  // A landscape beyond the bowl: rounded hills and a ring of trees.
  const hill = geo(new T.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2));
  for (let i = 0; i < 14; i++) {
    const a = i / 14 * Math.PI * 2, r = 92 + (i % 3) * 14;
    stadium.add(hill, place(Math.cos(a) * r, -1, Math.sin(a) * r, 26 + (i % 4) * 7, 9 + (i % 5) * 3.2, 22), i % 2 ? '#6f9a6b' : '#5f8a62');
  }
  const cone = geo(new T.ConeGeometry(1, 1, 7));
  for (let i = 0; i < 36; i++) {
    const a = i / 36 * Math.PI * 2 + .05, r = 40 + (i * 7 % 5) * 3, x = Math.cos(a) * r, z = Math.sin(a) * r * 1.15, h = 6 + (i * 5 % 4) * 1.4;
    stadium.add(cylinder, place(x, 1, z, .25, 2, .25), '#6d5a43');
    stadium.add(cone, place(x, 2 + h / 2, z, 1.6 + (i % 3) * .3, h, 1.6 + (i % 3) * .3), i % 3 ? '#3f7653' : '#4f8a5c');
  }
  stadium.add(flat, place(0, -.02, 0, 400, 400, 1, -Math.PI / 2), '#78a25f');
  const stadiumMesh = new T.Mesh(geo(stadium.build()), mat(new T.MeshLambertMaterial({vertexColors: true})));
  world.add(stadiumMesh);

  // Net cloth: one strip with a woven alpha texture.
  const netCloth = tex(canvasTexture(64, 64, (c) => {c.clearRect(0, 0, 64, 64); c.strokeStyle = '#ffffff'; c.lineWidth = 6; c.strokeRect(0, 0, 64, 64);}, true));
  const netShape = new T.BufferGeometry(), netPos = [], netUv = [], netIdx = [];
  for (let i = 0; i <= 32; i++) {
    const x = -6.4 + i * 12.8 / 32, top = netTop(x) - .05;
    netPos.push(x, .03, 0, x, top, 0); netUv.push(i * 128 / 32, 0, i * 128 / 32, top / .1);
    if (i) {const k = i * 2; netIdx.push(k - 2, k - 1, k, k - 1, k + 1, k);}
  }
  netShape.setAttribute('position', new T.Float32BufferAttribute(netPos, 3));
  netShape.setAttribute('uv', new T.Float32BufferAttribute(netUv, 2)); netShape.setIndex(netIdx);
  world.add(new T.Mesh(geo(netShape), mat(new T.MeshBasicMaterial({color: '#16282c', map: netCloth, alphaTest: .5, side: T.DoubleSide, transparent: false}))));

  // Lettered boards around the court: one textured mesh.
  const boardText = tex(canvasTexture(1024, 128, (c, w, h) => {
    c.fillStyle = '#123a63'; c.fillRect(0, 0, w, h); c.fillStyle = '#0e2f52'; c.fillRect(0, h - 14, w, 14);
    c.textAlign = 'center'; c.textBaseline = 'middle';
    const word = (value, x, fill, max) => {let size = 64; c.font = `800 ${size}px ${FONT}`; while (c.measureText(value).width > max) c.font = `800 ${--size}px ${FONT}`; c.fillStyle = fill; c.fillText(value, x, h / 2);};
    word('RALLY COURT', w * .25, '#eef6ff', w * .42); word('CONTROLLER+', w * .75, LIME, w * .42);
  }, true));
  const boards = new Batch();
  for (const side of [-1, 1]) {
    boards.add(flat, place(side * 9.8, .5, 0, 39.2, 1, 1, 0, -side * Math.PI / 2), '#ffffff', [5, 1]);
    boards.add(flat, place(0, .5, side * 19.6, 19.6, 1, 1, 0, side > 0 ? Math.PI : 0), '#ffffff', [2.5, 1]);
  }
  world.add(new T.Mesh(geo(boards.build()), mat(new T.MeshLambertMaterial({map: boardText}))));
  // ---- The crowd: two instanced meshes that bob in their vertex shader when a point ends. ----
  const crowdUniforms = {uTime: {value: 0}, uCheer: {value: 0}};
  const crowdMaterial = mat(new T.MeshLambertMaterial({color: '#ffffff'}));
  crowdMaterial.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, crowdUniforms);
    shader.vertexShader = 'uniform float uTime;uniform float uCheer;attribute float aPhase;\n' + shader.vertexShader.replace('#include <project_vertex>',
      `vec4 mvPosition=vec4(transformed,1.);
      #ifdef USE_INSTANCING
      mvPosition=instanceMatrix*mvPosition;
      #endif
      mvPosition.y+=(.025*sin(uTime*1.7+aPhase*3.)+uCheer*max(0.,sin(uTime*9.+aPhase*6.283))*.22);
      mvPosition=modelViewMatrix*mvPosition;gl_Position=projectionMatrix*mvPosition;`);
  };
  const seats = [];
  let crowdSeed = 11;
  const random = () => ((crowdSeed = (Math.imul(crowdSeed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (const side of [-1, 1]) {
    for (let r = 0; r < 6; r++) for (let z = -16.6; z <= 16.6; z += .78) if (random() < .78) seats.push([side * (10.95 + r * .95), .77 + r * .45, z + (random() - .5) * .1, side > 0 ? -Math.PI / 2 : Math.PI / 2]);
    for (let r = 0; r < 4; r++) for (let x = -12; x <= 12; x += .78) if (random() < .78) seats.push([x + (random() - .5) * .1, .77 + r * .45, side * (22.45 + r * .95), side > 0 ? Math.PI : 0]);
  }
  const shirts = ['#e4573b', '#f2c94c', '#3fa7d6', '#ffffff', '#7bc47f', '#ef8db6', '#2d4b73', '#f39c4a', '#b896ed', '#e8e2d0'];
  const crowdBody = new T.InstancedMesh(geo(new T.CapsuleGeometry(.2, .36, 2, 8)), crowdMaterial, seats.length);
  const crowdHead = new T.InstancedMesh(geo(new T.IcosahedronGeometry(.15, 1)), crowdMaterial, seats.length);
  const phases = new Float32Array(seats.length), color = new T.Color();
  seats.forEach(([x, y, z, ry], i) => {
    crowdBody.setMatrixAt(i, place(x, y + .38, z, 1.25, 1, .9, 0, ry)); crowdHead.setMatrixAt(i, place(x, y + .86, z));
    crowdBody.setColorAt(i, color.set(shirts[Math.floor(random() * shirts.length)])); crowdHead.setColorAt(i, color.set(SKINS[Math.floor(random() * 4)]));
    phases[i] = random();
  });
  for (const mesh of [crowdBody, crowdHead]) {mesh.geometry.setAttribute('aPhase', new T.InstancedBufferAttribute(phases, 1)); mesh.frustumCulled = false; world.add(mesh);}

  // ---- Players: every part of every player is an instance of one of six meshes. ----
  const PARTS = 8; // players drawn at most (four seats, plus a preview)
  const partMaterial = mat(new T.MeshStandardMaterial({color: '#ffffff', roughness: .62, metalness: 0}));
  const lathe = points => geo(new T.LatheGeometry(points.map(([r, y]) => new T.Vector2(r, y)), 14));
  const kinds = {
    limb: {geometry: geo(new T.CapsuleGeometry(.5, 1, 3, 8)), per: 15},
    ball: {geometry: geo(new T.SphereGeometry(1, 14, 10)), per: 10},
    shirt: {geometry: lathe([[.0, -.30], [.17, -.29], [.19, -.1], [.235, .12], [.23, .2], [.19, .26], [.09, .3], [0, .3]]), per: 1},
    shorts: {geometry: lathe([[0, .08], [.175, .08], [.195, -.06], [.2, -.2], [0, -.2]]), per: 1},
    frame: {geometry: geo(new T.TorusGeometry(.5, .045, 6, 28)), per: 1},
  };
  for (const [name, kind] of Object.entries(kinds)) {
    kind.mesh = new T.InstancedMesh(kind.geometry, partMaterial, PARTS * kind.per);
    kind.mesh.castShadow = true; kind.mesh.receiveShadow = name !== 'frame'; kind.mesh.frustumCulled = false; kind.mesh.count = 0;
    kind.mesh.setColorAt(0, color.set('#ffffff'));
    world.add(kind.mesh);
  }
  const stringsTexture = tex(canvasTexture(128, 128, c => {
    c.clearRect(0, 0, 128, 128); c.strokeStyle = 'rgba(246,250,236,.95)'; c.lineWidth = 3;
    for (let i = 8; i < 128; i += 13) {c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 128); c.moveTo(0, i); c.lineTo(128, i); c.stroke();}
  }));
  const strings = new T.InstancedMesh(geo(new T.CircleGeometry(.5, 24)), mat(new T.MeshBasicMaterial({map: stringsTexture, transparent: true, depthWrite: false, side: T.DoubleSide})), PARTS);
  strings.frustumCulled = false; strings.count = 0; world.add(strings);

  // The ball: bright, outlined and always readable, with a short pace trail and a landing ring.
  const ballMaterial = mat(new T.MeshBasicMaterial({color: '#e8ff47', toneMapped: false}));
  const ballMesh = new T.Mesh(geo(new T.SphereGeometry(.11, 18, 12)), ballMaterial); ballMesh.castShadow = true;
  const outline = new T.Mesh(ballMesh.geometry, mat(new T.MeshBasicMaterial({color: '#1f3214', side: T.BackSide})));
  outline.scale.setScalar(1.28); ballMesh.add(outline); world.add(ballMesh);
  const trailMaterial = mat(new T.MeshBasicMaterial({color: '#f3ffb4', transparent: true, opacity: .32, depthWrite: false}));
  const trail = new T.InstancedMesh(ballMesh.geometry, trailMaterial, 10); trail.frustumCulled = false; trail.count = 0; world.add(trail);
  const ringMaterial = mat(new T.MeshBasicMaterial({color: '#ffffff', transparent: true, opacity: .85, depthWrite: false, toneMapped: false}));
  const rings = new T.InstancedMesh(geo(new T.RingGeometry(.82, 1, 40).rotateX(-Math.PI / 2)), ringMaterial, 16);
  rings.frustumCulled = false; rings.count = 0; rings.setColorAt(0, color.set('#ffffff')); world.add(rings);
  const blobMaterial = mat(new T.MeshBasicMaterial({color: '#0d2420', transparent: true, opacity: .28, depthWrite: false}));
  const blob = new T.Mesh(geo(new T.CircleGeometry(1, 20).rotateX(-Math.PI / 2)), blobMaterial); world.add(blob);

  const cameras = [new T.PerspectiveCamera(40, 16 / 9, .1, 420), new T.PerspectiveCamera(40, 16 / 9, .1, 420)];
  const follow = [new T.Vector3(), new T.Vector3()], lookAt = [new T.Vector3(), new T.Vector3()];
  const cameraReady = [false, false];

  // ---- Per-frame scratch (no allocation in the update loop). ----
  const v1 = new T.Vector3(), v2 = new T.Vector3(), v3 = new T.Vector3(), v4 = new T.Vector3(), v5 = new T.Vector3(), vUp = new T.Vector3(0, 1, 0);
  const q1 = new T.Quaternion(), q2 = new T.Quaternion(), q3 = new T.Quaternion(), m1 = new T.Matrix4(), m2 = new T.Matrix4();
  const basisX = new T.Vector3(), basisY = new T.Vector3(), basisZ = new T.Vector3();
  const joints = {shoulderR: new T.Vector3(), shoulderL: new T.Vector3(), elbowR: new T.Vector3(), elbowL: new T.Vector3(), handR: new T.Vector3(), handL: new T.Vector3(),
    hipR: new T.Vector3(), hipL: new T.Vector3(), kneeR: new T.Vector3(), kneeL: new T.Vector3(), footR: new T.Vector3(), footL: new T.Vector3(),
    neck: new T.Vector3(), head: new T.Vector3(), pelvis: new T.Vector3(), chest: new T.Vector3(), head2: new T.Vector3()};
  const racketQ = new T.Quaternion(), racketHead = new T.Vector3(), grip = new T.Vector3();
  const states = new Map(); // per player: run phase and last position, between frames
  const counts = {limb: 0, ball: 0, shirt: 0, shorts: 0, frame: 0, strings: 0};

  const tints = new Map(), tint = hex => tints.get(hex) || tints.set(hex, new T.Color(hex)).get(hex);
  function put(kind, matrix, colorValue) {
    const k = kinds[kind], i = counts[kind]++;
    k.mesh.setMatrixAt(i, matrix); k.mesh.setColorAt(i, tint(colorValue));
  }
  /** A capsule between two points. */
  function bone(a, b, radius, colorValue) {
    v4.subVectors(b, a); const length = Math.max(.001, v4.length());
    q1.setFromUnitVectors(vUp, v4.multiplyScalar(1 / length));
    m1.compose(v5.addVectors(a, b).multiplyScalar(.5), q1, S.set(radius * 2, length / 2 + radius * .2, radius * 2));
    put('limb', m1, colorValue);
  }
  function orb(at, sx, sy, sz, colorValue, rotation = null) {
    m1.compose(at, rotation || q3.identity(), S.set(sx, sy, sz)); put('ball', m1, colorValue);
  }
  /** Two-bone reach: places `mid` so the limb bends toward `pole`. */
  function reach(root, target, a, b, pole, mid) {
    v1.subVectors(target, root); let d = v1.length();
    d = clamp(d, Math.abs(a - b) + .02, a + b - .002); v1.setLength(d);
    target.copy(root).add(v1);
    const along = (a * a - b * b + d * d) / (2 * d), side = Math.sqrt(Math.max(0, a * a - along * along));
    v2.copy(pole).addScaledVector(v1, -pole.dot(v1) / (d * d)).normalize();
    mid.copy(root).addScaledVector(v1, along / d).addScaledVector(v2, side);
  }
  // Character local frame → world: right, up and forward of a player standing at (x, 0, z).
  let ox = 0, oz = 0, rightX = 1, forwardZ = -1, scale = 1, turnCos = 1, turnSin = 0;
  function local(out, x, y, z, turn = true) {
    const tx = turn ? x * turnCos + z * turnSin : x, tz = turn ? -x * turnSin + z * turnCos : z;
    return out.set(ox + tx * rightX * scale, y * scale, oz + tz * forwardZ * scale);
  }
  function racketOrientation(out, handle, face) {
    basisY.copy(handle).normalize(); basisZ.copy(face).addScaledVector(basisY, -face.dot(basisY)).normalize();
    basisX.crossVectors(basisY, basisZ);
    m2.makeBasis(basisX, basisY, basisZ); return out.setFromRotationMatrix(m2);
  }
  // Swing keyframes in the character's frame: handle direction and face, before, at and after contact.
  const KEYS = {
    forehand: [[.55, .25, -.8], [.15, .2, .95], [1, .12, .15], [0, 0, 1], [-.55, .62, .55], [-.3, .3, .9]],
    backhand: [[-.6, .3, -.75], [-.1, .2, .95], [-1, .12, .15], [0, 0, 1], [.5, .65, .55], [.3, .3, .9]],
    overhead: [[.25, -.6, -.6], [0, .4, .9], [.15, .95, .25], [0, -.2, 1], [.2, -.75, .6], [0, -.7, .5]],
    serve: [[.25, -.6, -.6], [0, .4, .9], [.15, .95, .25], [0, -.2, 1], [-.35, -.6, .65], [0, -.7, .5]],
  };
  const keyA = new T.Vector3(), keyB = new T.Vector3(), faceA = new T.Vector3(), faceB = new T.Vector3();
  function swingPose(out, dir, phase) {
    // phase: -1 backswing, 0 contact, +1 follow-through.
    const k = KEYS[dir] || KEYS.forehand, from = phase < 0 ? 0 : 2, mix = phase < 0 ? smooth(phase + 1) : smooth(phase);
    keyA.fromArray(k[from]); faceA.fromArray(k[from + 1]); keyB.fromArray(k[from + 2]); faceB.fromArray(k[from + 3]);
    keyA.lerp(keyB, mix); faceA.lerp(faceB, mix);
    // to world: local x is right, z forward
    v1.set(keyA.x * rightX, keyA.y, keyA.z * forwardZ); v2.set(faceA.x * rightX, faceA.y, faceA.z * forwardZ);
    return racketOrientation(out, v1, v2);
  }

  function poseActor(p, index, s, time, view) {
    const team = p.team ?? (index % 2), sign = signFor(team), lefty = p.hand === 'left' ? -1 : 1;
    let st = states.get(p.id);
    if (!st) {st = {phase: 0, x: p.x, z: p.z, lastTime: time, turn: 0}; states.set(p.id, st);}
    const step = Math.hypot(p.x - st.x, p.z - st.z), dtime = clamp(time - st.lastTime, 0, .1);
    st.x = p.x; st.z = p.z; st.lastTime = time;
    const runAmount = clamp((p.moving || 0) / 6, 0, 1);
    st.phase += step * 3.1 + dtime * runAmount * 2;
    ox = p.x; oz = p.z; rightX = sign; forwardZ = -sign; scale = views.length === 2 ? 1.08 : team === view.team ? 1.04 : 1.3;
    const colorValue = p.color || PALETTE[index % 4], skin = SKINS[(index * 3 + 1) % 4], hair = HAIR[(index * 2 + 1) % 4], dark = '#203a4a';
    // Swing timing from the game: contact at swingAt for bots and keys; motion players are drawn 1:1.
    const now = s ? s.time : 0, shot = s?.lastShot?.playerId === p.id ? s.lastShot : null;
    const age = now - (p.swingAt ?? -10);
    const meetMine = s?.meet && s.meet.playerId === p.id && !s.meet.missed ? s.meet : null;
    const toMeet = meetMine ? meetMine.at - now : Infinity;
    const live = !!p.racket;
    const serving = s && s.rallyPhase === 'serve' && s.server === p.id;
    // A key press that hit nothing still swings, so keys visibly work before the first ball.
    const pressAge = s && p.pressAt != null ? (s.phase === 'countdown' ? -s.countdown : s.time) - p.pressAt : Infinity;
    const practicing = !live && pressAge >= 0 && pressAge < .45 && !(age >= 0 && age < .5);
    // Body turn: coil before contact, uncoil through it.
    let targetTurn = 0;
    if (!live && meetMine && toMeet < .45) targetTurn = (meetMine.side === 'backhand' ? -1 : 1) * lefty * .55 * smooth(clamp(1 - toMeet / .45, 0, 1));
    if (!live && age >= 0 && age < .45 && p.swingDir !== 'serve') targetTurn = (p.swingDir === 'backhand' ? 1 : -1) * lefty * .5 * Math.sin(clamp(age / .4, 0, 1) * Math.PI / 2);
    // A live racket turns the body with the way its strings face (the side away from the phone's screen).
    if (live) {v1.set(0, 0, -1).applyQuaternion(q1.fromArray(p.racket)); targetTurn = Math.hypot(v1.x, v1.z) > .2 ? clamp(Math.atan2(v1.x * rightX, v1.z * forwardZ) * .45, -.55, .55) : 0;}
    st.turn += (targetTurn - st.turn) * (1 - Math.exp(-dtime * 14));
    turnCos = Math.cos(st.turn); turnSin = Math.sin(st.turn);
    // Legs: a running cycle along the movement, a ready crouch otherwise.
    const bob = Math.abs(Math.sin(st.phase)) * .05 * runAmount, crouch = meetMine && toMeet < .6 ? .06 : .02;
    const hipY = .93 - crouch + bob;
    for (const side of [1, -1]) {
      const hip = side > 0 ? joints.hipR : joints.hipL, knee = side > 0 ? joints.kneeR : joints.kneeL, foot = side > 0 ? joints.footR : joints.footL;
      const cycle = st.phase + (side > 0 ? 0 : Math.PI), swingLeg = Math.sin(cycle) * .32 * runAmount;
      local(hip, side * .1, hipY, 0, false);
      local(foot, side * .15, .08 + Math.max(0, Math.cos(cycle)) * .16 * runAmount, swingLeg + .02, false);
      local(v3, 0, 0, 1, false).sub(local(v5, 0, 0, 0, false)); // forward pole
      reach(hip, foot, .45 * scale, .45 * scale, v3, knee);
      // Shorts cover the top of the thigh; skin below.
      v5.lerpVectors(hip, knee, .42); bone(hip, v5, .088 * scale, dark); bone(v5, knee, .07 * scale, skin); bone(knee, foot, .062 * scale, skin);
      v1.set(foot.x, .05 * scale, foot.z + forwardZ * .07 * scale);
      q2.setFromAxisAngle(vUp, team === 0 ? 0 : Math.PI);
      orb(v1, .065 * scale, .055 * scale, .13 * scale, '#f6f7f2', q2);
    }
    // Torso, shorts, head and hair.
    local(joints.pelvis, 0, hipY, 0, false);
    q2.setFromAxisAngle(vUp, (team === 0 ? 0 : Math.PI) - st.turn * sign);
    m1.compose(joints.pelvis, q2, S.set(scale, scale, scale)); put('shorts', m1, dark);
    local(joints.chest, 0, hipY + .36, 0);
    m1.compose(joints.chest, q2, S.set(scale, scale, scale * .82)); put('shirt', m1, colorValue);
    local(joints.neck, 0, hipY + .66, 0); local(joints.head, 0, hipY + .84, 0);
    bone(joints.neck, local(v5, 0, hipY + .74, 0), .055 * scale, skin);
    orb(joints.head, .135 * scale, .15 * scale, .135 * scale, skin);
    local(v1, 0, hipY + .9, -.015); orb(v1, .142 * scale, .1 * scale, .145 * scale, hair);
    for (const side of [-1, 1]) {local(v1, side * .05, hipY + .855, .125); orb(v1, .018 * scale, .024 * scale, .012 * scale, '#1d2326');}
    // Shoulders and the racket arm.
    local(joints.shoulderR, .21 * lefty, hipY + .55, 0); local(joints.shoulderL, -.21 * lefty, hipY + .55, 0);
    if (live) {
      racketQ.fromArray(p.racket);
      // The phone's handle direction moves the hand around the body, and the hand follows the way the
      // strings face; the racket keeps the phone's exact orientation.
      v1.set(0, 1, 0).applyQuaternion(racketQ); v2.set(0, 0, -1).applyQuaternion(racketQ);
      const hx = v1.x * rightX, hz = v1.z * forwardZ, fx = v2.x * rightX;
      local(grip, .22 * lefty + hx * .24 + fx * .2, hipY + .14 + v1.y * .06, .33 + hz * .22);
    } else {
      // Ready, coil, contact and follow-through for bots and keys.
      let phase = null, dir = p.swingDir;
      if (meetMine && toMeet < .42 && toMeet >= 0) {phase = -clamp(toMeet / .42, 0, 1); dir = meetMine.side === 'overhead' ? 'overhead' : meetMine.side;}
      if (age >= 0 && age < .5) {phase = clamp(age / .32, 0, 1); dir = p.swingDir;}
      if (practicing) {phase = clamp(pressAge / .4 * 2 - 1, -1, 1); dir = serving ? 'serve' : 'forehand';}
      if (serving && !practicing) {
        // The racket is held up and back, ready to serve.
        racketOrientation(racketQ, v1.set(.2 * rightX, .55, -.75 * forwardZ), v2.set(0, -.2, forwardZ));
        local(grip, .3 * lefty, hipY + .62, -.08);
      } else if (phase !== null) {
        swingPose(racketQ, lefty < 0 && dir !== 'overhead' && dir !== 'serve' ? (dir === 'forehand' ? 'backhand' : 'forehand') : dir, phase);
        v1.set(0, 1, 0).applyQuaternion(racketQ);
        const hx = v1.x * rightX, hz = v1.z * forwardZ;
        local(grip, .2 * lefty + hx * .3, hipY + .12 + Math.max(0, v1.y) * .32, .3 + hz * .25);
      } else {
        racketOrientation(racketQ, v1.set(.25 * rightX * lefty, .7, .55 * forwardZ), v2.set(0, -.3, forwardZ));
        local(grip, .2 * lefty, hipY + .1, .32);
      }
    }
    // Reach: the racket head meets the ball. Toward the meeting point, at contact and just after.
    const meetBlend = meetMine ? smooth(clamp(1 - toMeet / .45, 0, 1)) : 0;
    const shotBlend = shot && age >= 0 && age < .35 ? smooth(1 - clamp(age / .35, 0, 1)) : 0;
    if (meetBlend > 0 || shotBlend > 0) {
      const w = Math.max(meetBlend, shotBlend);
      if (shotBlend >= meetBlend && shot) v3.set(shot.x, shot.y, shot.z); else v3.set(meetMine.x, meetMine.y, meetMine.z);
      if (!live) {
        // Keys and bots: the racket points from the shoulder toward the ball, strings facing the net,
        // so the head really meets it. A phone's racket keeps the phone's own orientation.
        v1.subVectors(v3, joints.shoulderR).normalize(); v2.set(0, 0, forwardZ);
        racketOrientation(q2, v1, v2); racketQ.slerp(q2, w);
      }
      v1.set(0, RACKET_HEAD * RACKET_SCALE * scale, 0).applyQuaternion(racketQ);
      v2.subVectors(v3, v1); // grip that puts the head on the ball
      v5.subVectors(v2, joints.shoulderR); const l = v5.length(), most = .78 * scale;
      if (l > most) v2.copy(joints.shoulderR).addScaledVector(v5, most / l);
      grip.lerp(v2, w);
    }
    joints.handR.copy(grip);
    local(v3, .2 * lefty, -1, -.6).sub(local(v5, 0, 0, 0)); // elbow pole: down and back
    reach(joints.shoulderR, joints.handR, .29 * scale, .27 * scale, v3, joints.elbowR);
    bone(joints.shoulderR, joints.elbowR, .052 * scale, skin); bone(joints.elbowR, joints.handR, .045 * scale, skin);
    bone(joints.shoulderR, v5.lerpVectors(joints.shoulderR, joints.elbowR, .45), .066 * scale, colorValue);
    orb(joints.handR, .05 * scale, .05 * scale, .05 * scale, skin);
    // The free hand: ready, raised for the toss, or out for balance in a stroke.
    if (serving) local(joints.handL, -.18 * lefty, hipY + .95, .25);
    else if (age >= 0 && age < .5) local(joints.handL, -.45 * lefty, hipY + .4, .25);
    else local(joints.handL, -.12 * lefty, hipY + .2, .32);
    local(v3, -.2 * lefty, -1, -.5).sub(local(v5, 0, 0, 0));
    reach(joints.shoulderL, joints.handL, .29 * scale, .27 * scale, v3, joints.elbowL);
    bone(joints.shoulderL, joints.elbowL, .052 * scale, skin); bone(joints.elbowL, joints.handL, .045 * scale, skin);
    bone(joints.shoulderL, v5.lerpVectors(joints.shoulderL, joints.elbowL, .45), .066 * scale, colorValue);
    orb(joints.handL, .05 * scale, .05 * scale, .05 * scale, skin);
    // The racket: grip, throat and an oval head with strings.
    const k = RACKET_SCALE * scale;
    bone(v1.set(0, -.1 * k, 0).applyQuaternion(racketQ).add(joints.handR), v2.set(0, .05 * k, 0).applyQuaternion(racketQ).add(joints.handR), .028 * k, '#1d2f36');
    bone(v1.set(0, .05 * k, 0).applyQuaternion(racketQ).add(joints.handR), v2.set(0, (RACKET_HEAD - .2) * k, 0).applyQuaternion(racketQ).add(joints.handR), .018 * k, '#2c3e46');
    racketHead.set(0, RACKET_HEAD * k, 0).applyQuaternion(racketQ).add(joints.handR);
    m1.compose(racketHead, racketQ, S.set(.38 * k, .5 * k, .38 * k)); put('frame', m1, colorValue);
    m1.compose(racketHead, racketQ, S.set(.36 * k, .47 * k, 1)); strings.setMatrixAt(counts.strings++, m1);
    // The ball sits in the free hand while a serve is waited for.
    st.held = serving;
    if (serving) (st.ballInHand ||= new T.Vector3()).copy(joints.handL).setY(joints.handL.y + .08 * scale + Math.abs(Math.sin(time * 2.4)) * .22);
    st.racketHead = st.racketHead || new T.Vector3(); st.racketHead.copy(racketHead);
    st.grip = st.grip || new T.Vector3(); st.grip.copy(joints.handR);
    st.foot = st.foot || new T.Vector3(); st.foot.set(p.x, 0, p.z);
    st.top = st.top || new T.Vector3(); st.top.set(p.x, (hipY + 1.02) * scale, p.z);
  }

  // ---- HUD helpers ----
  function round(ctx, x, y, w, h, r, fill) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();}
  function text(ctx, value, x, y, size, weight, fill, align = 'left') {
    ctx.fillStyle = fill; ctx.font = `${weight} ${size}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(String(value), x, y);
  }
  function fit(ctx, value, max, size, weight) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    let v = String(value);
    while (v.length > 3 && ctx.measureText(v).width > max) v = v.slice(0, -2) + '…';
    return v;
  }
  function pill(ctx, value, cx, y, size, fill, ink, pad = 22) {
    ctx.font = `700 ${size}px ${FONT}`;
    const w = ctx.measureText(value).width + pad * 2, h = size * 2.05;
    round(ctx, cx - w / 2, y - h / 2, w, h, h / 2, fill); text(ctx, value, cx, y + 1, size, 700, ink, 'center');
    return w;
  }
  let viewport = {width: 1280, height: 720, scale: 1, ox: 0, oy: 0};
  const projected = new T.Vector3();
  /** World → HUD units (1280 × 720 per canvas, letterboxed). */
  function project(camera, view, x, y, z, out) {
    projected.set(x, y, z).project(camera);
    out.x = (view.x0 + (projected.x + 1) / 2 * view.w) / viewport.scale - viewport.ox / viewport.scale;
    out.y = ((1 - projected.y) / 2 * viewport.height - viewport.oy) / viewport.scale;
    out.visible = projected.z > -1 && projected.z < 1;
    return out;
  }
  const spot = {x: 0, y: 0, visible: false}, spot2 = {x: 0, y: 0, visible: false};

  let helpOpen = false, inputCanvas = null;
  const helpBounds = {x: 1158, y: 22, w: 100, h: 40};
  function pointer(px, py) {
    const x = (px - viewport.ox) / viewport.scale, y = (py - viewport.oy) / viewport.scale;
    if (x >= helpBounds.x && x <= helpBounds.x + helpBounds.w && y >= helpBounds.y && y <= helpBounds.y + helpBounds.h) {helpOpen = !helpOpen; return true;}
    return false;
  }
  function toggleHelp(event) {
    const rect = inputCanvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    if (pointer((event.clientX - rect.left) * inputCanvas.width / rect.width, (event.clientY - rect.top) * inputCanvas.height / rect.height)) inputCanvas.focus?.({preventScroll: true});
  }
  function helpKey(event) {
    if (event.key === 'Escape' && helpOpen) {helpOpen = false; return true;}
    if ((event.key === '?' || event.key?.toLowerCase() === 'h') && !event.repeat) {helpOpen = !helpOpen; event.preventDefault?.(); return true;}
    return false;
  }

  let lastEffect = 0, lastState = null, prevGame = -1, prevFrame = -1, historyPoint = -1;
  let views = [], lastViews = '', drawnPlayers = [], reducedMotion = false, frameBall = null, statsCache = null;
  const ballHistory = Array.from({length: 12}, () => ({x: 0, y: 0, z: 0, at: -10}));
  let historyCount = 0;

  function chooseViews(players, s) {
    const teams = [0, 1].filter(team => players.some(p => p.team === team && !p.bot));
    const list = teams.length === 2 ? [0, 1] : [teams[0] ?? 0];
    const key = list.join(',');
    if (key !== lastViews) {lastViews = key; cameraReady[0] = cameraReady[1] = false;}
    return list;
  }

  function draw(ctx, s, {time = 0, lobby = null, gameplayOnly = false} = {}) {
    if (inputCanvas !== ctx.canvas) {
      inputCanvas?.removeEventListener('pointerup', toggleHelp); inputCanvas?.removeEventListener('keydown', helpKey);
      inputCanvas = ctx.canvas; inputCanvas.addEventListener('pointerup', toggleHelp); inputCanvas.addEventListener('keydown', helpKey);
    }
    statsCache = null;
    reducedMotion = !!motionPreference?.matches;
    const w0 = ctx.canvas.width, h0 = ctx.canvas.height;
    const k = Math.min(1, Math.sqrt(maxPixels / (w0 * h0))), w = Math.max(1, Math.round(w0 * k)), h = Math.max(1, Math.round(h0 * k));
    if (surface.width !== w || surface.height !== h) renderer.setSize(w, h, false);
    const scaleHud = Math.min(w0 / 1280, h0 / 720);
    viewport = {width: w0, height: h0, scale: scaleHud, ox: (w0 - 1280 * scaleHud) / 2, oy: (h0 - 720 * scaleHud) / 2};
    // Players: the match, or a lobby preview with you on the near side and a bot across the net.
    let players;
    if (s) players = s.players;
    else {
      const people = lobby?.players?.length ? lobby.players : [{id: 'preview-you', name: 'You', waiting: true}];
      players = people.slice(0, 2).map((p, i) => ({...p, team: 0, seat: i, bot: false, x: people.length > 1 ? (i ? -2.6 : 2.6) : .4, z: COURT.baseline + .6, moving: 0, swingAt: -10, color: p.color || PALETTE[i * 2]}));
      players.push({id: 'preview-bot', name: 'Mina', team: 1, seat: 0, bot: true, x: 0, z: -(COURT.baseline + .6), moving: 0, swingAt: -10, color: PALETTE[1]});
    }
    drawnPlayers = players;
    const viewTeams = chooseViews(players, s);
    views = viewTeams.map((team, i) => ({team, index: i, x0: viewTeams.length === 2 ? i * w0 / 2 : 0, w: viewTeams.length === 2 ? w0 / 2 : w0}));
    for (const kind of Object.values(kinds)) kind.mesh.count = 0;
    for (const key of Object.keys(counts)) counts[key] = 0;
    // A rewind or a long gap places the cameras at once instead of gliding there.
    const jump = prevFrame < 0 || time < prevFrame || time - prevFrame > .5 || (s && s.time < prevGame);
    if (jump) cameraReady[0] = cameraReady[1] = false;
    const frameDt = jump ? 1 / 60 : clamp(time - prevFrame, 0, .1);
    players.forEach((p, i) => poseActor(p, i, s, time, views[0]));
    for (const [name, kind] of Object.entries(kinds)) {kind.mesh.count = counts[name]; kind.mesh.instanceMatrix.needsUpdate = true; if (kind.mesh.instanceColor) kind.mesh.instanceColor.needsUpdate = true;}
    strings.count = counts.strings; strings.instanceMatrix.needsUpdate = true;
    for (const [id] of states) if (!players.some(p => p.id === id)) states.delete(id);

    // Ball: in the server's hand while waiting, otherwise where the game put it.
    const b = s?.ball;
    let bx = 0, by = -5, bz = 0;
    const server = s && players.find(p => p.id === s.server), serverState = server && states.get(server.id), held = serverState?.held ? serverState.ballInHand : null;
    if (held) {bx = held.x; by = held.y; bz = held.z;}
    else if (b) {bx = b.x; by = Math.max(.11, b.y); bz = b.z;}
    ballMesh.visible = !!s && s.phase !== 'end';
    ballMesh.position.set(bx, by, bz); ballMesh.rotation.set(time * 9, time * 5, 0);
    blob.visible = ballMesh.visible; blob.position.set(bx, .02, bz); blob.scale.setScalar(.12 + by * .05); blobMaterial.opacity = .32 / (1 + by * .35);
    frameBall = ballMesh.visible ? ballMesh.position : null;
    // A short trail of recent positions while a shot is in flight.
    if (!s || jump || s.pointId !== historyPoint || s.time < prevGame) {historyCount = 0; historyPoint = s?.pointId ?? -1;}
    if (s && s.rallyPhase === 'rally' && !reducedMotion) {
      const lastSample = historyCount ? ballHistory[(historyCount - 1) % ballHistory.length] : null;
      if (!lastSample || Math.hypot(bx - lastSample.x, by - lastSample.y, bz - lastSample.z) > .12) {
        const slot = ballHistory[historyCount % ballHistory.length]; slot.x = bx; slot.y = by; slot.z = bz; slot.at = time; historyCount++;
      }
    }
    trail.count = 0;
    if (s && s.rallyPhase === 'rally' && !reducedMotion) {
      for (let i = 1; i < Math.min(historyCount, 10); i++) {
        const sample = ballHistory[(historyCount - 1 - i) % ballHistory.length];
        if (time - sample.at > .2) break;
        m1.compose(v1.set(sample.x, sample.y, sample.z), q3.identity(), S.setScalar(1 - i / 10)); trail.setMatrixAt(trail.count++, m1);
      }
    }
    trail.instanceMatrix.needsUpdate = true;
    // Ground rings: each player's aim on the far court, and where the incoming ball will land.
    rings.count = 0;
    const ring = (x, z, radius, colorValue) => {m1.compose(v1.set(x, .02, z), q3.identity(), S.set(radius, 1, radius)); rings.setMatrixAt(rings.count, m1); rings.setColorAt(rings.count++, tint(colorValue));};
    if (s && s.phase !== 'end') {
      for (const p of players) {
        if (p.bot || !p.aim) continue;
        // Your next shot: the serve's spot in its box, or where your racket faces on the far court.
        const next = s.rallyPhase === 'serve' ? s.server === p.id : s.meet?.playerId === p.id && !s.meet.missed;
        if (!next && s.phase !== 'countdown') continue;
        ring(p.aim[0], p.aim[1], .55, p.aimFault ? '#ff8a6b' : p.color || PALETTE[0]);
      }
      if (s.rallyPhase === 'rally' && s.meet?.landing && !s.meet.missed) ring(s.meet.landing[0], s.meet.landing[1], .3, '#ffffff');
      // Each person's side's gold star ring, while it is lit: a wide band and a small bullseye.
      if (s.starTargets && s.phase === 'play') for (const team of [0, 1]) {
        if (!players.some(p => !p.bot && p.team === team) || s.starRest?.[team] > 0) continue;
        const [x, z] = s.starTargets[team], beat = reducedMotion ? 1 : 1 + Math.sin(time * 5) * .04;
        ring(x, z, STAR.r * beat, '#ffc93a'); ring(x, z, STAR.r * .62 * beat, '#ffe9a0'); ring(x, z, STAR.r * .26, '#ffc93a');
      }
    } else if (!s) for (const p of players) if (!p.bot && p.aim) ring(p.aim[0], p.aim[1], .55, p.color || PALETTE[0]);
    rings.instanceMatrix.needsUpdate = true; if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
    // Crowd: a constant small sway, and a cheer after each point.
    const cheering = !!s && !reducedMotion && (s.rallyPhase === 'point' || s.phase === 'end');
    crowdUniforms.uTime.value = time;
    crowdUniforms.uCheer.value += ((cheering ? 1 : 0) - crowdUniforms.uCheer.value) * (1 - Math.exp(-frameDt * 6));
    // Sounds for new game events, once each.
    if (s) {
      if (s.time < prevGame || !lastState) lastEffect = s.effectId;
      for (const e of s.effects) if (e.id > lastEffect && s.time - e.at < .3) {
        sound?.play(e.type === 'hit' ? 'tennisHit' : e.type === 'bounce' ? 'tennisBounce' : e.type === 'point' ? 'tennisCheer' : 'whoosh', e.power, .025);
        if (e.match) sound?.play('win');
      }
      lastEffect = s.effectId; lastState = s;
    } else {lastState = null; lastEffect = 0;}
    prevFrame = time; prevGame = s ? s.time : -1;

    // Render each view from behind its own team.
    renderer.shadowMap.needsUpdate = true;
    for (const view of views) {
      const camera = cameras[view.index], sign = signFor(view.team);
      const team = players.filter(p => p.team === view.team);
      const focus = (s && team.find(p => p.id === s.meet?.playerId && !p.bot)) || (s && team.find(p => p.id === s.server && s.rallyPhase === 'serve')) || team.find(p => !p.bot) || team[0];
      const fx = clamp((focus?.x ?? 0) * .45, -2.6, 2.6);
      const split = views.length === 2;
      const vw = Math.round(view.w * k), vx = Math.round(view.x0 * k);
      // High behind the baseline, about 25 degrees down: your player near the bottom, the whole far court above.
      // A long lens from far behind: the far player stays large and the court keeps its shape.
      camera.aspect = vw / h; camera.fov = split ? 35 : 30; camera.updateProjectionMatrix();
      v1.set(fx, split ? 12.5 : 10.5, sign * (split ? 34 : 30));
      v2.set(fx * .6, split ? .8 : 0, sign * (split ? 4 : 3.6));
      if (!cameraReady[view.index]) {follow[view.index].copy(v1); lookAt[view.index].copy(v2); cameraReady[view.index] = true;}
      const blend = 1 - Math.exp(-frameDt * (reducedMotion ? 2.5 : 4));
      follow[view.index].lerp(v1, blend); lookAt[view.index].lerp(v2, blend);
      camera.position.copy(follow[view.index]); camera.lookAt(lookAt[view.index]); camera.updateMatrixWorld();
      renderer.setViewport(vx, 0, vw, h); renderer.setScissor(vx, 0, vw, h);
      renderer.render(world, camera);
      view.camera = camera;
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    // Plain bilinear scaling: the 3D court is drawn at most 1920 × 1080 and scaled up by about 1.5 at
    // most; 'high' quality scaling tripled the GPU time of a Retina-sized frame for no visible gain.
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'low';
    ctx.drawImage(surface, 0, 0, w, h, 0, 0, w0, h0);
    ctx.translate(viewport.ox, viewport.oy); ctx.scale(viewport.scale, viewport.scale);
    if (!gameplayOnly) hud(ctx, s, players, lobby, time);
    ctx.restore();
  }

  function hud(ctx, s, players, lobby, time) {
    const split = views.length === 2;
    if (split) {ctx.fillStyle = 'rgba(8,24,28,.9)'; ctx.fillRect(638, 0, 4, 720);}
    for (const view of views) {
      const cx = split ? (view.index ? 960 : 320) : 640, width = split ? 600 : 1180;
      const humans = players.filter(p => p.team === view.team && !p.bot);
      const human = (s && humans.find(p => p.id === s.meet?.playerId)) || (s && humans.find(p => p.id === s.server)) || humans[0];
      // The meeting ring closes on the ball as it arrives: swing when it lands on the ball.
      if (s && s.phase === 'play' && s.rallyPhase === 'rally' && s.meet && !s.meet.missed) {
        const meeting = players.find(p => p.id === s.meet.playerId);
        if (meeting && !meeting.bot && meeting.team === view.team) {
          const left = s.meet.at - s.time;
          if (left < .8 && left > -.25) {
            project(view.camera, view, s.meet.x, s.meet.y, s.meet.z, spot);
            if (spot.visible) {
              const radius = 16 + clamp(left, 0, .8) * 110, inside = left <= .25;
              ctx.lineWidth = inside ? 5 : 3; ctx.strokeStyle = inside ? LIME : 'rgba(255,253,243,.85)';
              ctx.beginPath(); ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2); ctx.stroke();
            }
          }
        }
      }
      // Contact: a flash and one word at the racket.
      const shot = s?.lastShot, age = shot ? s.time - shot.at : Infinity;
      if (shot && age >= 0 && age < .7 && shot.type !== 'serve') {
        const hitter = players.find(p => p.id === shot.playerId);
        project(view.camera, view, shot.x, shot.y, shot.z, spot);
        if (spot.visible && age < .18 && !reducedMotion) {
          ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 4; ctx.beginPath(); ctx.arc(spot.x, spot.y, 12 + age * 160, 0, Math.PI * 2); ctx.stroke();
        }
        const word = shot.fireball ? 'Fireball!' : shot.type === 'smash' ? 'Smash!' : shot.type === 'lob' ? 'Lob' : shot.quality;
        if (spot.visible && word && hitter && !hitter.bot && (!split || hitter.team === view.team)) {
          ctx.globalAlpha = clamp((.7 - age) / .2, 0, 1);
          // Beside the contact, clear of the player's head.
          const side = (hitter.team === view.team ? 1 : -1) * (spot.x < (split ? (view.index ? 960 : 320) : 640) ? -1 : 1);
          pill(ctx, word, clamp(spot.x + side * 120, view.index && split ? 700 : 80, split && !view.index ? 580 : 1200), clamp(spot.y - 40 - Math.min(age, .3) * 40, 120, 600), 22, word === 'Fireball!' ? '#ff9a3c' : word === 'Perfect' || word === 'Smash!' ? LIME : PAPER, INK);
          ctx.globalAlpha = 1;
        }
      }
      // A star: a gold burst where the ball landed in the ring.
      for (const e of s?.phase === 'end' ? [] : s?.effects || []) {
        if (e.type !== 'star' || s.time - e.at > 1.3 || s.time < e.at) continue;
        const age = s.time - e.at, scorer = players.find(p => p.id === e.playerId);
        if (split && scorer?.team !== view.team) continue;
        project(view.camera, view, e.x, .1, e.z, spot);
        if (!spot.visible) continue;
        ctx.globalAlpha = clamp((1.3 - age) / .3, 0, 1);
        if (!reducedMotion) {ctx.strokeStyle = '#ffc93a'; ctx.lineWidth = 5; ctx.beginPath(); ctx.ellipse(spot.x, spot.y, 20 + age * 140, (20 + age * 140) * .4, 0, 0, Math.PI * 2); ctx.stroke();}
        pill(ctx, scorer?.bot ? `★ ${scorer.name}` : '★ Star! Fireball next', spot.x, clamp(spot.y - 46 - age * 30, 100, 600), 22, '#ffc93a', INK);
        ctx.globalAlpha = 1;
      }
      // Names over people (not bots) when there is more than one person on the court.
      if (s && players.filter(p => !p.bot).length > 1) {
        for (const p of players) {
          if (p.bot) continue;
          const st = states.get(p.id); if (!st?.top) continue;
          project(view.camera, view, st.top.x, st.top.y + .35, st.top.z, spot);
          if (!spot.visible || spot.y < 90) continue;
          ctx.globalAlpha = .92; pill(ctx, fit(ctx, p.name, 140, 15, 700), spot.x, spot.y, 15, p.color || PALETTE[0], INK, 12); ctx.globalAlpha = 1;
        }
      }
      // One short line for this side's player.
      const prompt = human?.waiting ? 'Join with your phone to play' : human ? promptFor(s, {...human, motionStatus: human.motionStatus || (human.motionOn ? 'on' : 'off')}, {mode: controllerOf(human)}).tv : '';
      if (prompt && !(s && s.phase === 'end')) {
        ctx.font = `700 24px ${FONT}`;
        const textWidth = Math.min(ctx.measureText(prompt).width, width - 60);
        round(ctx, cx - textWidth / 2 - 26, 650, textWidth + 52, 46, 23, GLASS);
        text(ctx, fit(ctx, prompt, width - 60, 24, 700), cx, 673, 24, 700, PAPER, 'center');
      }
      // A point, a game, the deciding point, or the countdown.
      if (s?.phase === 'countdown') {
        const n = Math.ceil(s.countdown);
        ctx.globalAlpha = .95; round(ctx, cx - 70, 250, 140, 140, 70, GLASS); text(ctx, n, cx, 322, 84, 800, LIME, 'center'); ctx.globalAlpha = 1;
      } else if (s?.rallyPhase === 'point' && s.point && s.phase !== 'end') {
        const winner = s.teamNames[s.point.team], reason = {winner: 'Winner', out: 'Out', wide: 'Wide', long: 'Long', net: 'Net'}[s.point.reason] || '';
        const title = s.point.game ? `Game · ${winner}` : `Point · ${winner}`;
        ctx.font = `800 28px ${FONT}`;
        const bw = Math.min(split ? 560 : 520, Math.max(ctx.measureText(title).width + 60, 250)), bx = split ? cx : 640;
        round(ctx, bx - bw / 2, split ? 140 : 22, bw, s.point.deciding ? 98 : 78, 20, GLASS);
        const top = split ? 140 : 22;
        text(ctx, fit(ctx, title, bw - 40, 28, 800), bx, top + 30, 28, 800, s.point.team === view.team ? LIME : PAPER, 'center');
        text(ctx, reason + (s.point.rally > 2 ? ` · ${s.point.rally} shots` : ''), bx, top + 60, 18, 600, SOFT, 'center');
        if (s.point.deciding) text(ctx, 'Deciding point next', bx, top + 84, 16, 700, LIME, 'center');
      } else if (s?.rallyPhase === 'rally' && s.rally >= 4 && !split) {
        pill(ctx, `${s.rally} shots`, 640, 42, 19, 'rgba(255,253,243,.92)', INK, 18);
      }
    }
    // The score: compact, top left (centred in a split screen).
    if (s) {
      const labels = scoreLabels(s), x = views.length === 2 ? 640 - 200 : 24, y = 22, stars = s.stars || [0, 0];
      round(ctx, x, y, 400, 104, 16, GLASS);
      text(ctx, 'GAMES', x + 244, y + 18, 12, 700, SOFT, 'center'); text(ctx, 'POINTS', x + 302, y + 18, 12, 700, SOFT, 'center'); text(ctx, 'STARS', x + 360, y + 18, 12, 700, '#ffc93a', 'center');
      for (let team = 0; team < 2; team++) {
        const row = y + 46 + team * 36, members = players.filter(p => p.team === team);
        round(ctx, x + 16, row - 12, 6, 24, 3, members[0]?.color || PALETTE[team]);
        text(ctx, fit(ctx, s.teamNames[team], 170, 21, 700), x + 32, row, 21, 700, PAPER);
        if (members.some(p => p.id === s.server)) {ctx.fillStyle = LIME; ctx.beginPath(); ctx.arc(x + 214, row, 5, 0, Math.PI * 2); ctx.fill();}
        text(ctx, s.games[team], x + 244, row, 26, 800, PAPER, 'center'); text(ctx, labels[team], x + 302, row, 26, 800, LIME, 'center');
        text(ctx, `★${stars[team]}`, x + 360, row, 22, 800, stars[team] ? '#ffc93a' : SOFT, 'center');
      }
      if (decidingPoint(s) && s.rallyPhase !== 'point') pill(ctx, 'Deciding point', x + 200, y + 128, 15, LIME, INK, 14);
    } else {
      round(ctx, 24, 22, 300, 84, 16, GLASS);
      text(ctx, 'Rally Court', 46, 52, 32, 800, PAPER); text(ctx, 'Your phone is the racket', 46, 86, 18, 600, SOFT);
      const people = players.filter(p => !p.bot && !p.waiting);
      people.forEach((p, i) => pill(ctx, `${fit(ctx, p.name || 'Player', 120, 16, 700)} · ${p.motionOn ? 'motion on' : controllerOf(p) === 'remote' ? 'motion off' : controllerOf(p)}`, 640 + (i - (people.length - 1) / 2) * 240, 612, 16, p.motionOn ? LIME : PAPER, INK, 14));
    }
    if (s?.phase === 'end') {
      const winners = s.teamNames[s.result.team];
      round(ctx, 420, 200, 440, 290, 26, GLASS);
      text(ctx, 'MATCH', 640, 238, 16, 800, LIME, 'center');
      text(ctx, fit(ctx, winners, 380, 36, 800), 640, 286, 36, 800, PAPER, 'center');
      text(ctx, 'wins', 640, 324, 20, 600, SOFT, 'center');
      text(ctx, `${s.games[0]} – ${s.games[1]}`, 640, 386, 58, 800, PAPER, 'center');
      text(ctx, `Best rally: ${s.bestRally} shots`, 640, 440, 19, 600, SOFT, 'center');
      const stars = s.result?.stars || s.stars || [0, 0];
      text(ctx, `Stars ★ ${s.teamNames[0]} ${stars[0]} · ${s.teamNames[1]} ${stars[1]}`, 640, 468, 17, 700, '#ffc93a', 'center');
      const human = players.find(p => !p.bot);
      if (human) {
        const again = promptFor(s, human, {mode: controllerOf(human)}).tv;
        ctx.font = `700 24px ${FONT}`; const tw = ctx.measureText(again).width;
        round(ctx, 640 - tw / 2 - 26, 650, tw + 52, 46, 23, GLASS); text(ctx, again, 640, 673, 24, 700, PAPER, 'center');
      }
    }
    // Help: a small key in the corner; the guide opens only when asked for.
    round(ctx, helpBounds.x, helpBounds.y, helpBounds.w, helpBounds.h, 20, GLASS);
    text(ctx, helpOpen ? 'Close' : '? Help', helpBounds.x + helpBounds.w / 2, helpBounds.y + 21, 17, 700, PAPER, 'center');
    if (helpOpen) {
      const human = (s?.players || players).find(p => !p.bot), mode = controllerOf(human);
      round(ctx, 290, 150, 700, 400, 24, 'rgba(10,30,36,.94)');
      text(ctx, 'How to play', 326, 192, 30, 800, PAPER);
      const lines = mode === 'keyboard' ? ['Space serves. Your player runs to the ball for you.', 'Press Space as the ball comes. Shift lobs.', 'The arrows (or A and D) aim left and right.', 'Enter plays again after the match.']
        : mode === 'gamepad' ? ['A serves. Your player runs to the ball for you.', 'Press A as the ball comes. B lobs.', 'The left stick or the D-pad aims left and right.', 'A or START plays again after the match.']
        : ['Tap MOTION on your phone and allow access.', 'Hold the phone like a racket handle: top up, screen to you.', 'Turn it to aim. Swing it as the ball reaches you.', 'Tip it back to lob. CENTER sets straight ahead.'];
      lines.forEach((line, i) => text(ctx, line, 326, 252 + i * 46, 22, 600, PAPER));
      text(ctx, 'First to 3 games. At 40–40 the next point wins the game.', 326, 450, 20, 700, LIME);
      text(ctx, mode === 'remote' ? 'Motion off? Drag the glass to aim and tap Swing.' : 'Your player runs for you; you time the hit.', 326, 494, 19, 600, SOFT);
    }
  }

  return {
    draw,
    pointer,
    key: helpKey,
    stats() {
      if (statsCache) return statsCache;
      const view = views[0], camera = view?.camera || cameras[0];
      const at = (x, y, z) => {const o = {x: 0, y: 0, visible: false}; project(camera, view || {x0: 0, w: viewport.width}, x, y, z, o); return {x: o.x, y: o.y, visible: o.visible};};
      statsCache = {
        drawCalls: renderer.info.render.calls, triangles: renderer.info.render.triangles, webgl: renderer.capabilities.isWebGL2, buffer: `${surface.width}x${surface.height}`,
        reducedMotion, views: views.map(v => v.team), camera: {position: camera.position.toArray(), side: view?.team === 1 ? 'far' : 'near'},
        framing: drawnPlayers.map(p => {
          const st = states.get(p.id);
          const foot = at(p.x, 0, p.z), top = at(p.x, st?.top?.y ?? 2, p.z);
          return {id: p.id, team: p.team, foot, top, height: Math.round((foot.y - top.y) * viewport.scale), racket: st?.racketHead?.toArray() || null, hand: st?.grip?.toArray() || null, aim: p.aim || null};
        }),
        ball: frameBall ? frameBall.toArray() : null, trail: trail.count, rings: rings.count, crowd: crowdBody.count,
        // How far the hitter's drawn racket head is from where the game struck the ball, just after a hit.
        contact: (() => {
          const shot = lastState?.lastShot, st = shot && states.get(shot.playerId);
          if (!shot || !st?.racketHead || lastState.time - shot.at > .05 || shot.type === 'serve') return null;
          return {age: lastState.time - shot.at, distance: Math.hypot(st.racketHead.x - shot.x, st.racketHead.y - shot.y, st.racketHead.z - shot.z)};
        })(),
        motion: drawnPlayers.filter(p => !p.bot).map(p => ({playerId: p.id, live: !!p.racket || !!p.motionOn})),
      };
      return statsCache;
    },
    dispose() {
      inputCanvas?.removeEventListener('pointerup', toggleHelp); inputCanvas?.removeEventListener('keydown', helpKey);
      for (const g of owned.geometries) g.dispose(); for (const m of owned.materials) m.dispose(); for (const t of owned.textures) t.dispose();
      for (const mesh of [crowdBody, crowdHead, strings, trail, rings, ...Object.values(kinds).map(k => k.mesh)]) mesh.dispose();
      renderer.dispose(); renderer.forceContextLoss();
    },
  };
}
