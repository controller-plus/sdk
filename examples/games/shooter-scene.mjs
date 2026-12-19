// The picture and the sound of Shooter Demo: a fence at golden hour with tin cans and bottles on
// it, and a crosshair that is always on the screen, as in the arcade light-gun games. (Run and
// Gun Demo, the same gun in a first-person town, is drawn by town-scene.mjs.) Local geometry,
// shaders and textures only; one WebGL surface per shared-screen canvas, composited into the
// host's 2D canvas.
import * as T from '../../vendor/three/three.module.min.js';
import {remoteAim, aimPoint, steadyAim, multiplyQuaternion} from '../../src/remote.mjs';
import {VIEW, RANGE, CAN, BOTTLE, MENU, CRATE, project} from './shooter-range.mjs';
import {RULES, lineupTargets, cornerName} from './shooter.mjs';
import {drawLineup} from './hold-picture.mjs';

const FONT = '"Avenir Next", "Trebuchet MS", sans-serif';
const INK = '#3a2418', PAPER = '#fff8ea', MUTED = '#8a6a55', GOLD = '#ffd75e', DARK = '#2b1a12e8';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
const ease = t => 1 - (1 - clamp(t, 0, 1)) ** 3;
const LABELS = [['#c8402f', '#fff3d6'], ['#2f8f99', '#ffd75e'], ['#e7b23a', '#b53a2a'], ['#f3e6c8', '#4f8a57'], ['#3a67a8', '#f6f1e2']];
const GLASS = ['#3f8f5a', '#a8642a', '#3f8f5a', '#5a9aa8', '#a8642a'];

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

