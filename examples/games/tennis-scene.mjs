// Rally Court's shared screen: a red-clay club court at the end of a summer afternoon, drawn as a
// printed poster. Flat toon light in three tones, ink outlines on the players and the ball, cream
// chalk lines on brushed clay, bottle-green windscreens, cypresses and a striped clubhouse awning.
// The HUD is the club's painted scoreboard: green boards, cream cards, serif numbers.
// Local geometry, shaders and canvas text only; no network assets or fonts.
//
// Cost: the whole static club is one merged mesh plus one shadow-casting fence, every player part is
// an instanced primitive shared by all players (and one outline pass per part), only moving things
// and the fences cast shadows into one 1024 map that covers the court, and nothing is allocated per
// frame in the update loop. Players on both teams get a split screen, each from behind their own side.
import * as T from '../../vendor/three/three.module.min.js';
import {COURT, STAR, scoreLabels, promptFor, decidingPoint} from './tennis.mjs';

const FONT = 'Futura, "Avenir Next", "Trebuchet MS", "Segoe UI", sans-serif';
const SERIF = 'Rockwell, "Roboto Slab", Georgia, "Times New Roman", serif';
// The poster's inks. Clay, chalk, bottle green, cream paper, mustard and one optic ball.
const CLAY = '#c4623b', CLAY_DEEP = '#a94f2c', CHALK = '#f3e8cf', BOTTLE = '#1f4636', BOTTLE_DEEP = '#15342a';
const CREAM = '#f6ecd3', INK = '#231f1b', MUSTARD = '#e9a72f', BALL = '#e4f04a', SOFT = '#cfc4a6';
const BOARD = 'rgba(24,58,45,.94)';
const PALETTE = ['#2d5b8c', '#b73a2b', '#d9952a', '#3d7a58'];
const SKINS = ['#e3ad85', '#9a6648', '#f1c9a3', '#73503a'];
const HAIR = ['#2b2522', '#6d452a', '#d3ae6f', '#1d2933'];
/** People keep the colour their phone shows; the club's bots wear the poster's own inks. */
const colorOf = (p, index) => p.bot ? PALETTE[index % 4] : p.color || PALETTE[index % 4];
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const smooth = x => x * x * (3 - 2 * x);
const signFor = team => team === 0 ? 1 : -1;
const RACKET_HEAD = .56, RACKET_SCALE = 1.25; // grip to the middle of the strings, in racket units

// The standard binding records each seat's controller mode; older hosts may attach mode or a source.
const controllerOf = p => {
  const mode = p?.controllerMode || p?.mode;
  return mode === 'keyboard' || p?.source === 'keyboard' ? 'keyboard' : mode === 'gamepad' || p?.source === 'gamepad' ? 'gamepad' : 'remote';
};

/** Static geometry merged by vertex colour into one buffer: one draw for a whole club. */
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
/** A seeded random stream, so the brushed clay and the trees are the same on every screen. */
function seeded(seed) {return () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);}