export function createRenderer({sound = null, maxPixels = 1920 * 1080} = {}) {
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.08;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(); scene.fog = new T.Fog('#eac7a0', 26, 105);
  const camera = new T.PerspectiveCamera(VIEW.fov, VIEW.aspect, .05, 220);
  const V = VIEW;
  camera.position.set(...V.eye); camera.lookAt(...V.look); camera.updateMatrixWorld();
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
    const t = new T.CanvasTexture(c); t.colorSpace = T.SRGBColorSpace; t.anisotropy = 4;
    if (repeat) {t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(...repeat);}
    textures.add(t); return t;
  }
  let seed = 91;
  const random = () => {seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296;};

  // A warm evening sky: peach at the horizon, deep teal overhead, a low sun on the left.
  const sunDirection = new T.Vector3(-.62, .2, -.76).normalize();
  const sky = new T.ShaderMaterial({side: T.BackSide, depthWrite: false, uniforms: {sun: {value: sunDirection}},
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform vec3 sun;varying vec3 v;void main(){vec3 d=normalize(v);float h=clamp(d.y,0.,1.);vec3 c=mix(vec3(1.,.83,.62),vec3(.42,.70,.80),pow(h,.36));c=mix(c,vec3(.16,.46,.68),pow(h,1.25));float s=max(dot(d,sun),0.);c+=vec3(1.,.70,.36)*pow(s,14.)*.5+vec3(1.,.94,.78)*pow(s,900.)*2.2;gl_FragColor=vec4(c,1.);}'});
  materials.add(sky); mesh(scene, geo(new T.SphereGeometry(180, 32, 16)), sky, [0, 0, 0], [1, 1, 1], false);
  scene.add(new T.HemisphereLight('#ffe7c2', '#b98d68', 1.75));
  const sun = new T.DirectionalLight('#ffd49a', 3.4); sun.position.set(-7.5, 5.2, 4.5); sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, {left: -9, right: 9, top: 9, bottom: -7, near: 1, far: 40});
  sun.shadow.normalBias = .03; sun.shadow.bias = -.0004; sun.shadow.radius = 5; scene.add(sun); scene.add(sun.target); sun.target.position.set(0, .6, -2);

  // Sand, with the grain a low sun picks out, and far mesas the haze softens.
  const sand = painted(512, 512, (c, w, h) => {
    c.fillStyle = '#d7ad7a'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 26000; i++) {c.fillStyle = i % 3 ? '#ffffff12' : '#5a351c14'; c.fillRect(random() * w, random() * h, 1 + random() * 1.4, 1);}
    for (let i = 0; i < 40; i++) {c.fillStyle = '#b98a5a1c'; c.beginPath(); c.ellipse(random() * w, random() * h, 30 + random() * 60, 5 + random() * 9, 0, 0, Math.PI * 2); c.fill();}
  }, [26, 26]);
  mesh(scene, geo(new T.PlaneGeometry(260, 260)), mat('#ffffff', {map: sand, roughness: 1}), [0, 0, -20]).rotation.x = -Math.PI / 2;
  // Layered rock: bands of red and ochre run round each mesa.
  const strata = painted(64, 256, (c, w, h) => {
    c.fillStyle = '#c98458'; c.fillRect(0, 0, w, h);
    for (let y = 0; y < h;) {const t = 6 + random() * 22; c.fillStyle = ['#b86a44', '#d99a6c', '#a85c3c', '#cf8d60', '#e0a878'][Math.floor(random() * 5)] + '88'; c.fillRect(0, y, w, t); y += t;}
  });
  const mesa = [mat('#ffffff', {map: strata}), mat('#f0d2bb', {map: strata}), mat('#ffe2cc', {map: strata})], talus = mat('#d39a6e');
  [[-46, -72, 26, 13, 15], [-14, -86, 34, 10, 16], [30, -78, 22, 16, 14], [62, -70, 30, 11, 18], [-78, -60, 20, 9, 14], [8, -64, 12, 7, 9]].forEach(([x, z, w, h, d], i) => {
    mesh(scene, geo(new T.CylinderGeometry(w * .43, w * .5, h, 28)), mesa[i % 3], [x, h / 2 - .2, z], [1, 1, d / w], false).rotation.y = i * .7;
    mesh(scene, geo(new T.CylinderGeometry(w * .52, w * .86, h * .36, 28)), talus, [x, h * .18 - .2, z], [1, 1, d / w], false);
  });
  for (let i = 0; i < 9; i++) mesh(scene, ball, mat('#d2a274'), [(i - 4) * 26 + (i % 2) * 9, -3.4, -48 - (i % 3) * 5], [15, 5 + (i % 3) * 1.6, 9], false);
  // Saguaros, dry brush and a few stones.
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
  [[-4.4, -5.2, 2.5, .3], [5.3, -7.6, 3, 1.1], [-7.8, -12.5, 3.4, 2], [3.1, -15, 2.6, .6], [9.5, -19, 3.6, 1.7], [-12.5, -22, 3, .2]].forEach(a => saguaro(...a));
  for (let i = 0; i < 16; i++) {const x = (random() - .5) * 26, z = -3.6 - random() * 20; if (Math.abs(x) > 2.8 || z < -6) mesh(scene, ball, brush, [x, .12, z], [.32 + random() * .3, .16 + random() * .12, .3 + random() * .25]);}
  const rock = geo(new T.DodecahedronGeometry(1, 0));
  for (let i = 0; i < 12; i++) {const x = (random() - .5) * 20, z = -2.4 - random() * 16; const m = mesh(scene, rock, stone, [x, .05, z], [.1 + random() * .22, .08 + random() * .12, .1 + random() * .2]); m.rotation.set(random() * 3, random() * 3, random() * 3);}

  // The fence: three posts, the plank the targets stand on, and a lower rail.
  const grain = painted(256, 64, (c, w, h) => {
    c.fillStyle = '#8d5f3d'; c.fillRect(0, 0, w, h);
    for (let i = 0; i < 90; i++) {c.strokeStyle = i % 2 ? '#6b452b55' : '#b6835a44'; c.lineWidth = .6 + random() * 1.4; const y = random() * h; c.beginPath(); c.moveTo(0, y); c.bezierCurveTo(w * .3, y + random() * 5 - 2.5, w * .7, y + random() * 5 - 2.5, w, y + random() * 4 - 2); c.stroke();}
  });
  const wood = mat('#ffffff', {map: grain, roughness: .92}), darkWood = mat('#6d482e', {roughness: .95});
  const P = RANGE.plank;
  box(scene, wood, [0, P.y - P.thick / 2, P.z], [P.half * 2, P.thick, P.depth]).rotation.z = .004;
  box(scene, wood, [0, .52, P.z - .01], [P.half * 2 - .2, .07, .05]).rotation.z = -.008;
  RANGE.posts.forEach((x, i) => {const post = box(scene, darkWood, [x, (P.y - P.thick) / 2 + .03, P.z - .02], [.13, P.y - P.thick + .1, .13]); post.rotation.set(0, i * .4, (i - 1) * .012);});
  // A barrel behind the left end of the fence, a wagon wheel leaning by its right post: they
  // fill the middle ground and leave the corners of the screen clear.
  const barrel = new T.Group(); barrel.position.set(-2.75, 0, -2.3); barrel.scale.setScalar(.92); scene.add(barrel);
  mesh(barrel, geo(new T.CylinderGeometry(.34, .3, .92, 18)), mat('#e2b48a', {map: grain}), [0, .46, 0]);
  for (const y of [.16, .46, .76]) {const hoop = mesh(barrel, geo(new T.TorusGeometry(y === .46 ? .345 : .325, .016, 6, 28)), mat('#4a4d52', {metalness: .6, roughness: .5}), [0, y, 0]); hoop.rotation.x = Math.PI / 2;}
  // The gatling gun's ammunition crate, on the sand in front of the barrel: stencilled, with a
  // belt of rounds painted on it. It stands until it is shot.
  const crateArt = painted(256, 168, (c, w, h) => {
    c.fillStyle = '#727d48'; c.fillRect(0, 0, w, h);
    c.strokeStyle = '#58623a'; c.lineWidth = 3; for (const y of [h / 3, 2 * h / 3]) {c.beginPath(); c.moveTo(0, y); c.lineTo(w, y); c.stroke();}
    c.strokeStyle = '#3f4728'; c.lineWidth = 16; c.strokeRect(8, 8, w - 16, h - 16);
    c.fillStyle = '#f3e6c8'; c.font = `800 46px ${FONT}`; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('GATLING', w / 2, h * .36);
    for (let i = 0; i < 5; i++) {
      const x = w / 2 + (i - 2) * 32, y = h * .72;
      c.fillStyle = '#e9b949'; c.beginPath(); c.roundRect(x - 8, y - 18, 16, 34, 4); c.fill();
      c.fillStyle = '#b8862d'; c.beginPath(); c.moveTo(x - 8, y - 18); c.lineTo(x, y - 34); c.lineTo(x + 8, y - 18); c.fill();
    }
  });
  const crate = new T.Group(); crate.position.set(CRATE.x, CRATE.y, CRATE.z); crate.rotation.y = .3; crate.visible = false; scene.add(crate);
  box(crate, mat('#ffffff', {map: crateArt}), [0, 0, 0], CRATE.half.map(n => n * 2));
  let crateSize = 0, unlockedAt = -10;
  const wheel = new T.Group(); wheel.position.set(2.5, .5, -1.5); wheel.rotation.set(-.22, -.3, .1); wheel.scale.setScalar(.82); scene.add(wheel);
  mesh(wheel, geo(new T.TorusGeometry(.54, .045, 8, 36)), darkWood); mesh(wheel, geo(new T.CylinderGeometry(.09, .09, .12, 12)), darkWood).rotation.x = Math.PI / 2;
  for (let i = 0; i < 8; i++) {const a = i * Math.PI / 4; rod(wheel, darkWood, [0, 0, 0], [Math.cos(a) * .53, Math.sin(a) * .53, 0], .022, 6);}

  // Cans: a printed label, a bright lid. Bottles: tinted glass with a paper label.
  const metal = mat('#d3d6d8', {metalness: .85, roughness: .32});
  const canBody = geo(new T.CylinderGeometry(CAN.radius, CAN.radius, CAN.height, 24, 1, true)), canLid = geo(new T.CylinderGeometry(CAN.radius * .93, CAN.radius * .93, .012, 24)), canRim = geo(new T.TorusGeometry(CAN.radius, .009, 6, 28));
  const labelMaterials = LABELS.map(([base, band], look) => mat('#ffffff', {metalness: .25, roughness: .42, map: painted(256, 128, (c, w, h) => {
    c.fillStyle = base; c.fillRect(0, 0, w, h); c.fillStyle = band; c.fillRect(0, h * .3, w, h * .4);
    c.fillStyle = base;
    for (let i = 0; i < 2; i++) {
      const x = w * (.25 + i * .5), y = h * .5;
      if (look % 3 === 0) star(c, x, y, h * .15, base);
      else if (look % 3 === 1) {c.beginPath(); c.arc(x, y, h * .13, 0, Math.PI * 2); c.fill();}
      else {c.fillRect(x - h * .2, y - h * .035, h * .4, h * .07); c.fillRect(x - h * .2, y - h * .14, h * .4, h * .04); c.fillRect(x - h * .2, y + h * .1, h * .4, h * .04);}
    }
    c.fillStyle = '#00000018'; c.fillRect(0, 0, w, h * .05); c.fillRect(0, h * .95, w, h * .05);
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
  function bottleMesh() {
    const g = new T.Group(); g.userData.body = mesh(g, bottleShape, glassMaterials[0][1]);
    mesh(g, bottleLabel, paper, [0, -.06, 0]); scene.add(g); return g;
  }
  // Sparks, splinters, glass and dust share one set of instances.
  const BITS = 220, bitMesh = new T.InstancedMesh(geo(new T.IcosahedronGeometry(1, 0)), basic('#ffffff'), BITS);
  bitMesh.instanceMatrix.setUsage(T.DynamicDrawUsage); bitMesh.count = 0; bitMesh.frustumCulled = false; scene.add(bitMesh);
  bitMesh.setColorAt(0, new T.Color('#ffffff'));
  const bits = [], bitColor = new T.Color(), bitMatrix = new T.Matrix4(), bitScale = new T.Vector3(), bitPlace = new T.Vector3(), bitTurn = new T.Quaternion();
  function burst(n, at, make) {
    for (let i = 0; i < n; i++) {if (bits.length >= BITS) bits.shift(); bits.push({x: at[0], y: at[1], z: at[2], age: 0, ...make(i)});}
  }

  // No gun is drawn, as in the arcade games: a shot is a streak of light from below the screen.
  const tracerMaterial = basic('#fff0c0', {transparent: true, opacity: 0, depthWrite: false, blending: T.AdditiveBlending});
  const tracer = mesh(scene, geo(new T.CylinderGeometry(.006, .006, 1, 6)), tracerMaterial, [0, 0, 0], [1, 1, 1], false);

  const SOUND = {count: 'beep', go: 'go', loaded: 'click', toss: 'whoosh', row: 'swish', star: 'chime', plate: 'flip', pause: 'click', lineup: 'click', dry: 'empty'};
  const played = {};
  const play = (name, arg, gap = .03) => {played[name] = (played[name] || 0) + 1; sound?.play(name, arg, gap);};
  let lastWidth = 0, lastHeight = 0, lastEffect = 0, lastGame = null, lastSim = null, stateAt = 0, previousTime = null, steady = null, lastStage = null, stageAt = 0;
  let field = {x: 0, y: 0, w: 1280, h: 720}, cross = [640, 360];
  const target = new T.Vector3(), muzzle = new T.Vector3(), turn = new T.Quaternion(), axis = new T.Vector3();
  const onField = (u, v) => [field.x + u * field.w, field.y + v * field.h];
  const seen = point => {const [u, v] = project(point, V); return onField(u, v);};

  function draw(ctx, s, options = {}) {
    const width = options.width || ctx.canvas.width, height = options.height || ctx.canvas.height;
    if (!width || !height) return;
    const limit = Math.min(1, 1920 / width, Math.sqrt(maxPixels / (width * height))), rw = Math.round(width * limit), rh = Math.round(height * limit);
    const aspect = width / height;
    if (!s) s = PREVIEW;
    if (lastWidth !== rw || lastHeight !== rh) {
      renderer.setSize(rw, rh, false); camera.aspect = aspect;
      // A screen narrower than 16:9 keeps the whole width of the range and shows more sky and sand.
      camera.fov = aspect >= V.aspect ? V.fov : 2 * Math.atan(Math.tan(V.fov * Math.PI / 360) * V.aspect / aspect) * 180 / Math.PI;
      camera.updateProjectionMatrix(); lastWidth = rw; lastHeight = rh;
    }
    field = aspect >= V.aspect ? {x: (width - height * V.aspect) / 2, y: 0, w: height * V.aspect, h: height} : {x: 0, y: (height - width / V.aspect) / 2, w: width, h: width / V.aspect};
    const now = options.time ?? performance.now() / 1000;
    // The game steps less often than the screen refreshes: carry the crosshair and the cans on
    // from the newest state by the time since it arrived.
    if (s.time !== lastSim) {lastSim = s.time; stateAt = now;}
    const moving = ['play', 'over', 'countdown'].includes(s.stage) && s.connected !== false;
    const ahead = moving && !options.gameplayOnly ? clamp(now - stateAt, 0, .06) : 0, time = s.time + ahead;
    const dt = previousTime === null ? 0 : clamp(now - previousTime, 0, .1); previousTime = now;
    const lining = s.stage === 'centre' || /^corner\d$/.test(s.stage);
    if (s.stage !== lastStage) {lastStage = s.stage; stageAt = now;}
    const live = s.mode !== 'remote' || !s.motion?.receiving || s.calibrated;
    let aim = null;
    if (s.mode === 'remote' && s.calibrated && s.drawPose && s.map && s.axis) {
      // A phone that points: its own pose a moment ago, carried on by its own turning since that
      // state arrived (as the racket of Racket Demo is), then where that points on the screen.
      const {q, omega} = s.drawPose, rate = Math.hypot(...omega), angle = Math.min(rate, 25) * ahead;
      const turned = rate > 1e-4 && angle > 0 ? multiplyQuaternion([...omega.map(v => v / rate * Math.sin(angle / 2)), Math.cos(angle / 2)], q) : q;
      steady = steadyAim(steady, remoteAim(turned, s.axis), dt);
      const at = steady && aimPoint(s.map, steady);
      if (at) aim = at.map(n => clamp(n, RULES.edge, 1 - RULES.edge));
    } else steady = null;
    aim ||= [clamp(s.aim[0] + (s.aimRate?.[0] || 0) * ahead, RULES.edge, 1 - RULES.edge), clamp(s.aim[1] + (s.aimRate?.[1] || 0) * ahead, RULES.edge, 1 - RULES.edge)];
    cross = onField(...aim);
    // The gatling's crate stands while it can be shot, and pops up at the start of a round.
    crateSize += ((s.crate && ['play', 'countdown', 'paused'].includes(s.stage) ? 1 : 0) - crateSize) * (1 - Math.exp(-dt * 12));
    crate.visible = crateSize > .03; crate.scale.setScalar(Math.max(.001, crateSize));

    // Targets.
    const used = {can: 0, bottle: 0};
    for (const t of s.targets || []) {
      const m = pool[t.type][used[t.type]] ||= t.type === 'can' ? canMesh() : bottleMesh(); used[t.type]++;
      const flying = t.phase === 'air' && s.stage !== 'paused' && !lining ? ahead : 0;
      let x = t.x + t.vx * flying, y = t.y + t.vy * flying - RANGE.gravity * flying * flying / 2, z = t.z + t.vz * flying, scale = 1;
      if (t.phase === 'rise') {
        // Up from behind the plank with a little bounce.
        const k = clamp((time - t.born) / RULES.rise, 0, 1), up = k < 0 ? 0 : 1 - (1 - k) ** 2 * (1 - k * 1.6);
        y = t.y - (1 - up) * .5; scale = k <= 0 ? 0 : 1;
      }
      if (t.phase === 'down') scale = clamp(1 - (time - t.downAt - .7) / .5, 0, 1);
      m.visible = scale > 0; m.position.set(x, y, z); m.scale.setScalar(scale);
      if (t.phase === 'air' || t.phase === 'down') {axis.set(...t.axis).normalize(); m.quaternion.setFromAxisAngle(axis, t.turn + t.spin * flying); if (t.phase === 'down') m.rotation.set(0, t.turn, Math.PI / 2);}
      else m.rotation.set(0, t.id * 1.7, 0);
      const body = m.userData.body;
      if (t.type === 'can') body.material = labelMaterials[t.look % LABELS.length]; else body.material = glassMaterials.find(([color]) => color === GLASS[t.look % GLASS.length])[1];
    }
    for (const type of ['can', 'bottle']) for (let i = used[type]; i < pool[type].length; i++) pool[type][i].visible = false;

    // New effects: sound and pieces. Old ones from a state that was already running stay silent.
    const fresh = lastGame === s.round + ':' + s.id;
    let latestShot = null;
    for (const e of s.effects || []) {
      if (e.type === 'shot') latestShot = e;
      if (e.id <= lastEffect) continue;
      const young = fresh && time - e.at < .4;
      if (!young) continue;
      if (e.type === 'shot') {
        if (e.gat) play('gat', (e.tracer ? 1.16 : .9) + random() * .16, .02); else play('gunshot');
        if (e.surface === 'crate') {play('thunk', undefined, .02); burst(22, [e.x, e.y, e.z], () => ({vx: (random() - .5) * 3, vy: 1 + random() * 3, vz: random() * 2.4, life: .6 + random() * .4, size: .02 + random() * .03, color: random() < .55 ? '#727d48' : random() < .5 ? '#e9b949' : '#3f4728', gravity: 7}));}
        if (e.surface === 'wood') {play('thunk', undefined, .02); burst(9, [e.x, e.y, e.z + .03], () => ({vx: (random() - .5) * 2.2, vy: random() * 2.4, vz: random() * 1.6, life: .5 + random() * .3, size: .012 + random() * .014, color: random() < .5 ? '#a9764c' : '#6d482e', gravity: 7}));}
        if (e.surface === 'ground') {play('thud', undefined, .02); burst(12, [e.x, .04, e.z], () => ({vx: (random() - .5) * 1.3, vy: .5 + random() * 1.5, vz: (random() - .5) * 1.3, life: .6 + random() * .5, size: .03 + random() * .05, color: '#e6c79c', gravity: 1.6, drag: 2.4, puff: true}));}
      } else if (e.type === 'can') {
        play('tink', Math.min(2, .85 + e.n * .12), .02);
        burst(10, [e.x, e.y, e.z + .08], () => ({vx: (random() - .5) * 3.4, vy: (random() - .2) * 3, vz: random() * 2, life: .22 + random() * .2, size: .012 + random() * .012, color: random() < .6 ? '#fff3b0' : '#ffb347', gravity: 4}));
      } else if (e.type === 'bottle') {
        play('glass', undefined, .02); const tint = GLASS[e.look % GLASS.length];
        burst(18, [e.x, e.y, e.z], i => ({y: e.y + (random() - .5) * BOTTLE.height * .8, vx: (random() - .5) * 3.2, vy: random() * 2.6 + .2, vz: (random() - .7) * 2.2, life: .8 + random() * .5, size: .014 + random() * .024, color: i % 4 ? tint : '#f1fff4', gravity: 8, flat: true}));
      } else if (e.type === 'land') {
        play('clunk', undefined, .05); burst(Math.round(4 + e.hard * 6), [e.x, .04, e.z], () => ({vx: (random() - .5) * 1.1, vy: .3 + random() * .9, vz: (random() - .5) * 1.1, life: .5 + random() * .4, size: .03 + random() * .04, color: '#e6c79c', gravity: 1.4, drag: 2.6, puff: true}));
      } else if (e.type === 'reload') play('reload', e.quick ? 1.8 : 1);
      else if (e.type === 'gatling') {unlockedAt = now; play('chime'); play('clunk', undefined, .02);}
      else if (e.type === 'lined') play(e.step === 'done' ? 'chime' : e.step === 0 ? 'ding' : e.step === -1 ? 'lose' : 'gunshot');
      else if (e.type === 'over') play(e.record ? 'win' : 'finish');
      else if (SOUND[e.type]) play(SOUND[e.type]);
    }
    lastEffect = Math.max(lastEffect, ...(s.effects || []).map(e => e.id), 0);
    if (!fresh) lastEffect = Math.max(0, ...(s.effects || []).map(e => e.id));
    lastGame = s.round + ':' + s.id;

    // Pieces in flight.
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

    // The shot: a streak from just below the screen to where it landed.
    const shotAge = latestShot && fresh ? time - latestShot.at : 10;
    const hot = !!latestShot?.tracer, trail = hot ? .09 : .06;
    tracer.visible = shotAge < trail && live; tracerMaterial.color.set(hot ? '#ff8a3c' : '#fff0c0');
    // While the three targets are shot, the foot of the screen shows how to hold the phone.
    if (tracer.visible) {
      muzzle.set(.34, -.42, -.9).applyMatrix4(camera.matrixWorld);
      target.set(latestShot.x, latestShot.y, latestShot.z);
      const span = target.clone().sub(muzzle);
      tracer.position.copy(muzzle).addScaledVector(span, .5); tracer.scale.set(1, span.length(), 1);
      tracer.quaternion.copy(turn.setFromUnitVectors(axis.set(0, 1, 0), span.normalize())); tracerMaterial.opacity = (hot ? .9 : .6) * (1 - shotAge / trail);
    }

    renderer.render(scene, camera);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, rw, rh, 0, 0, width, height);
    if (options.gameplayOnly) return;
    overlay(ctx, s, {width, height, time, now, aim, lining, live, shotAge});
  }

  function overlay(ctx, s, {width, height, time, now, lining, live, shotAge}) {
    const unit = field.h / 720, compact = width / height < 1.2;
    const on = s.mode === 'remote' && s.motion?.receiving;
    ctx.save();
    if (s.stage === 'over' || s.stage === 'paused') {ctx.fillStyle = '#1a0f0a3d'; ctx.fillRect(0, 0, width, height);}
    if (shotAge < .07 && live) {
      // The flash of the shot lights the lower edge of the screen for a moment.
      const [fx, fy] = onField(.62, 1.04), glow = ctx.createRadialGradient(fx, fy, 0, fx, fy, field.h * .5);
      glow.addColorStop(0, `rgba(255,226,160,${.5 * (1 - shotAge / .07)})`); glow.addColorStop(1, 'rgba(255,226,160,0)');
      ctx.fillStyle = glow; ctx.fillRect(0, 0, width, height);
    }

    // Points rise from what was hit.
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const e of s.effects || []) {
      const age = time - e.at;
      if (!['can', 'bottle', 'grab', 'weed', 'ouch'].includes(e.type) || age < 0 || age > .9 || !e.points) continue;
      const [x, y] = seen([e.x, (e.y ?? .6) + .32 + age * .7, e.z]);
      ctx.globalAlpha = clamp((.9 - age) / .3, 0, 1); ctx.font = `800 ${Math.round((e.n > 1 || e.type === 'ouch' ? 34 : 28) * unit)}px ${FONT}`;
      ctx.lineWidth = 5 * unit; ctx.strokeStyle = '#3a2418'; const words = e.n > 1 ? `×${e.n}  +${e.points}` : e.points > 0 ? `+${e.points}` : String(e.points);
      ctx.strokeText(words, x, y); ctx.fillStyle = e.type === 'ouch' ? '#ff9c8c' : e.n > 1 || e.type === 'grab' ? GOLD : PAPER; ctx.fillText(words, x, y);
    }
    ctx.globalAlpha = 1;

    // Lining the gun up: the targets one at a time, and how to hold the phone (hold-picture.mjs).
    if (lining && on) {
      const targets = lineupTargets(s);
      drawLineup(ctx, {field, width, height, compact, unit, now, stage: s.stage, stageAt, targets, names: targets.map(cornerName), side: s.hand === 'left' ? -1 : 1});
    }

    // The results: a star to shoot for the next round and the plate of the shot assist.
    if (s.stage === 'over') {
      const [sx, sy] = onField(MENU.star.u, MENU.star.v), sr = MENU.star.r * field.h, bob = Math.sin(now * 2.4) * 4 * unit;
      ctx.shadowColor = '#0009'; ctx.shadowBlur = 18 * unit; ctx.fillStyle = '#3a2418'; ctx.beginPath(); ctx.arc(sx, sy + bob, sr, 0, Math.PI * 2); ctx.fill(); ctx.shadowColor = 'transparent';
      ctx.strokeStyle = GOLD; ctx.lineWidth = 5 * unit; ctx.beginPath(); ctx.arc(sx, sy + bob, sr * .9, 0, Math.PI * 2); ctx.stroke();
      star(ctx, sx, sy + bob, sr * .62, GOLD);
      const [ax, ay] = onField(MENU.assist.u, MENU.assist.v), ar = MENU.assist.r * field.h;
      ctx.shadowColor = '#0009'; ctx.shadowBlur = 14 * unit; ctx.fillStyle = s.assist ? '#4f8a57' : '#7b5a48'; ctx.beginPath(); ctx.arc(ax, ay, ar, 0, Math.PI * 2); ctx.fill(); ctx.shadowColor = 'transparent';
      ctx.strokeStyle = PAPER; ctx.lineWidth = 3 * unit; ctx.beginPath(); ctx.arc(ax, ay, ar * .88, 0, Math.PI * 2); ctx.stroke();
      text(ctx, 'ASSIST', ax, ay - 11 * unit, 15 * unit, 800, PAPER, 'center'); text(ctx, s.assist ? 'ON' : 'OFF', ax, ay + 12 * unit, 24 * unit, 800, PAPER, 'center');
    }

    // The crosshair is always on the screen once the gun is live.
    if (live && !lining) {
      const gat = s.gun === 'gatling', heat = gat ? s.heat || 0 : 0;
      const [x, y] = cross, spread = 1 + clamp(1 - shotAge / .16, 0, 1) * (gat ? .2 : .55) + heat * .8, r = (gat ? 21 : 17) * unit * spread, reloading = s.stage === 'play' && s.reload > 0;
      for (const [color, lw] of [['#2b1a12', 6.5 * unit], [reloading ? '#f3c9a0' : PAPER, 2.8 * unit]]) {
        ctx.strokeStyle = color; ctx.lineWidth = lw; ctx.lineCap = 'round';
        ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {ctx.beginPath(); ctx.moveTo(x + dx * r * .62, y + dy * r * .62); ctx.lineTo(x + dx * r * 1.5, y + dy * r * 1.5); ctx.stroke();}
      }
      ctx.fillStyle = '#2b1a12'; ctx.beginPath(); ctx.arc(x, y, 4.2 * unit, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e2452f'; ctx.beginPath(); ctx.arc(x, y, 2.6 * unit, 0, Math.PI * 2); ctx.fill();
      if (reloading) {
        // The ring fills as the gun reloads.
        ctx.strokeStyle = GOLD; ctx.lineWidth = 4 * unit; ctx.beginPath();
        ctx.arc(x, y, r * 1.95, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * (1 - s.reload / (s.reloadTime || RULES.reload))); ctx.stroke();
      }
    }

    // The countdown.
    if (s.stage === 'countdown') {
      const n = Math.max(1, Math.ceil(s.count - 1e-9)), k = 1 - (s.count - Math.floor(s.count - 1e-9)), [x, y] = onField(.5, .44);
      ctx.globalAlpha = clamp((1 - k) / .25, 0, 1); ctx.font = `800 ${Math.round(190 * unit * (1.25 - ease(k * 3) * .25))}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round'; ctx.lineWidth = 16 * unit; ctx.strokeStyle = '#3a2418'; ctx.strokeText(n, x, y); ctx.fillStyle = PAPER; ctx.fillText(n, x, y); ctx.globalAlpha = 1;
      text(ctx, s.after === 'resume' ? 'Back in the round in' : 'Get ready', x, y - 130 * unit, 30 * unit, 800, PAPER, 'center');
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
    ctx.restore();

    // Panels. Landscape and portrait share readable type; the range keeps the full frame.
    ctx.save();
    const status = !s.connected ? 'RECONNECTING' : lining ? 'LINING UP' : s.stage === 'paused' ? 'PAUSED' : s.mode === 'gamepad' ? 'GAMEPAD' : s.mode === 'keyboard' ? 'KEYBOARD' : on ? 'MOTION ON' : 'TOUCH';
    const seconds = Math.ceil(s.clock - 1e-9), clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
    const help = lining ? 'CALIBRATE on your phone starts the three targets again.' : s.stage === 'over' ? 'Shoot the star to play again.' : s.stage === 'paused' ? 'Press START to go on.'
      : s.reload > 0 ? 'Reloading. A quick flick of the phone upward reloads at once.'
      : s.crate && s.stage === 'play' ? 'Shoot the crate at the bottom left: a gatling gun with 200 shots.'
      : s.gun === 'gatling' ? 'Hold FIRE. The rounds scatter more as the barrels heat up.' : s.mode === 'remote' ? 'Hit a can again in the air for more. Aim off? Aim at the middle and press CENTER.' : 'Hit a can again in the air for more.';
    const title = 'Shooter Demo';
    const tally = (x, y, label, value, size) => {text(ctx, label, x, y, 10, 800, '#e7c9a4'); text(ctx, value, x, y + 25, size, 800, PAPER);};
    // No motion yet: how to turn it on, and how to play without it.
    function noMotion(x, y, w) {
      panel(ctx, x, y, w, 232, '#fff8eafc', 18);
      text(ctx, 'Aim by pointing your phone', x + 22, y + 34, 21, 800);
      const ty = wrap(ctx, s.motion?.tilt === 'unavailable' ? 'This phone has no motion sensors here.' : s.motion?.tilt === 'denied' ? 'Allow motion in your browser, then tap MOTION on your phone.' : 'Tap MOTION on your phone and allow motion access.', x + 22, y + 78, w - 44, 18);
      wrap(ctx, 'Or drag the aim glass on your phone and press FIRE to start.', x + 22, ty + 12, w - 44, 16, MUTED);
    }
    function chambers(x, y, r) {
      if (s.gun === 'gatling') {
        // The gatling's belt: the rounds left of its 200, and a ring that runs down with them
        // (and fills again while it reloads).
        const left = s.reload > 0 ? 1 - s.reload / (s.reloadTime || RULES.gatling.reload) : s.ammo / RULES.gatling.shots;
        ctx.fillStyle = DARK; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#5a4034'; ctx.lineWidth = r * .16; ctx.beginPath(); ctx.arc(x, y, r * .8, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = s.reload > 0 ? '#e7c9a4' : '#e9b949'; ctx.lineCap = 'round'; ctx.beginPath(); ctx.arc(x, y, r * .8, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(left, 0, 1)); ctx.stroke(); ctx.lineCap = 'butt';
        text(ctx, s.reload > 0 ? '···' : s.ammo, x, y + r * .04, r * .56, 800, PAPER, 'center');
        return;
      }
      // The cylinder of the revolver: six chambers, the loaded ones brass.
      const spin = s.reload > 0 ? (1 - s.reload / (s.reloadTime || RULES.reload)) * Math.PI * 2 : 0;
      ctx.fillStyle = DARK; ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#e7c9a4'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(x, y, r - 3, 0, Math.PI * 2); ctx.stroke();
      for (let i = 0; i < RULES.shots; i++) {
        const a = -Math.PI / 2 + i * Math.PI / 3 + spin, loaded = s.reload > 0 ? false : i < s.ammo;
        ctx.fillStyle = loaded ? '#e9b949' : '#5a4034'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * .58, y + Math.sin(a) * r * .58, r * .2, 0, Math.PI * 2); ctx.fill();
        if (loaded) {ctx.fillStyle = '#b8862d'; ctx.beginPath(); ctx.arc(x + Math.cos(a) * r * .58, y + Math.sin(a) * r * .58, r * .08, 0, Math.PI * 2); ctx.fill();}
      }
      ctx.fillStyle = '#e7c9a4'; ctx.beginPath(); ctx.arc(x, y, r * .12, 0, Math.PI * 2); ctx.fill();
    }
    function results(x, y, w) {
      panel(ctx, x, y, w, 222, '#fff8eaf5', 18);
      text(ctx, 'Time!', x + w / 2, y + 36, 30, 800, INK, 'center');
      text(ctx, s.score, x + w / 2, y + 88, 62, 800, '#c8402f', 'center'); text(ctx, s.score > 0 && s.score >= s.best ? 'A NEW BEST' : `BEST ${s.best}`, x + w / 2, y + 132, 13, 800, MUTED, 'center');
      const rate = s.shots ? Math.round(s.hits / s.shots * 100) : 0;
      text(ctx, `${s.hits} of ${s.shots} shots hit (${rate}%)`, x + w / 2, y + 166, 16, 600, INK, 'center');
      text(ctx, s.streak > 1 ? `One can hit ${s.streak} times in a row` : 'Hit a can again in the air for more', x + w / 2, y + 192, 16, 600, INK, 'center');
    }
    if (compact) {
      ctx.scale(width / 390, height / 844);
      panel(ctx, 14, 14, 362, 54, DARK, 12); text(ctx, title, 28, 34, 19, 800, PAPER); text(ctx, status, 28, 54, 11, 700, '#e7c9a4');
      tally(196, 26, 'TIME', clock, 19); tally(262, 26, 'SCORE', s.score, 19); tally(326, 26, 'BEST', s.best, 19);
      // While the three targets are shot the foot of the screen belongs to the phone that points at them.
      if (!(lining && on)) {panel(ctx, 14, 744, lining ? 362 : 300, 82, DARK, 12); const below = wrap(ctx, s.action, 26, 765, lining ? 340 : 278, 15, GOLD, 800);
        if (!lining) {wrap(ctx, help, 26, Math.max(below - 2, 786), 278, 10, '#ecd9bf', 500); chambers(346, 785, 28);}}
      if (lining && !on) noMotion(24, 88, 342); else if (s.stage === 'over') results(24, 80, 342);
    } else {
      ctx.scale(width / 1280, height / 720);
      // While the gun is lined up the corners of the screen belong to the two targets.
      if (!lining) {
        panel(ctx, 28, 24, 236, 60, DARK, 14); text(ctx, title, 46, 46, 24, 800, PAPER); text(ctx, status, 47, 69, 11, 800, '#e7c9a4');
        panel(ctx, 962, 24, 290, 60, DARK, 14);
        tally(984, 38, 'TIME', clock, 24); tally(1078, 38, 'SCORE', s.score, 24); tally(1172, 38, 'BEST', s.best, 24);
        // The words, at the foot of the range.
        panel(ctx, 28, 640, 620, 56, DARK, 14); text(ctx, s.action, 46, 660, 20, 800, GOLD); text(ctx, help, 46, 682, 13, 500, '#ecd9bf');
        chambers(1206, 652, 40);
      }
      if (lining && !on) noMotion(460, 190, 360);
      else if (s.stage === 'over') {
        results(440, 104, 400);
        const [sx, sy] = [640, MENU.star.v * 720 + MENU.star.r * 720 + 24]; text(ctx, 'Shoot the star to play again', sx, sy, 17, 800, PAPER, 'center');
        text(ctx, 'Shot assist', MENU.assist.u * 1280, MENU.assist.v * 720 + MENU.assist.r * 720 + 22, 15, 800, PAPER, 'center');
      } else if (s.stage === 'paused') {panel(ctx, 490, 300, 300, 74, '#fff8eaf5', 16); text(ctx, 'Paused', 640, 337, 30, 800, INK, 'center');}
    }
    ctx.restore();
  }

  return {draw,
    stats: () => ({renderer: 'shooter-3d', calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, surface: [canvas.width, canvas.height], field: {...field}, crosshair: [...cross],
      cans: pool.can.filter(m => m.visible).length, bottles: pool.bottle.filter(m => m.visible).length, pieces: bits.length, tracer: tracer.visible, sounds: {...played}}),
    dispose() {for (const g of geometries) g.dispose(); for (const m of materials) m.dispose(); for (const t of textures) t.dispose(); bitMesh.dispose(); renderer.dispose();}};
}

// Drawn before a game exists, such as on a game card: the range with its first row of cans.
const PREVIEW = {id: 'shooter-demo', time: 0, round: 0, stage: 'play', mode: 'gamepad', connected: true, calibrated: true, motion: {tilt: 'off', receiving: false}, aim: [.56, .47], aimRate: [0, 0],
  ammo: 6, reload: 0, reloadTime: 1, score: 0, best: 0, shots: 0, hits: 0, streak: 0, clock: 60, assist: true, action: 'Shoot the cans off the fence.', effects: [],
  targets: RANGE.slots.map((x, slot) => ({id: slot + 1, type: slot === 3 ? 'bottle' : 'can', phase: 'rest', born: -1, slot, x, y: RANGE.plank.y + (slot === 3 ? BOTTLE.height : CAN.height) / 2, z: RANGE.plank.z, vx: 0, vy: 0, vz: 0, turn: 0, spin: 0, axis: [0, 0, 1], hits: 0, look: slot}))};