export function createRenderer({sound, maxPixels = 1920 * 1080} = {}) {
  const surface = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas: surface, antialias: true, alpha: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1);
  renderer.outputColorSpace = T.SRGBColorSpace;
  // No filmic curve: poster inks stay the colours they were mixed as.
  renderer.toneMapping = T.NoToneMapping;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFShadowMap; renderer.shadowMap.autoUpdate = false;
  renderer.setScissorTest(true);
  const world = new T.Scene();
  world.fog = new T.Fog('#efd9b0', 60, 170);
  const owned = {geometries: new Set(), materials: new Set(), textures: new Set()};
  const geo = g => {owned.geometries.add(g); return g;};
  const mat = m => {owned.materials.add(m); return m;};
  const tex = t => {owned.textures.add(t); return t;};
  const motionPreference = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)');

  // Three flat tones of light, like a screen print: shadow, mid and sunlit.
  const tones = tex(new T.DataTexture(new Uint8Array([120, 120, 120, 255, 196, 196, 196, 255, 255, 255, 255, 255]), 3, 1));
  tones.minFilter = tones.magFilter = T.NearestFilter; tones.generateMipmaps = false; tones.colorSpace = T.NoColorSpace; tones.needsUpdate = true;
  const toon = options => mat(new T.MeshToonMaterial({gradientMap: tones, ...options}));

  // Light: a low, warm sun from the left of the near baseline; a cool sky fills the shadows.
  world.add(new T.HemisphereLight('#bcd6d6', '#8a5a3c', 1.05));
  const sun = new T.DirectionalLight('#ffe2b0', 2.35);
  sun.position.set(-24, 15, 9); sun.target.position.set(0, 0, 0); world.add(sun, sun.target);
  sun.castShadow = true; sun.shadow.mapSize.set(1024, 1024);
  Object.assign(sun.shadow.camera, {left: -22, right: 22, top: 22, bottom: -22, near: 4, far: 70});
  sun.shadow.bias = -.0008; sun.shadow.normalBias = .03;

  // Sky: late-afternoon cream at the horizon into dusty blue, the sun low on the left.
  const skyMaterial = mat(new T.ShaderMaterial({side: T.BackSide, depthWrite: false, fog: false, toneMapped: false,
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 v;void main(){vec3 d=normalize(v);float h=max(d.y,0.);
      vec3 c=mix(vec3(.96,.86,.68),vec3(.52,.70,.74),smoothstep(0.,.5,h));
      float s=max(dot(d,normalize(vec3(-.85,.18,.3))),0.);c=mix(c,vec3(1.,.93,.74),smoothstep(.985,.995,s));c+=vec3(.25,.12,.02)*pow(s,12.);
      gl_FragColor=vec4(c,1.);}`}));
  world.add(new T.Mesh(geo(new T.SphereGeometry(300, 24, 12)), skyMaterial));

  // ---- The court: brushed red clay with drag-mat sweeps, worn pale behind the baselines. ----
  // One texture covers the whole fenced clay (22 x 41 m); the chalk lines are crisp geometry on top.
  const CLAY_W = 22, CLAY_D = 41;
  const clayTexture = tex(canvasTexture(1024, 1904, (c, w, h) => {
    const random = seeded(17), px = w / CLAY_W;
    c.fillStyle = CLAY; c.fillRect(0, 0, w, h);
    // Drag-mat sweeps: long, faint arcs across the court.
    for (let i = 0; i < 70; i++) {
      const y = random() * h, bend = (random() - .5) * 160;
      c.strokeStyle = random() < .5 ? 'rgba(232,140,96,.10)' : 'rgba(140,58,30,.10)'; c.lineWidth = 6 + random() * 18;
      c.beginPath(); c.moveTo(-20, y); c.quadraticCurveTo(w / 2, y + bend, w + 20, y + bend * .3); c.stroke();
    }
    // Grain: clay is never one colour.
    for (let i = 0; i < 26000; i++) {
      const tone = random();
      c.fillStyle = tone < .5 ? 'rgba(122,48,22,.16)' : 'rgba(240,168,120,.14)';
      c.fillRect(random() * w, random() * h, 1 + random() * 3, 1 + random() * 2);
    }
    // Where players stand and slide: lighter, scuffed patches behind both baselines.
    for (const z of [-COURT.baseline - .8, COURT.baseline + .8]) {
      const y = (z + CLAY_D / 2) * px, g = c.createRadialGradient(w / 2, y, 10, w / 2, y, 5.5 * px);
      g.addColorStop(0, 'rgba(236,170,124,.55)'); g.addColorStop(1, 'rgba(236,170,124,0)');
      c.save(); c.translate(w / 2, y); c.scale(1.5, .55); c.translate(-w / 2, -y); c.fillStyle = g; c.fillRect(0, y - 6 * px, w, 12 * px); c.restore();
      for (let i = 0; i < 18; i++) {
        const sx = w / 2 + (random() - .5) * 9 * px, sy = y + (random() - .5) * 2.2 * px, len = (.6 + random()) * px;
        c.strokeStyle = 'rgba(150,64,34,.28)'; c.lineWidth = 2 + random() * 3; c.beginPath(); c.moveTo(sx, sy); c.lineTo(sx + len, sy + (random() - .5) * 8); c.stroke();
      }
    }
  }));
  const floor = new Batch(), flat = geo(new T.PlaneGeometry(1, 1));
  floor.add(flat, place(0, 0, 0, CLAY_W, CLAY_D, 1, -Math.PI / 2), '#ffffff');
  const court = new T.Mesh(geo(floor.build()), toon({vertexColors: true, map: clayTexture}));
  court.receiveShadow = true; world.add(court);
  // Chalk: slightly dusty cream tape, a touch wider than real lines so they read from the stands.
  const lines = new Batch();
  const line = (x, z, w, d) => lines.add(flat, place(x, .006, z, w, d, 1, -Math.PI / 2), CHALK);
  for (const x of [-COURT.doubles, -COURT.singles, COURT.singles, COURT.doubles]) line(x, 0, .07, 23.84);
  for (const z of [-COURT.baseline, COURT.baseline]) {line(0, z, 11.04, .08); line(0, z - Math.sign(z) * .08, .06, .16);}
  for (const z of [-COURT.service, COURT.service]) line(0, z, 8.3, .07);
  line(0, 0, .07, 12.8);
  const chalk = new T.Mesh(geo(lines.build()), toon({vertexColors: true}));
  chalk.receiveShadow = true; world.add(chalk);

  // ---- The club: one merged, vertex-coloured mesh. ----
  const club = new Batch(), box = geo(new T.BoxGeometry(1, 1, 1)), cylinder = geo(new T.CylinderGeometry(1, 1, 1, 10));
  const cube = (color, x, y, z, w, h, d, ry = 0) => club.add(box, place(x, y, z, w, h, d, 0, ry), color);
  // Net posts, the cream tape and centre strap. The net cloth is a separate woven strip.
  for (const x of [-6.4, 6.4]) {club.add(cylinder, place(x, .54, 0, .06, 1.08, .06), BOTTLE_DEEP); club.add(cylinder, place(x, 1.09, 0, .075, .05, .075), CREAM);}
  const netTop = x => .914 + .156 * (x / 6.4) ** 2;
  for (let i = 0; i < 32; i++) {
    const a = -6.4 + i * 12.8 / 32, b = a + 12.8 / 32, y0 = netTop(a), y1 = netTop(b);
    club.add(box, place((a + b) / 2, (y0 + y1) / 2 - .03, 0, b - a + .01, .065, .035, 0, 0, Math.atan2(y1 - y0, b - a)), CREAM);
  }
  cube(CREAM, 0, .45, 0, .06, .9, .04);
  // The umpire's tall wooden chair and two green benches, each under a striped parasol.
  const wood = '#7a4e30';
  for (const [dx, dz] of [[-.3, -.3], [.3, -.3], [-.3, .3], [.3, .3]]) club.add(cylinder, place(-7.6 + dx, 1.05, dz, .04, 2.1, .04), wood);
  cube(wood, -7.6, 2.1, 0, .8, .08, .8); cube(wood, -7.95, 2.5, 0, .08, .8, .8); cube(wood, -7.6, 1.1, 0, .7, .05, .7);
  const parasol = geo(new T.ConeGeometry(1, .5, 2, 1, true, 0, Math.PI / 6)); // one of twelve panels
  for (const z of [-3, 3]) {
    cube(BOTTLE, 8.1, .45, z, .6, .08, 2.4); cube(BOTTLE, 8.38, .75, z, .08, .55, 2.4);
    for (const dz of [-1, 1]) cube(BOTTLE_DEEP, 8.1, .22, z + dz * 1.05, .5, .44, .08);
    club.add(cylinder, place(8.1, 1.25, z, .035, 2.5, .035), CREAM);
    for (let k = 0; k < 12; k++) club.add(parasol, place(8.1, 2.55, z, 1.5, 1, 1.5, 0, k * Math.PI / 6), k % 2 ? CREAM : CLAY_DEEP);
  }
  // The clubhouse behind the far baseline: stucco, a tiled roof and a striped awning over a terrace.
  cube('#efe0bf', 0, 2.2, -30.5, 26, 4.4, 5);
  const roof = geo(new T.CylinderGeometry(1, 1, 1, 3));
  club.add(roof, place(0, 5.05, -30.5, 3.2, 27, 1.6, 0, 0, Math.PI / 2), '#a6472b');
  for (let i = 0; i < 9; i++) cube(i % 2 ? '#3a3027' : '#c9b48c', -10 + i * 2.5, 1.6, -27.99, 1.1, 2.2, .05);
  for (let i = 0; i < 26; i++) club.add(box, place(-12.5 + i + .5, 3.35, -27.2, 1, .06, 1.9, -.32), i % 2 ? CREAM : CLAY);
  // Cypresses and umbrella pines in rows behind the fences; low blue hills far away.
  const random = seeded(29), cone = geo(new T.SphereGeometry(1, 10, 8));
  const tree = (x, z, kind) => {
    if (kind) {
      const h = 7 + random() * 3;
      club.add(cone, place(x, h / 2 + .4, z, .9 + random() * .3, h / 2, .9 + random() * .3), random() < .5 ? '#29452f' : '#2f4e33');
    } else {
      club.add(cylinder, place(x, 2.2, z, .18, 4.4, .18), '#5b4230');
      club.add(cone, place(x, 4.9, z, 2.8 + random(), .9, 2.8 + random()), random() < .5 ? '#3d5a36' : '#46643b');
    }
  };
  // None near the cameras: the near baseline's view stays open.
  for (let z = -24; z <= 12; z += 2.6) for (const side of [-1, 1]) tree(side * (14 + random() * 2.5), z + random(), Math.abs(z) % 3 < 2 ? 1 : 0);
  for (let x = -26; x <= 26; x += 3.3) {if (Math.abs(x) > 13.5) tree(x, -30 + random() * 2, 1); if (Math.abs(x) > 15) tree(x + 1.2, 25 + random() * 3, random() < .6 ? 1 : 0);}
  const hill = geo(new T.SphereGeometry(1, 16, 8, 0, Math.PI * 2, 0, Math.PI / 2));
  for (let i = 0; i < 12; i++) {
    const a = i / 12 * Math.PI * 2, r = 110 + (i % 3) * 12;
    club.add(hill, place(Math.cos(a) * r, -1, Math.sin(a) * r, 34 + (i % 4) * 8, 13 + (i % 5) * 4, 26), i % 2 ? '#8fa7a4' : '#9db3ad');
  }
  // Dry summer grass outside the fences and a gravel path.
  club.add(flat, place(0, -.03, 0, 400, 400, 1, -Math.PI / 2), '#a7a466');
  club.add(flat, place(0, -.015, 0, 30, 52, 1, -Math.PI / 2), '#d9c49a');
  const clubMesh = new T.Mesh(geo(club.build()), toon({vertexColors: true}));
  clubMesh.receiveShadow = true; world.add(clubMesh);

  // Windscreens: bottle-green canvas on the fences, with a cream band and the club's name painted on
  // the two ends. They cast the long late-afternoon shadow across the left of the court.
  const screenText = tex(canvasTexture(1024, 128, (c, w, h) => {
    c.fillStyle = BOTTLE; c.fillRect(0, 0, w, h);
    c.fillStyle = CREAM; c.fillRect(0, 10, w, 6); c.fillRect(0, h - 16, w, 6);
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = `700 36px ${SERIF}`;
    if ('letterSpacing' in c) c.letterSpacing = '10px';
    c.fillText('RALLY COURT', w / 4, h / 2 + 2); c.fillText('RALLY COURT', w * 3 / 4, h / 2 + 2);
    // Between the names, the club's mark: two crossed rackets.
    c.strokeStyle = CREAM; c.lineWidth = 5;
    for (const a of [-.6, .6]) {c.save(); c.translate(w / 2, h / 2 + 2); c.rotate(a); c.beginPath(); c.ellipse(0, -16, 13, 17, 0, 0, Math.PI * 2); c.moveTo(0, 1); c.lineTo(0, 34); c.stroke(); c.restore();}
  }, true));
  const plain = tex(canvasTexture(64, 128, (c, w, h) => {c.fillStyle = BOTTLE; c.fillRect(0, 0, w, h); c.fillStyle = CREAM; c.fillRect(0, 10, w, 6); c.fillRect(0, h - 16, w, 6);}, true));
  const screens = new Batch(), named = new Batch();
  for (const side of [-1, 1]) {
    screens.add(flat, place(side * CLAY_W / 2, 1.1, 0, CLAY_D, 2.2, 1, 0, -side * Math.PI / 2), '#ffffff', [20, 1]);
    named.add(flat, place(0, 1.1, side * CLAY_D / 2, CLAY_W, 2.2, 1, 0, side > 0 ? Math.PI : 0), '#ffffff');
  }
  const posts = new Batch();
  for (const side of [-1, 1]) {
    for (let z = -CLAY_D / 2; z <= CLAY_D / 2 + .01; z += 4.1) posts.add(cylinder, place(side * (CLAY_W / 2 + .04), 1.5, z, .05, 3, .05), BOTTLE_DEEP);
    for (let x = -CLAY_W / 2; x <= CLAY_W / 2 + .01; x += 3.67) posts.add(cylinder, place(x, 1.5, side * (CLAY_D / 2 + .04), .05, 3, .05), BOTTLE_DEEP);
  }
  const fenceSide = new T.Mesh(geo(screens.build()), toon({map: plain, side: T.DoubleSide}));
  const fenceEnd = new T.Mesh(geo(named.build()), toon({map: screenText, side: T.DoubleSide}));
  const fencePosts = new T.Mesh(geo(posts.build()), toon({vertexColors: true}));
  for (const mesh of [fenceSide, fenceEnd, fencePosts]) {mesh.castShadow = true; world.add(mesh);}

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
  world.add(new T.Mesh(geo(netShape), mat(new T.MeshBasicMaterial({color: INK, map: netCloth, alphaTest: .5, side: T.DoubleSide, transparent: false}))));

  // Ink outlines: the back faces of a part, pushed out a fixed number of pixels in screen space.
  const outlineUniforms = {uWidth: {value: 1.6}, uRes: {value: new T.Vector2(1280, 720)}};
  const outlineMaterial = mat(new T.ShaderMaterial({side: T.BackSide, uniforms: outlineUniforms, fog: false,
    vertexShader: `uniform float uWidth;uniform vec2 uRes;void main(){vec4 p=vec4(position,1.);vec3 n=normal;
      #ifdef USE_INSTANCING
      p=instanceMatrix*p;n=mat3(instanceMatrix)*n;
      #endif
      vec4 clip=projectionMatrix*modelViewMatrix*p;vec3 vn=mat3(modelViewMatrix)*n;vec2 d=vn.xy;float l=length(d);d=l>1e-4?d/l:vec2(0.);
      clip.xy+=d*uWidth*2.*clip.w/uRes;gl_Position=clip;}`,
    fragmentShader: 'void main(){gl_FragColor=vec4(.137,.122,.106,1.);}'}));
  const color = new T.Color();

  // ---- Players: every part of every player is an instance of one of five meshes, each inked. ----
  const PARTS = 8; // players drawn at most (four seats, plus a preview)
  const partMaterial = toon({color: '#ffffff'});
  const lathe = points => geo(new T.LatheGeometry(points.map(([r, y]) => new T.Vector2(r, y)), 14));
  const kinds = {
    limb: {geometry: geo(new T.CapsuleGeometry(.5, 1, 3, 8)), per: 16},
    ball: {geometry: geo(new T.SphereGeometry(1, 14, 10)), per: 10},
    shirt: {geometry: lathe([[.0, -.30], [.17, -.29], [.19, -.1], [.235, .12], [.23, .2], [.19, .26], [.09, .3], [0, .3]]), per: 1},
    shorts: {geometry: lathe([[0, -.2], [.21, -.2], [.2, -.06], [.175, .08], [0, .08]]), per: 1}, // bottom to top: normals face out
    frame: {geometry: geo(new T.TorusGeometry(.5, .045, 6, 28)), per: 1},
  };
  for (const [name, kind] of Object.entries(kinds)) {
    kind.mesh = new T.InstancedMesh(kind.geometry, partMaterial, PARTS * kind.per);
    kind.mesh.castShadow = true; kind.mesh.receiveShadow = name !== 'frame'; kind.mesh.frustumCulled = false; kind.mesh.count = 0;
    kind.mesh.setColorAt(0, color.set('#ffffff'));
    world.add(kind.mesh);
    // The outline shares the part's instance matrices: no second upload.
    kind.ink = new T.InstancedMesh(kind.geometry, outlineMaterial, PARTS * kind.per);
    kind.ink.instanceMatrix = kind.mesh.instanceMatrix; kind.ink.frustumCulled = false; kind.ink.count = 0;
    world.add(kind.ink);
  }
  const stringsTexture = tex(canvasTexture(128, 128, c => {
    c.clearRect(0, 0, 128, 128); c.strokeStyle = 'rgba(246,236,211,.95)'; c.lineWidth = 3;
    for (let i = 8; i < 128; i += 13) {c.beginPath(); c.moveTo(i, 0); c.lineTo(i, 128); c.moveTo(0, i); c.lineTo(128, i); c.stroke();}
  }));
  const strings = new T.InstancedMesh(geo(new T.CircleGeometry(.5, 24)), mat(new T.MeshBasicMaterial({map: stringsTexture, transparent: true, depthWrite: false, side: T.DoubleSide})), PARTS);
  strings.frustumCulled = false; strings.count = 0; world.add(strings);

  // The ball: optic yellow with an ink rim, always readable on the clay.
  const ballMaterial = mat(new T.MeshBasicMaterial({color: BALL, toneMapped: false}));
  const ballMesh = new T.Mesh(geo(new T.SphereGeometry(.12, 18, 12)), ballMaterial); ballMesh.castShadow = true;
  const outline = new T.Mesh(ballMesh.geometry, mat(new T.MeshBasicMaterial({color: INK, side: T.BackSide})));
  outline.scale.setScalar(1.3); ballMesh.add(outline); world.add(ballMesh);
  // The trail: a tapering ribbon of chalk, turned to the camera, mustard after a hard shot.
  const TRAIL = 14, trailPositions = new Float32Array(TRAIL * 2 * 3), trailColors = new Float32Array(TRAIL * 2 * 4);
  const trailGeometry = geo(new T.BufferGeometry()), trailIndex = [];
  for (let i = 0; i < TRAIL - 1; i++) {const k = i * 2; trailIndex.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);}
  trailGeometry.setAttribute('position', new T.BufferAttribute(trailPositions, 3).setUsage(T.DynamicDrawUsage));
  trailGeometry.setAttribute('color', new T.BufferAttribute(trailColors, 4).setUsage(T.DynamicDrawUsage));
  trailGeometry.setIndex(trailIndex);
  const trail = new T.Mesh(trailGeometry, mat(new T.MeshBasicMaterial({vertexColors: true, transparent: true, depthWrite: false, side: T.DoubleSide, toneMapped: false, fog: false})));
  trail.frustumCulled = false; trail.count = 0; world.add(trail);
  // Chalk rings on the clay: each player's aim and where the incoming ball will land.
  const ringMaterial = mat(new T.MeshBasicMaterial({color: '#ffffff', transparent: true, opacity: .92, depthWrite: false, toneMapped: false}));
  const rings = new T.InstancedMesh(geo(new T.RingGeometry(.78, 1, 40).rotateX(-Math.PI / 2)), ringMaterial, 16);
  rings.frustumCulled = false; rings.count = 0; rings.setColorAt(0, color.set('#ffffff')); world.add(rings);
  // Ball marks: clay keeps every bounce of the point as a dark oval.
  const marks = new T.InstancedMesh(geo(new T.CircleGeometry(1, 18).rotateX(-Math.PI / 2)), mat(new T.MeshBasicMaterial({color: '#8e3f22', transparent: true, opacity: .6, depthWrite: false, toneMapped: false})), 12);
  marks.frustumCulled = false; marks.count = 0; world.add(marks);
  const blobMaterial = mat(new T.MeshBasicMaterial({color: '#5d2a16', transparent: true, opacity: .3, depthWrite: false}));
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
    const colorValue = colorOf(p, index), skin = SKINS[(index * 3 + 1) % 4], hair = HAIR[(index * 2 + 1) % 4], dark = '#efe3c6'; // club whites: cream shorts and shoes, the shirt in the player's colour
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
      orb(v1, .065 * scale, .055 * scale, .13 * scale, CREAM, q2);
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
    // A headband in the player's colour: the one mark that reads at the far baseline.
    local(v1, 0, hipY + .885, 0); orb(v1, .147 * scale, .03 * scale, .15 * scale, colorValue);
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

  // ---- HUD helpers: the club's painted boards, cream cards and paper tags ----
  function round(ctx, x, y, w, h, r, fill) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();}
  function text(ctx, value, x, y, size, weight, fill, align = 'left', font = FONT, spacing = 0) {
    ctx.fillStyle = fill; ctx.font = `${weight} ${size}px ${font}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
    if (spacing) ctx.letterSpacing = `${spacing}px`;
    ctx.fillText(String(value), x, y);
    if (spacing) ctx.letterSpacing = '0px';
  }
  function fit(ctx, value, max, size, weight, font = FONT) {
    ctx.font = `${weight} ${size}px ${font}`;
    let v = String(value);
    while (v.length > 3 && ctx.measureText(v).width > max) v = v.slice(0, -2) + '…';
    return v;
  }
  /** A painted green board: a soft ink drop, the board, and a cream hairline set in from its edge. */
  function board(ctx, x, y, w, h, notch = 0) {
    const shape = (dx, dy) => {
      ctx.beginPath();
      if (notch) {
        ctx.moveTo(x + dx, y + dy); ctx.lineTo(x + w + dx, y + dy); ctx.lineTo(x + w - notch + dx, y + h / 2 + dy); ctx.lineTo(x + w + dx, y + h + dy);
        ctx.lineTo(x + dx, y + h + dy); ctx.lineTo(x + notch + dx, y + h / 2 + dy); ctx.closePath();
      } else ctx.roundRect(x + dx, y + dy, w, h, 6);
    };
    ctx.fillStyle = 'rgba(35,31,27,.35)'; shape(4, 5); ctx.fill();
    ctx.fillStyle = BOARD; shape(0, 0); ctx.fill();
    ctx.strokeStyle = 'rgba(246,236,211,.75)'; ctx.lineWidth = 1.5;
    ctx.beginPath();
    if (notch) {const i = 6; ctx.moveTo(x + notch + i, y + i); ctx.lineTo(x + w - notch - i, y + i); ctx.moveTo(x + notch + i, y + h - i); ctx.lineTo(x + w - notch - i, y + h - i);}
    else ctx.roundRect(x + 6, y + 6, w - 12, h - 12, 3);
    ctx.stroke();
  }
  /** A paper tag: cream (or a given ink) with a dark rule around it. */
  function pill(ctx, value, cx, y, size, fill = CREAM, ink = INK, pad = 18, font = FONT) {
    ctx.font = `600 ${size}px ${font}`;
    const w = ctx.measureText(value).width + pad * 2, h = size * 1.95;
    round(ctx, cx - w / 2 + 3, y - h / 2 + 4, w, h, 4, 'rgba(35,31,27,.3)');
    round(ctx, cx - w / 2, y - h / 2, w, h, 4, fill);
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(cx - w / 2 + 1, y - h / 2 + 1, w - 2, h - 2, 4); ctx.stroke();
    text(ctx, value, cx, y + 1, size, 600, ink, 'center', font);
    return w;
  }
  /** A hand-turned scoreboard card: a cream plate with a hairline fold across it. */
  function card(ctx, value, cx, cy, w, h, fill = CREAM) {
    round(ctx, cx - w / 2, cy - h / 2, w, h, 3, fill);
    ctx.fillStyle = 'rgba(35,31,27,.18)'; ctx.fillRect(cx - w / 2, cy - .5, w, 1);
    text(ctx, value, cx, cy + 1, Math.round(h * .74), 700, INK, 'center', SERIF);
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
  const ballHistory = Array.from({length: TRAIL}, () => ({x: 0, y: 0, z: 0, at: -10}));
  let historyCount = 0, markPoint = -1, markSeen = 0;
  const trailCool = new T.Color(CREAM), trailHot = new T.Color(MUSTARD);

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
    for (const kind of Object.values(kinds)) kind.mesh.count = kind.ink.count = 0;
    for (const key of Object.keys(counts)) counts[key] = 0;
    // A rewind or a long gap places the cameras at once instead of gliding there.
    const jump = prevFrame < 0 || time < prevFrame || time - prevFrame > .5 || (s && s.time < prevGame);
    if (jump) cameraReady[0] = cameraReady[1] = false;
    const frameDt = jump ? 1 / 60 : clamp(time - prevFrame, 0, .1);
    players.forEach((p, i) => poseActor(p, i, s, time, views[0]));
    for (const [name, kind] of Object.entries(kinds)) {kind.mesh.count = kind.ink.count = counts[name]; kind.mesh.instanceMatrix.needsUpdate = true; if (kind.mesh.instanceColor) kind.mesh.instanceColor.needsUpdate = true;}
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
    // The ribbon: newest sample at the ball, tapering to nothing, turned toward the first camera.
    trail.count = 0;
    if (s && s.rallyPhase === 'rally' && !reducedMotion && historyCount > 1) {
      const eye = follow[0], power = s.lastShot?.power ?? .4, tone = power > .7 ? trailHot : trailCool;
      let n = 0;
      for (let i = 0; i < Math.min(historyCount, TRAIL); i++) {
        const sample = i === 0 ? null : ballHistory[(historyCount - i) % ballHistory.length];
        if (sample && time - sample.at > .26) break;
        v1.set(sample ? sample.x : bx, sample ? sample.y : by, sample ? sample.z : bz);
        if (n) v2.subVectors(v3, v1); else v2.set(b?.vx || 0, b?.vy || 0, b?.vz || 0).negate();
        v4.subVectors(eye, v1); v5.crossVectors(v2, v4).normalize();
        const k = n / (TRAIL - 1), half = (.11 + power * .07) * (1 - k * .9);
        trailPositions.set([v1.x + v5.x * half, v1.y + v5.y * half, v1.z + v5.z * half, v1.x - v5.x * half, v1.y - v5.y * half, v1.z - v5.z * half], n * 6);
        const alpha = .85 * (1 - k) ** 1.3;
        trailColors.set([tone.r, tone.g, tone.b, alpha, tone.r, tone.g, tone.b, alpha], n * 8);
        v3.copy(v1); n++;
      }
      trail.count = Math.max(0, n - 1);
      trailGeometry.setDrawRange(0, trail.count * 6);
    }
    trail.visible = trail.count > 0;
    trailGeometry.attributes.position.needsUpdate = trailGeometry.attributes.color.needsUpdate = true;
    // Ball marks on the clay: every bounce of this point, kept until the next serve.
    // They stay through the point's result and are swept for the next serve.
    if (!s || jump || s.rallyPhase === 'serve' && s.pointId !== markPoint) {marks.count = 0; markPoint = s?.pointId ?? -1; markSeen = s ? s.effectId : 0;}
    if (s) for (const e of s.effects) if (e.id > markSeen && e.type === 'bounce') {
      markSeen = e.id; const heading = Math.atan2(s.ball.vx || 0, s.ball.vz || 1);
      m1.compose(v1.set(e.x, .004, e.z), q3.setFromAxisAngle(vUp, heading), S.set(.07, 1, .16)); marks.setMatrixAt(marks.count % 12, m1); marks.count = Math.min(12, marks.count + 1);
    }
    marks.instanceMatrix.needsUpdate = true;
    // Ground rings: each player's aim on the far court, and where the incoming ball will land.
    rings.count = 0;
    const ring = (x, z, radius, colorValue) => {m1.compose(v1.set(x, .02, z), q3.identity(), S.set(radius, 1, radius)); rings.setMatrixAt(rings.count, m1); rings.setColorAt(rings.count++, tint(colorValue));};
    if (s && s.phase !== 'end') {
      for (const p of players) {
        if (p.bot || !p.aim) continue;
        // Your next shot: the serve's spot in its box, or where your racket faces on the far court.
        const next = s.rallyPhase === 'serve' ? s.server === p.id : s.meet?.playerId === p.id && !s.meet.missed;
        if (!next && s.phase !== 'countdown') continue;
        ring(p.aim[0], p.aim[1], .55, p.aimFault ? INK : p.color || PALETTE[0]);
      }
      if (s.rallyPhase === 'rally' && s.meet?.landing && !s.meet.missed) ring(s.meet.landing[0], s.meet.landing[1], .3, BALL);
      // Each person's side's gold star ring, while it is lit: a wide band and a small bullseye.
      if (s.starTargets && s.phase === 'play') for (const team of [0, 1]) {
        if (!players.some(p => !p.bot && p.team === team) || s.starRest?.[team] > 0) continue;
        const [x, z] = s.starTargets[team], beat = reducedMotion ? 1 : 1 + Math.sin(time * 5) * .04;
        ring(x, z, STAR.r * beat, '#ffc93a'); ring(x, z, STAR.r * .62 * beat, '#ffe9a0'); ring(x, z, STAR.r * .26, '#ffc93a');
      }
    } else if (!s) for (const p of players) if (!p.bot && p.aim) ring(p.aim[0], p.aim[1], .55, p.color || PALETTE[0]);
    rings.instanceMatrix.needsUpdate = true; if (rings.instanceColor) rings.instanceColor.needsUpdate = true;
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
      outlineUniforms.uRes.value.set(vw, h); outlineUniforms.uWidth.value = Math.max(1, h / 720 * 1.7);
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
    if (split) {ctx.fillStyle = INK; ctx.fillRect(637, 0, 6, 720); ctx.fillStyle = CREAM; ctx.fillRect(639, 0, 2, 720);}
    for (const view of views) {
      const cx = split ? (view.index ? 960 : 320) : 640, width = split ? 600 : 1180;
      const humans = players.filter(p => p.team === view.team && !p.bot);
      const human = (s && humans.find(p => p.id === s.meet?.playerId)) || (s && humans.find(p => p.id === s.server)) || humans[0];
      // The meeting ring: a chalk ring that closes on the ball; it turns solid mustard when it is time.
      if (s && s.phase === 'play' && s.rallyPhase === 'rally' && s.meet && !s.meet.missed) {
        const meeting = players.find(p => p.id === s.meet.playerId);
        if (meeting && !meeting.bot && meeting.team === view.team) {
          const left = s.meet.at - s.time;
          if (left < .8 && left > -.25) {
            project(view.camera, view, s.meet.x, s.meet.y, s.meet.z, spot);
            if (spot.visible) {
              const radius = 16 + clamp(left, 0, .8) * 110, inside = left <= .25;
              if (inside) {ctx.lineWidth = 8; ctx.strokeStyle = INK; ctx.beginPath(); ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2); ctx.stroke();}
              ctx.lineWidth = inside ? 4.5 : 3; ctx.strokeStyle = inside ? MUSTARD : CREAM; ctx.setLineDash(inside ? [] : [9, 7]);
              ctx.beginPath(); ctx.arc(spot.x, spot.y, radius, 0, Math.PI * 2); ctx.stroke(); ctx.setLineDash([]);
            }
          }
        }
      }
      // Contact: a burst of short chalk strokes and one word at the racket.
      const shot = s?.lastShot, age = shot ? s.time - shot.at : Infinity;
      if (shot && age >= 0 && age < .7 && shot.type !== 'serve') {
        const hitter = players.find(p => p.id === shot.playerId);
        project(view.camera, view, shot.x, shot.y, shot.z, spot);
        if (spot.visible && age < .2 && !reducedMotion) {
          const r0 = 10 + age * 120, r1 = r0 + 12 + shot.power * 14;
          ctx.lineCap = 'round';
          for (const [w, c] of [[6, INK], [3, CREAM]]) {
            ctx.lineWidth = w; ctx.strokeStyle = c; ctx.beginPath();
            for (let i = 0; i < 8; i++) {const a = i * Math.PI / 4 + .2; ctx.moveTo(spot.x + Math.cos(a) * r0, spot.y + Math.sin(a) * r0); ctx.lineTo(spot.x + Math.cos(a) * r1, spot.y + Math.sin(a) * r1);}
            ctx.stroke();
          }
          ctx.lineCap = 'butt';
        }
        const word = shot.fireball ? 'Fireball!' : shot.type === 'smash' ? 'Smash!' : shot.type === 'lob' ? 'Lob' : shot.type === 'block' ? 'Block' : shot.quality;
        if (spot.visible && word && hitter && !hitter.bot && (!split || hitter.team === view.team)) {
          ctx.globalAlpha = clamp((.7 - age) / .2, 0, 1);
          // Beside the contact, clear of the player's head.
          const side = (hitter.team === view.team ? 1 : -1) * (spot.x < (split ? (view.index ? 960 : 320) : 640) ? -1 : 1);
          pill(ctx, word, clamp(spot.x + side * 120, view.index && split ? 700 : 80, split && !view.index ? 580 : 1200), clamp(spot.y - 40 - Math.min(age, .3) * 40, 120, 600), 22, word === 'Fireball!' ? '#f2622e' : word === 'Perfect' || word === 'Smash!' ? MUSTARD : CREAM, INK);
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
        const label = scorer?.bot ? `★ ${scorer.name}` : '★ Star! Fireball next', board = views.length === 2 ? 640 - 182 : 24;
        ctx.font = `600 22px ${FONT}`;
        const half = ctx.measureText(label).width / 2 + 18;
        let py = clamp(spot.y - 46 - age * 30, 100, 600);
        // A ring in the far corner under the scoreboard gets its word just below the board, not over it.
        if (spot.x + half > board - 6 && spot.x - half < board + 364 + 6) py = Math.max(py, 20 + 118 + 30);
        pill(ctx, label, spot.x, py, 22, '#ffc93a', INK);
        ctx.globalAlpha = 1;
      }
      // Names over people (not bots) when there is more than one person on the court.
      if (s && players.filter(p => !p.bot).length > 1) {
        for (const p of players) {
          if (p.bot) continue;
          const st = states.get(p.id); if (!st?.top) continue;
          project(view.camera, view, st.top.x, st.top.y + .35, st.top.z, spot);
          if (!spot.visible || spot.y < 90) continue;
          ctx.globalAlpha = .95; const w = pill(ctx, fit(ctx, p.name, 140, 15, 600), spot.x + 5, spot.y, 15, CREAM, INK, 12);
          round(ctx, spot.x + 5 - w / 2 - 10, spot.y - 9, 8, 18, 2, p.color || PALETTE[0]); ctx.globalAlpha = 1;
        }
      }
      // One short line for this side's player, on a paper strip.
      const prompt = human?.waiting ? 'Join with your phone to play' : human ? promptFor(s, {...human, motionStatus: human.motionStatus || (human.motionOn ? 'on' : 'off')}, {mode: controllerOf(human)}).tv : '';
      if (prompt && !(s && s.phase === 'end')) {
        const line = fit(ctx, prompt, width - 60, 24, 600);
        ctx.font = `600 24px ${FONT}`;
        const textWidth = Math.min(ctx.measureText(line).width, width - 60);
        round(ctx, cx - textWidth / 2 - 24 + 4, 650 + 5, textWidth + 48, 46, 4, 'rgba(35,31,27,.35)');
        round(ctx, cx - textWidth / 2 - 24, 650, textWidth + 48, 46, 4, CREAM);
        ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(cx - textWidth / 2 - 23, 651, textWidth + 46, 44, 4); ctx.stroke();
        text(ctx, line, cx, 674, 24, 600, INK, 'center');
      }
      // A point, a game, the deciding point, or the countdown.
      if (s?.phase === 'countdown') {
        const n = Math.ceil(s.countdown);
        ctx.fillStyle = 'rgba(35,31,27,.35)'; ctx.beginPath(); ctx.arc(cx + 4, 325, 70, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = CREAM; ctx.beginPath(); ctx.arc(cx, 320, 70, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = INK; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(cx, 320, 68, 0, Math.PI * 2); ctx.stroke();
        ctx.lineWidth = 1; ctx.beginPath(); ctx.arc(cx, 320, 60, 0, Math.PI * 2); ctx.stroke();
        text(ctx, n, cx, 326, 84, 700, INK, 'center', SERIF);
      } else if (s?.rallyPhase === 'point' && s.point && s.phase !== 'end') {
        const winner = s.teamNames[s.point.team], reason = {winner: 'Winner', out: 'Out', wide: 'Wide', long: 'Long', net: 'Net'}[s.point.reason] || '';
        const title = s.point.game ? `Game · ${winner}` : `Point · ${winner}`;
        ctx.font = `700 30px ${SERIF}`;
        const bw = Math.min(split ? 560 : 560, Math.max(ctx.measureText(title).width + 110, 300)), bx = split ? cx : 640, top = split ? 140 : 24;
        const tall = s.point.deciding ? 104 : 84;
        board(ctx, bx - bw / 2, top, bw, tall, 22);
        text(ctx, fit(ctx, title, bw - 90, 30, 700, SERIF), bx, top + 34, 30, 700, s.point.team === view.team ? MUSTARD : CREAM, 'center', SERIF);
        text(ctx, (reason + (s.point.rally > 2 ? ` · ${s.point.rally} shots` : '')).toUpperCase(), bx, top + 64, 14, 600, SOFT, 'center', FONT, 2);
        if (s.point.deciding) text(ctx, 'DECIDING POINT NEXT', bx, top + 86, 13, 700, MUSTARD, 'center', FONT, 2);
      } else if (s?.rallyPhase === 'rally' && s.rally >= 4 && !split) {
        pill(ctx, `${s.rally} shots`, 640, 44, 18, CREAM, INK, 16);
      }
    }
    // The score: the club's scoreboard, top left (centred in a split screen).
    if (s) {
      const labels = scoreLabels(s), x = views.length === 2 ? 640 - 182 : 24, y = 20, stars = s.stars || [0, 0];
      board(ctx, x, y, 364, 118);
      // Stars count apart from the score: gold numbers between the name and the hand-turned cards,
      // so the board keeps its size and the club's name on the back wall stays in view.
      text(ctx, 'STARS', x + 196, y + 22, 10, 700, '#ffc93a', 'center', FONT, 2); text(ctx, 'GAMES', x + 252, y + 22, 10, 700, SOFT, 'center', FONT, 2); text(ctx, 'POINTS', x + 326, y + 22, 10, 700, SOFT, 'center', FONT, 2);
      for (let team = 0; team < 2; team++) {
        const row = y + 52 + team * 40, members = players.filter(p => p.team === team);
        round(ctx, x + 18, row - 13, 6, 26, 2, members[0] ? colorOf(members[0], players.indexOf(members[0])) : PALETTE[team]);
        text(ctx, fit(ctx, s.teamNames[team], 112, 22, 700, SERIF), x + 34, row + 1, 22, 700, CREAM, 'left', SERIF);
        if (members.some(p => p.id === s.server)) {
          ctx.fillStyle = BALL; ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x + 160, row, 6.5, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        }
        text(ctx, `★${stars[team]}`, x + 196, row + 1, 22, 700, stars[team] ? '#ffc93a' : SOFT, 'center', SERIF);
        card(ctx, s.games[team], x + 252, row, 38, 32); card(ctx, labels[team], x + 326, row, 48, 32, MUSTARD);
      }
      if (decidingPoint(s) && s.rallyPhase !== 'point') pill(ctx, 'Deciding point', x + 182, y + 140, 15, MUSTARD, INK, 14);
    } else {
      board(ctx, 24, 20, 320, 96);
      text(ctx, 'Rally Court', 46, 54, 34, 700, CREAM, 'left', SERIF); text(ctx, 'YOUR PHONE IS THE RACKET', 47, 90, 12, 700, SOFT, 'left', FONT, 2);
      const people = players.filter(p => !p.bot && !p.waiting);
      people.forEach((p, i) => pill(ctx, `${fit(ctx, p.name || 'Player', 120, 16, 600)} · ${p.motionOn ? 'motion on' : controllerOf(p) === 'remote' ? 'motion off' : controllerOf(p)}`, 640 + (i - (people.length - 1) / 2) * 240, 612, 16, p.motionOn ? MUSTARD : CREAM, INK, 14));
    }
    if (s?.phase === 'end') {
      const winners = s.teamNames[s.result.team];
      board(ctx, 410, 190, 460, 310);
      text(ctx, 'MATCH', 640, 232, 14, 700, MUSTARD, 'center', FONT, 4);
      text(ctx, fit(ctx, winners, 390, 38, 700, SERIF), 640, 278, 38, 700, CREAM, 'center', SERIF);
      text(ctx, 'wins', 640, 314, 20, 500, SOFT, 'center', SERIF);
      card(ctx, s.games[0], 596, 380, 64, 64); card(ctx, s.games[1], 684, 380, 64, 64);
      text(ctx, '–', 640, 380, 34, 700, CREAM, 'center', SERIF);
      text(ctx, `BEST RALLY · ${s.bestRally} SHOTS`, 640, 456, 13, 700, SOFT, 'center', FONT, 2);
      const stars = s.result?.stars || s.stars || [0, 0];
      text(ctx, `STARS ★ ${s.teamNames[0]} ${stars[0]} · ${s.teamNames[1]} ${stars[1]}`, 640, 480, 13, 700, '#ffc93a', 'center', FONT, 2);
      const human = players.find(p => !p.bot);
      if (human) {
        const again = promptFor(s, human, {mode: controllerOf(human)}).tv;
        ctx.font = `600 24px ${FONT}`; const tw = ctx.measureText(again).width;
        round(ctx, 640 - tw / 2 - 24 + 4, 655, tw + 48, 46, 4, 'rgba(35,31,27,.35)');
        round(ctx, 640 - tw / 2 - 24, 650, tw + 48, 46, 4, CREAM);
        ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(640 - tw / 2 - 23, 651, tw + 46, 44, 4); ctx.stroke();
        text(ctx, again, 640, 674, 24, 600, INK, 'center');
      }
    }
    // Help: a small paper key in the corner; the guide opens only when asked for.
    round(ctx, helpBounds.x + 3, helpBounds.y + 4, helpBounds.w, helpBounds.h, 4, 'rgba(35,31,27,.3)');
    round(ctx, helpBounds.x, helpBounds.y, helpBounds.w, helpBounds.h, 4, CREAM);
    ctx.strokeStyle = INK; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(helpBounds.x + 1, helpBounds.y + 1, helpBounds.w - 2, helpBounds.h - 2, 4); ctx.stroke();
    text(ctx, helpOpen ? 'Close' : '? Help', helpBounds.x + helpBounds.w / 2, helpBounds.y + 21, 17, 600, INK, 'center');
    if (helpOpen) {
      const human = (s?.players || players).find(p => !p.bot), mode = controllerOf(human);
      board(ctx, 290, 150, 700, 400);
      text(ctx, 'How to play', 326, 196, 32, 700, CREAM, 'left', SERIF);
      const lines = mode === 'keyboard' ? ['Space serves. Your player runs to the ball for you.', 'Press Space as the ball comes. Shift lobs.', 'The arrows (or A and D) aim left and right.', 'Enter plays again after the match.']
        : mode === 'gamepad' ? ['A serves. Your player runs to the ball for you.', 'Press A as the ball comes. B lobs.', 'The left stick or the D-pad aims left and right.', 'A or START plays again after the match.']
        : ['Tap MOTION on your phone and allow access.', 'Hold the phone like a racket handle: top up, screen to you.', 'Turn it to aim. Swing it as the ball reaches you.', 'Tip it back to lob. CENTER sets straight ahead.'];
      lines.forEach((line, i) => text(ctx, line, 326, 254 + i * 46, 22, 500, CREAM));
      text(ctx, 'First to 3 games. At 40–40 the next point wins the game.', 326, 450, 20, 600, MUSTARD);
      text(ctx, mode === 'remote' ? 'Motion off? Drag the glass to aim and tap Swing.' : 'Your player runs for you; you time the hit.', 326, 494, 19, 500, SOFT);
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
        ball: frameBall ? frameBall.toArray() : null, trail: trail.count, rings: rings.count, marks: marks.count,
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
      for (const mesh of [strings, rings, marks, ...Object.values(kinds).flatMap(k => [k.mesh, k.ink])]) mesh.dispose();
      renderer.dispose(); renderer.forceContextLoss();
    },
  };
}
