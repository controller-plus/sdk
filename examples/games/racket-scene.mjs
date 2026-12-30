import * as T from '../../vendor/three/three.module.min.js';
import {GRIP_BASE, wristPosition, headPosition, startStage, SERVE_DELAY} from './racket-pose.mjs';
import {COURT, GRAVITY, LIT_POINTS, chainMultiplier} from './racket-assist.mjs';
import {renderGame} from './render.mjs';

const FONT = '"Avenir Next", "Trebuchet MS", sans-serif';
const INK = '#173c36', PAPER = '#fffdf2', MUTED = '#58736a';
const clamp = (n, a, b) => Math.max(a, Math.min(b, n));
function text(ctx, value, x, y, size = 18, weight = 600, color = INK) {
  ctx.fillStyle = color; ctx.font = `${weight} ${size}px ${FONT}`;
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.fillText(String(value), x, y);
}
function panel(ctx, x, y, w, h, fill = PAPER, r = 18) {
  ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
}
function wrap(ctx, value, x, y, width, size = 17, color = INK) {
  ctx.font = `600 ${size}px ${FONT}`;
  let line = '';
  for (const word of value.split(' ')) {
    if (line && ctx.measureText(line + ' ' + word).width > width) {text(ctx, line, x, y, size, 600, color); y += size * 1.45; line = word;}
    else line += (line ? ' ' : '') + word;
  }
  if (line) text(ctx, line, x, y, size, 600, color);
  return y + size * 1.45;
}
function drawGrip(ctx, x, y) {
  ctx.save(); ctx.translate(x, y); ctx.lineWidth = 3; ctx.strokeStyle = INK;
  // Strings above the phone make its long axis and the grip unambiguous.
  ctx.fillStyle = '#f5ead0'; ctx.beginPath(); ctx.ellipse(0, -65, 27, 35, 0, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
  ctx.save(); ctx.beginPath(); ctx.ellipse(0, -65, 24, 32, 0, 0, Math.PI * 2); ctx.clip();
  ctx.strokeStyle = '#8a9d83'; ctx.lineWidth = 1;
  for (let i = -90; i <= 90; i += 8) {ctx.beginPath();ctx.moveTo(-27,i);ctx.lineTo(27,i);ctx.stroke();ctx.beginPath();ctx.moveTo(i,-100);ctx.lineTo(i,-30);ctx.stroke();}
  ctx.restore();
  ctx.beginPath();ctx.moveTo(-15,-35);ctx.lineTo(-4,-12);ctx.moveTo(15,-35);ctx.lineTo(4,-12);ctx.stroke();
  panel(ctx, -23, -20, 46, 83, '#294a43', 9); panel(ctx, -18, -12, 36, 62, '#b8c6a2', 4);
  panel(ctx, -7, -17, 14, 3, '#fff3d8', 1); panel(ctx, -7, 55, 14, 3, '#fff3d8', 1);
  ctx.restore();
}

/**
 * The start of a rally, one instruction per screen: tap MOTION, hold the racket straight
 * (with a bar that fills as it straightens), then a countdown to the ball. Drawn in the
 * 1280x720 (wide) or 390x844 (compact) layout space.
 */
function drawStart(ctx, stage, s, compact) {
  const right = (s.hand?.hand || 'right') === 'right';
  const sideWord = stage.side === 'backhand' ? (right ? 'left' : 'right') : (right ? 'right' : 'left');
  if (stage.stage === 'serve') {
    const [x, y, w, h] = compact ? [24, 96, 342, 128] : [390, 110, 500, 132];
    panel(ctx, x, y, w, h, '#173c36f0', 18);
    const n = Math.max(1, Math.ceil(stage.in)), r = compact ? 24 : 36, cx = x + w - (compact ? 42 : 62), cy = compact ? y + 40 : y + h / 2;
    ctx.save(); ctx.lineWidth = compact ? 5 : 7; ctx.strokeStyle = '#fff4bf44'; ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); ctx.stroke();
    ctx.strokeStyle = '#ffe98a'; ctx.beginPath(); ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp(stage.in / SERVE_DELAY, 0, 1)); ctx.stroke();
    ctx.fillStyle = '#fffdf2'; ctx.font = `800 ${compact ? 24 : 34}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(String(n), cx, cy + 1); ctx.restore();
    text(ctx, 'BALL COMING', x + 24, y + 30, 13, 800, '#d8e5b8');
    text(ctx, `Meet it on your ${sideWord}`, x + 24, y + 64, compact ? 21 : 28, 800, '#fffdf2');
    const note = !s.motion?.receiving ? 'Swing as it reaches you.' : stage.first ? 'A slow one first. Just hold the racket in its way.' : `${stage.side === 'backhand' ? 'Backhand' : 'Forehand'} side. Move the racket there.`;
    if (compact) wrap(ctx, note, x + 24, y + 94, w - 48, 13, '#d1deb8'); else text(ctx, note, x + 24, y + 100, 16, 600, '#d1deb8');
    return;
  }
  if (stage.stage === 'touch') {
    // No motion on this phone, or it was refused: the glass and SWING play the whole game.
    const [x, y, w, h] = compact ? [24, 96, 342, stage.denied ? 214 : 146] : [370, 120, 540, stage.denied ? 214 : 150];
    panel(ctx, x, y, w, h, '#fffdf2f4', 20);
    text(ctx, 'Press SWING to start', x + 28, y + 48, compact ? 23 : 32, 800);
    const below = wrap(ctx, 'Drag the aim glass on your phone to aim.', x + 28, y + 94, w - 56, compact ? 16 : 19);
    if (stage.denied) wrap(ctx, 'To play with motion, allow it in your browser, then tap MOTION.', x + 28, below + 10, w - 56, compact ? 14 : 16, MUTED);
    return;
  }
  const step = stage.stage === 'motion' ? 1 : 2;
  const [x, y, w, h] = compact ? [24, 96, 342, step === 1 ? 226 : 300] : [370, 120, 540, step === 1 ? 212 : 330];
  panel(ctx, x, y, w, h, '#fffdf2f4', 20);
  text(ctx, `STEP ${step} OF 2`, x + 28, y + 34, 13, 800, MUTED);
  for (let i = 0; i < 2; i++) panel(ctx, x + w - 92 + i * 34, y + 28, 26, 8, i < step ? INK : '#c9d3bd', 4);
  if (stage.stage === 'motion') {
    text(ctx, stage.waiting ? 'Move your phone a little' : 'Tap MOTION on your phone', x + 28, y + 80, compact ? 21 : 32, 800);
    const below = wrap(ctx, stage.waiting ? 'Motion is on. The racket follows as soon as your phone moves.' : 'Your phone becomes the racket. Then the balls start.', x + 28, y + 124, w - 56, compact ? 16 : 19);
    wrap(ctx, 'No motion? Drag the aim glass and press SWING.', x + 28, below + 10, w - 56, compact ? 14 : 16, MUTED);
    return;
  }
  text(ctx, 'Hold the racket straight', x + 28, y + 80, compact ? 23 : 32, 800);
  const gx = x + 70, gy = y + 200;
  drawGrip(ctx, gx, gy);
  const tx = x + 140, tw = w - 168;
  wrap(ctx, 'Top up, screen to you. Face the TV.', tx, y + 130, tw, compact ? 16 : 19);
  wrap(ctx, 'The first ball comes when the bar is full.', tx, y + (compact ? 188 : 178), tw, compact ? 14 : 16, MUTED);
  const by = y + h - 50, bw = w - 56;
  panel(ctx, x + 28, by, bw, 18, '#dfe6d3', 9);
  if (stage.progress > 0) panel(ctx, x + 28, by, Math.max(18, bw * stage.progress), 18, stage.progress >= 1 ? '#3c8f5a' : '#e0a93a', 9);
  text(ctx, `${Math.round(stage.progress * 100)}% straight`, tx, by - 18, 14, 800, MUTED);
}

/** Local geometry, shaders and textures only. One WebGL surface per shared-screen canvas. */
/** The scene's name for it (createScene): draw(ctx, state, options), stats() and dispose(). */
export function createRenderer() {
  const {render, ...rest} = createRacketRenderer();
  return {...rest, draw(ctx, state, options) {if (state) render(ctx, state, options); else renderGame(ctx, null, options);}};
}
export function createRacketRenderer() {
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.15;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  const scene = new T.Scene(); scene.fog = new T.Fog('#c5dbcd', 28, 85);
  // The camera sits above the racket and looks a little down, so the wall and its targets are
  // always in clear view over the top of the strings.
  const camera = new T.PerspectiveCamera(46, 16 / 9, .1, 130);
  camera.position.set(0, 5, 10.8); camera.lookAt(0, 2.19, -8);
  const geometries = new Set(), materials = new Set(), textures = new Set();
  const geo = value => {geometries.add(value); return value;};
  const mat = (color, extra = {}) => {const m = new T.MeshStandardMaterial({color, roughness: .75, ...extra}); materials.add(m); return m;};
  const green = mat('#456d55'), white = mat('#fff6d7'), dark = mat('#263f3b');
  const sphere = geo(new T.SphereGeometry(1, 24, 14));
  const cube = geo(new T.BoxGeometry(1, 1, 1));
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
  // A luminous sky with a warm sun and a pale horizon; fog blends the distant hills into it.
  const skyMaterial = new T.ShaderMaterial({side: T.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'varying vec3 v;void main(){vec3 d=normalize(v);float h=clamp(d.y,0.,1.);vec3 c=mix(vec3(.83,.88,.76),vec3(.28,.61,.73),pow(h,.6));float s=pow(max(dot(d,normalize(vec3(-.5,.6,-.45))),0.),180.);c+=vec3(.6,.42,.2)*s;gl_FragColor=vec4(c,1.);}'});
  materials.add(skyMaterial); mesh(scene, geo(new T.SphereGeometry(110, 32, 16)), skyMaterial, [0, 0, 0], [1, 1, 1], false);
  scene.add(new T.HemisphereLight('#fff8d9', '#80987b', 2.25));
  const sun = new T.DirectionalLight('#fff0ce', 3.3); sun.position.set(-9, 19, 8); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); Object.assign(sun.shadow.camera, {left: -14, right: 14, top: 20, bottom: -15, near: 1, far: 50});
  sun.shadow.normalBias = .025; sun.shadow.bias = -.0004; sun.shadow.radius = 4; scene.add(sun);

  function courtTexture() {
    const c = document.createElement('canvas'); c.width = c.height = 512;
    const ctx = c.getContext('2d'); ctx.fillStyle = '#548c84'; ctx.fillRect(0, 0, 512, 512);
    let seed = 63;
    for (let i = 0; i < 17000; i++) {seed = (seed * 1664525 + 1013904223) >>> 0; const x = seed % 512; seed = (seed * 1664525 + 1013904223) >>> 0;
      ctx.fillStyle = i % 2 ? '#ffffff0b' : '#112f2b0c'; ctx.fillRect(x, seed % 512, 1, 1);}
    const t = new T.CanvasTexture(c); t.wrapS = t.wrapT = T.RepeatWrapping; t.repeat.set(9, 12); t.colorSpace = T.SRGBColorSpace; textures.add(t); return t;
  }
  const ground = mat('#cad4a5'); mesh(scene, geo(new T.PlaneGeometry(180, 180)), ground).rotation.x = -Math.PI / 2;
  const court = mat('#ffffff', {map: courtTexture(), roughness: .95});
  const floor = mesh(scene, geo(new T.PlaneGeometry(15, 30)), court, [0, .015, -3]); floor.rotation.x = -Math.PI / 2;
  const border = mat('#f3edd4');
  for (const x of [-4.5, 4.5]) box(scene, border, [x, .025, -3.2], [.055, .012, 21]);
  for (const z of [-12.5, -5.4, 7.3]) box(scene, border, [0, .026, z], [9, .013, .055]);
  box(scene, border, [0, .026, -9], [.05, .013, 7]);
  const wall = mat('#315e53'); box(scene, wall, [0, 2, -13.6], [15, 4, .38]);
  box(scene, white, [0, .92, -13.39], [14.7, .045, .012], false);
  box(scene, green, [0, 4.04, -13.6], [15.3, .12, .65]);
  // Three painted targets on the practice wall. The lit one glows; a hit flashes its ring.
  const wallFace = COURT.wall + .01;
  const targets = COURT.targets.map(([x, y]) => {
    const paint = new T.MeshBasicMaterial({color: '#c8dca7', transparent: true, opacity: .55}); materials.add(paint);
    const glow = new T.MeshBasicMaterial({color: '#ffd75e', transparent: true, opacity: 0, depthWrite: false}); materials.add(glow);
    const ring = mesh(scene, geo(new T.TorusGeometry(COURT.ring, .03, 6, 56)), paint, [x, y, wallFace], [1, 1, .2], false);
    mesh(scene, geo(new T.TorusGeometry(.2, .014, 5, 28)), paint, [x, y, wallFace], [1, 1, .2], false);
    const disc = mesh(scene, geo(new T.CircleGeometry(COURT.ring, 40)), glow, [x, y, wallFace - .004], [1, 1, 1], false);
    return {x, y, paint, glow, ring, disc};
  });
  // Where the strings are aimed, and where the last ball met the wall.
  const aimMaterial = new T.MeshBasicMaterial({color: '#fffdf2', transparent: true, opacity: .5, depthWrite: false}); materials.add(aimMaterial);
  const aimDot = mesh(scene, geo(new T.RingGeometry(.09, .15, 28)), aimMaterial, [0, 2.1, wallFace + .012], [1, 1, 1], false);
  const splashMaterial = new T.MeshBasicMaterial({color: '#fffdf2', transparent: true, opacity: 0, depthWrite: false}); materials.add(splashMaterial);
  const splash = mesh(scene, geo(new T.RingGeometry(.82, 1, 40)), splashMaterial, [0, 2.1, wallFace + .014], [1, 1, 1], false);
  // Slim wire fences keep the court open to the landscape.
  const wirePoints = [];
  for (const x of [-7.6, 7.6]) {
    for (let z = -14; z <= 12; z += 4) rod(scene, dark, [x, 0, z], [x, 3.6, z], .045);
    for (let y = .3; y < 3.6; y += .3) wirePoints.push(x,y,-14,x,y,12);
    for (let z = -14; z <= 12; z += .35) wirePoints.push(x,.15,z,x,3.6,z);
    rod(scene, dark, [x, 3.6, -14], [x, 3.6, 12], .035);
  }
  const wireMaterial = new T.LineBasicMaterial({color:'#456957',transparent:true,opacity:.65});materials.add(wireMaterial);
  scene.add(new T.LineSegments(geo(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(wirePoints,3))),wireMaterial));
  for (let i = 0; i < 19; i++) {
    const x = (i - 9) * 4.9, z = -22 - Math.sin(i * 4) * 4;
    const h = 4.4 + Math.sin(i * 7) * 1.5;
    rod(scene, mat('#7c7960'), [x, 0, z], [x, h, z], .14);
    const leaves = mat(i % 2 ? '#71936c' : '#58876d');
    mesh(scene, sphere, leaves, [x, h + .8, z], [1.75, 2.6, 1.65]);
    mesh(scene, sphere, leaves, [x - .9, h, z + .6], [1.3, 1.6, 1.2]);
  }
  for (let i = 0; i < 7; i++) mesh(scene, sphere, mat('#9eb79c'), [(i - 3) * 20, -2, -58 - i % 2 * 7], [18, 11 + i % 3 * 4, 15], false);
  // A wheeled ball feeder with a rounded cream housing and an orange launch tube.
  const machine = new T.Group(); machine.position.set(-.75, 0, -11.5); scene.add(machine);
  const cream = mat('#e9e6cf'), coral = mat('#ec7954', {roughness: .45});
  const shape = new T.Shape(); shape.moveTo(-.47, .2); shape.lineTo(.47, .2); shape.lineTo(.47, .82); shape.quadraticCurveTo(.47, 1.05, .23, 1.05); shape.lineTo(-.23, 1.05); shape.quadraticCurveTo(-.47, 1.05, -.47, .82); shape.closePath();
  mesh(machine, geo(new T.ExtrudeGeometry(shape, {depth: .7, bevelEnabled: true, bevelSegments: 3, steps: 1, bevelSize: .045, bevelThickness: .04})), cream, [0, 0, -.3]);
  const wheelGeo = geo(new T.CylinderGeometry(.18, .18, .12, 20));
  for (const x of [-.5, .5]) {const w = mesh(machine, wheelGeo, dark, [x, .18, 0]); w.rotation.z = Math.PI / 2;}
  rod(machine, coral, [0, .87, .34], [0, .94, .8], .16, 24);
  rod(machine, dark, [0, .94, .8], [0, .95, .81], .11, 24);
  const hopper = mesh(machine, geo(new T.CylinderGeometry(.5, .3, .32, 24, 1, true)), dark, [0, 1.12, .02]); hopper.material.side = T.DoubleSide;
  const ballMat = mat('#dcef53', {roughness: .9});
  for (let i = 0; i < 9; i++) mesh(machine, sphere, ballMat, [Math.cos(i * 2.4) * .29, 1.22 + i % 3 * .06, Math.sin(i * 2.4) * .29], [.09, .09, .09]);
  // Racket: graphite outer hoop, inset coral rim, woven strings, open throat and wrapped grip.
  const wrist = new T.Group(), racket = new T.Group();
  racket.position.y = GRIP_BASE; wrist.add(racket); scene.add(wrist);
  const graphite = mat('#253936', {metalness: .35, roughness: .3});
  const stringMat = new T.LineBasicMaterial({color: '#e9e2bc', transparent: true, opacity: .8}); materials.add(stringMat);
  const ellipse = (rx, ry, z = 0) => new T.CatmullRomCurve3(Array.from({length: 65}, (_, i) => {const a = i / 64 * Math.PI * 2; return new T.Vector3(Math.sin(a) * rx, 1.38 + Math.cos(a) * ry, z);}), true);
  mesh(racket, geo(new T.TubeGeometry(ellipse(.51, .66), 96, .042, 10, true)), graphite);
  mesh(racket, geo(new T.TubeGeometry(ellipse(.477, .626, .018), 96, .015, 6, true)), coral);
  const points = [];
  for (let x = -.43; x <= .44; x += .055) {const y = .60 * Math.sqrt(Math.max(0, 1 - (x / .46) ** 2)); points.push(x, 1.38-y, .015, x, 1.38+y, .015);}
  for (let y = -.55; y <= .56; y += .058) {const x = .46 * Math.sqrt(Math.max(0, 1 - (y / .60) ** 2)); points.push(-x, 1.38+y, .019, x, 1.38+y, .019);}
  const strings = new T.LineSegments(geo(new T.BufferGeometry().setAttribute('position', new T.Float32BufferAttribute(points, 3))), stringMat); racket.add(strings);
  rod(racket, graphite, [-.32, .84, 0], [-.07, .32, 0], .035); rod(racket, graphite, [.32, .84, 0], [.07, .32, 0], .035);
  rod(racket, coral, [-.25, .72, 0], [.25, .72, 0], .025);
  const gripMat = mat('#e6e3d4', {roughness: 1});
  rod(racket, gripMat, [0, -.43, 0], [0, .33, 0], .078, 16);
  for (let y = -.4; y < .32; y += .048) {const ring = mesh(racket, geo(new T.TorusGeometry(.079, .006, 5, 20)), mat('#929b87'), [0, y, 0]); ring.rotation.x = Math.PI / 2;}
  const butt = mesh(racket, geo(new T.CylinderGeometry(.1, .1, .065, 16)), coral, [0, -.44, 0]); butt.rotation.z = .04;
  // Racket only. A broad penumbra anchors the grip without a drawn body.
  const shadowCanvas=document.createElement('canvas');shadowCanvas.width=shadowCanvas.height=128;
  const shadowCtx=shadowCanvas.getContext('2d'),gradient=shadowCtx.createRadialGradient(64,64,5,64,64,62);
  gradient.addColorStop(0,'#193a3460');gradient.addColorStop(1,'#193a3400');shadowCtx.fillStyle=gradient;shadowCtx.fillRect(0,0,128,128);
  const shadowTexture=new T.CanvasTexture(shadowCanvas);textures.add(shadowTexture);
  const shadowMaterial=new T.MeshBasicMaterial({map:shadowTexture,transparent:true,depthWrite:false});materials.add(shadowMaterial);
  const racketShadow=mesh(scene,geo(new T.PlaneGeometry(3.4,2)),shadowMaterial,[0,.045,3],[1,1,1],false);racketShadow.rotation.x=-Math.PI/2;
  // One thin ring that closes on the meeting point in the last moment before the ball arrives.
  const ringMaterial=new T.MeshBasicMaterial({color:'#fff4bf',transparent:true,opacity:0,depthWrite:false});materials.add(ringMaterial);
  const cueRing=mesh(scene,geo(new T.TorusGeometry(.6,.011,6,72)),ringMaterial,[0,2.4,3.2],[1,1,1],false);
  const netMat=mat('#e6e4cb');
  rod(scene,dark,[-4.8,0,-2.6],[-4.8,1.12,-2.6],.035);rod(scene,dark,[4.8,0,-2.6],[4.8,1.12,-2.6],.035);
  rod(scene,netMat,[-4.8,1.0,-2.6],[4.8,1.0,-2.6],.027);
  const netPoints=[];
  for(let x=-4.5;x<=4.5;x+=.18)netPoints.push(x,.08,-2.6,x,.98,-2.6);
  for(let y=.1;y<1;y+=.15)netPoints.push(-4.5,y,-2.6,4.5,y,-2.6);
  const netWire=new T.LineBasicMaterial({color:'#d4ddbf',transparent:true,opacity:.38});materials.add(netWire);
  scene.add(new T.LineSegments(geo(new T.BufferGeometry().setAttribute('position',new T.Float32BufferAttribute(netPoints,3))),netWire));
  const ball = mesh(scene, sphere, ballMat, [0, 2, 0], [.13, .13, .13]);
  const seamMat = mat('#ffffd7');
  const seam = mesh(ball, geo(new T.TorusGeometry(.98, .018, 5, 32)), seamMat); seam.rotation.x = .7;
  const trailMaterial = new T.MeshBasicMaterial({color: '#f6faac', transparent: true, opacity: .35}); materials.add(trailMaterial);
  const trails = Array.from({length: 7}, () => mesh(scene, sphere, trailMaterial, [0, 0, 0], [.04, .04, .04], false));
  const sparkMaterial = new T.MeshBasicMaterial({color: '#f2f8b8'}); materials.add(sparkMaterial);
  const sparks = Array.from({length: 12}, () => mesh(scene, sphere, sparkMaterial, [0, 0, 0], [.025, .025, .025], false));
  let lastWidth = 0, lastHeight = 0, previousTime = null, previousSim = null, previousCenter = null, stateSim = null, stateAt = 0;
  const spin = new T.Quaternion(), axis = new T.Vector3();
  const displayAim = new T.Vector2(), displayPose = new T.Quaternion(), targetPose = new T.Quaternion();
  let viewport = {x:0,y:0,width:1280,height:720}, panelBounds = [];
  const project = point => {const p = new T.Vector3(...point).project(camera);return [viewport.x + (p.x + 1) * viewport.width / 2, (1 - p.y) * viewport.height / 2];};
  const modelPoint = p => project(racket.localToWorld(new T.Vector3(...p)).toArray());
  function render(ctx, s, options = {}) {
    const width = options.width || ctx.canvas.width, height = options.height || ctx.canvas.height;
    if (!width || !height) return;
    viewport = {x:0,y:0,width,height};
    panelBounds = [];
    // The court is drawn at no more than 1920 pixels wide and scaled up: a 4K canvas costs four
    // times the pixels for a difference nobody sees on a moving scene.
    const quality = Math.min(1, 1920 / width), renderWidth = Math.round(width * quality), renderHeight = Math.round(height * quality);
    if (lastWidth !== renderWidth || lastHeight !== renderHeight) {renderer.setSize(renderWidth, renderHeight, false); camera.aspect = width / height; camera.updateProjectionMatrix(); lastWidth = renderWidth; lastHeight = renderHeight;}
    const now = options.time ?? performance.now() / 1000;
    // The game steps less often than the screen refreshes. Carry the racket and the ball on
    // from the newest state by the time since it arrived, so they move on every frame.
    if (s.time !== stateSim) {stateSim = s.time; stateAt = now;}
    const ahead = s.paused || options.gameplayOnly ? 0 : clamp(now - stateAt, 0, .05);
    const snap = previousTime === null || previousCenter !== s.centerAt || s.time < previousSim || options.gameplayOnly;
    const blend = snap ? 1 : 1 - Math.exp(-clamp(now - previousTime, 0, .1) / .024);
    targetPose.fromArray(s.drawPose?.q || s.orientation);
    const omega = s.motion.receiving && s.drawPose?.omega, rate = omega ? Math.hypot(...omega) : 0;
    if (rate > 1e-4 && ahead) {axis.set(omega[0] / rate, omega[1] / rate, omega[2] / rate); spin.setFromAxisAngle(axis, Math.min(rate, 25) * ahead); targetPose.premultiply(spin);}
    if (snap || s.motion.receiving) displayPose.copy(targetPose); else displayPose.slerp(targetPose, blend);
    if (snap || s.motion.receiving) displayAim.set(...s.aim);
    else {displayAim.x += (s.aim[0] - displayAim.x) * blend; displayAim.y += (s.aim[1] - displayAim.y) * blend;}
    previousTime = now; previousSim = s.time; previousCenter = s.centerAt;
    // A key schedules a short stroke around arrival. Translation supplies that
    // animation while the strings keep the phone's actual face and tilt.
    const pendingKey=s.ball?.phase==='incoming' && s.arrival && s.lastSwing?.source==='button'
      && s.lastSwing.at>=s.arrival.at-.65 && s.lastSwing.at<=s.arrival.at+.2;
    const buttonAt=pendingKey?s.arrival.at:s.lastHit?.source==='button'?s.lastHit.at:null;
    const age=buttonAt===null?10:s.time+ahead-buttonAt;
    const push=age>-.16 && age<.18 ? -.65*Math.sin(age/(age<0?.16:.18)*Math.PI) : 0;
    const drift=s.motion.receiving && s.drawPose?.sceneVelocity || [0,0,0];
    const animated={...s,assistOffset:(s.assistOffset||[0,0,0]).map((v,i)=>v+(i===2?push:0)+clamp(drift[i]*ahead,-.4,.4))};
    wrist.position.set(...wristPosition(animated, [displayAim.x, displayAim.y]));
    wrist.quaternion.copy(displayPose);
    // The camera leans a little with the racket's reach. The wall stays almost still, so a
    // target does not slide away while it is being aimed at.
    const head = headPosition(s);
    camera.position.set(head.x*.35, 5 + (head.y-2.575)*.3, 10.8);
    camera.lookAt(head.x*.35,2.19+(head.y-2.575)*.3,-8);
    racketShadow.position.set(wrist.position.x,.045,wrist.position.z);
    shadowMaterial.opacity=clamp(1-wrist.position.y*.09,.3,.85);
    // The meeting ring stays out of the way until the last 0.7 s, then closes quietly.
    const remaining=s.arrival && s.ball?.phase==='incoming' ? s.arrival.remaining-ahead : null;
    cueRing.visible=remaining!==null && remaining<.7 && remaining>-.05;
    if(cueRing.visible){cueRing.position.set(...s.arrival.point);cueRing.scale.setScalar(1+clamp(remaining,0,.7)*1.1);ringMaterial.opacity=clamp((.7-remaining)/.35,0,1)*.5;ringMaterial.color.set(remaining<.25?'#f3f58c':'#fff4bf');}
    ball.visible = !!s.ball;
    if (s.ball) {
      const b = s.ball, t = b.phase === 'dead' ? 0 : ahead;
      let x = b.x + b.vx * t, y = Math.max(.1, b.y + b.vy * t - GRAVITY / 2 * t * t), z = b.z + b.vz * t;
      if (b.phase === 'outgoing' && z < COURT.wall) {x = b.x + b.vx * (COURT.wall - b.z) / b.vz; z = COURT.wall;}
      if (b.phase === 'incoming' && s.arrival && s.arrival.remaining - t < 0) [x, y, z] = s.arrival.point;
      ball.position.set(x, y, z); ball.rotation.set((s.time + ahead) * 7, (s.time + ahead) * 4, 0);
    }
    trails.forEach((m, i) => {const v = s.trail?.[s.trail.length - 1 - i * 2]; m.visible = !!v; if (v) {m.position.set(...v); m.scale.setScalar(.07 * (1 - i / 9));}});
    const hitAge = s.lastHit ? s.time + ahead - s.lastHit.at : 10, wallAge = s.wallHit ? s.time + ahead - s.wallHit.at : 10;
    const fault = s.outcome && s.time - s.outcome.at < 1.5 ? s.outcome.kind : null;
    stringMat.color.set(hitAge < .12 ? '#ffffff' : '#e9e2bc');
    stringMat.opacity = hitAge < .12 ? 1 : .8;
    sparks.forEach((m, i) => {m.visible = hitAge < .35; if (m.visible) {const a = i / 12 * Math.PI * 2; m.position.set(s.lastHit.x + Math.cos(a) * hitAge * 2, s.lastHit.y + Math.sin(a) * hitAge * 2, s.lastHit.z); m.scale.setScalar(.025 * (1 - hitAge / .35));}});
    // Targets: the lit one breathes, a struck one flashes.
    const pulse = .5 + .5 * Math.sin((s.time + ahead) * 4.2);
    targets.forEach((target, i) => {
      const lit = i === s.lit, struck = s.wallHit?.target === i && wallAge < .45 ? 1 - wallAge / .45 : 0;
      target.paint.color.set(struck ? '#ffffff' : lit ? '#ffd75e' : '#c8dca7');
      target.paint.opacity = lit || struck ? 1 : .5;
      target.glow.opacity = Math.max(lit ? .1 + pulse * .12 : 0, struck * .7);
      target.ring.scale.set(1 + struck * .12, 1 + struck * .12, .2);
    });
    aimDot.visible = !!s.ready && !s.aimFault && !s.paused && Array.isArray(s.aimPoint);
    if (aimDot.visible) {aimDot.position.set(s.aimPoint[0], s.aimPoint[1], wallFace + .012); aimMaterial.opacity = s.aimTarget === s.lit ? .85 : .45; aimMaterial.color.set(s.aimTarget === s.lit ? '#ffe98a' : '#fffdf2');}
    splash.visible = wallAge < .4;
    if (splash.visible) {splash.position.set(s.wallHit.x, s.wallHit.y, wallFace + .014); splash.scale.setScalar(.25 + wallAge * 2.6); splashMaterial.opacity = (1 - wallAge / .4) * .8; splashMaterial.color.set(s.wallHit.target >= 0 ? '#ffe98a' : '#fffdf2');}
    renderer.render(scene, camera);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, renderWidth, renderHeight, viewport.x, 0, viewport.width, height);
    if (options.gameplayOnly) return;
    // Landscape and portrait share readable type; the court keeps the full frame.
    ctx.save();
    const compact=width/height<1.2;
    const status=s.paused?'PAUSED':!s.ready?'GETTING READY':s.mode==='gamepad'?'GAMEPAD':s.mode==='keyboard'?'KEYBOARD':s.motion.receiving?'MOTION ON':'TOUCH';
    const shot=fault?fault==='MISS'&&s.outcome.side?`Missed: the ball came on your ${s.outcome.side}`:{NET:'Into the net',WIDE:'Wide',LONG:'Over the wall',MISS:'Missed'}[fault]
      :s.wallHit && wallAge<1.6 && s.wallHit.target>=0?`${s.wallHit.bull?'Bullseye':s.wallHit.lit?'Lit target':'Target'}${s.wallHit.chain>1?` · chain x${s.wallHit.chain}`:''}  +${s.wallHit.points}`
      :s.lastHit?`${s.lastHit.shot}  ·  power ${Math.round(s.lastHit.power*100)}%`:s.mode==='keyboard'?'Arrow keys aim. Space swings.':s.mode==='gamepad'?'Stick aims. A swings.':'Turn the racket to aim. Swing for power.';
    const start=fault?null:startStage(s),waiting=!!start;
    // The chain: lit targets in a row multiply; the help line names what the next one is worth.
    const next=LIT_POINTS*chainMultiplier((s.streak||0)+1),lost=fault&&s.outcome?.chain>=2?` Chain x${chainMultiplier(s.outcome.chain)} ended.`:'';
    const broke=!fault&&s.wallHit?.broken>=2&&wallAge<2.4;
    const help=s.paused?'Feed paused. Move the racket freely.':!s.ready?'The ball machine is waiting for your racket.'
      :fault==='NET'?'Keep the strings facing the wall.'+lost:fault==='WIDE'?'Turn the racket a little less.'+lost:fault==='LONG'?'Tip the racket forward a little.'+lost
      :fault==='MISS'&&s.outcome.side?'Your racket was on the other side. Move it to the ball.'+lost
      :fault?`A new ball is coming.${lost}`
      :broke?`Chain ended. Hit the lit target to start a new one.`
      :s.streak>0?`Chain x${chainMultiplier(s.streak)}. The lit target is worth +${next} now.`
      :'The dot on the wall is your aim. Lit targets in a row multiply.';
    const tally=(x,y,label,value,size)=>{text(ctx,label,x,y,10,800,'#b6cdb4');text(ctx,value,x,y+25,size,800,'#fffdf2');};
    if(compact){
      ctx.scale(width/390,height/844);
      panel(ctx,14,14,362,54,'#173c36e8',12);text(ctx,'Racket Demo',28,34,20,800,'#fffdf2');text(ctx,status,28,54,11,700,'#d8e5b8');
      tally(214,26,'RALLY',s.rally,20);tally(270,26,'SCORE',s.score,20);tally(332,26,'BEST',s.best,20);
      if(!waiting){panel(ctx,14,760,362,66,'#173c36ed',12);
      text(ctx,shot,26,783,18,800,'#fff4bf');text(ctx,help,26,808,11,500,'#d1deb8');}
      if(start)drawStart(ctx,start,s,true);
    }else{
      ctx.scale(width/1280,height/720);
      panel(ctx,28,24,236,60,'#173c36e8',14);text(ctx,'Racket Demo',46,46,24,800,'#fffdf2');text(ctx,status,47,69,11,800,'#d1deb8');
      panel(ctx,962,24,290,60,'#173c36e8',14);
      tally(984,38,'RALLY',s.rally,24);tally(1078,38,'SCORE',s.score,24);tally(1172,38,'BEST',s.best,24);
      if(!waiting){panel(ctx,28,640,620,56,'#173c36ef',14);
      text(ctx,shot,46,660,20,800,'#fff4bf');text(ctx,help,46,682,13,500,'#d1deb8');}
      if(start)drawStart(ctx,start,s,false);
      else if(s.offCentreSince!==null && s.time-s.offCentreSince>2.5){panel(ctx,400,105,480,42,'#173c36e8',12);text(ctx,'Face the TV, then press CENTER.',421,126,19,700,'#fff4bf');}
    }
    ctx.restore();
    ctx.save();
    ctx.textAlign='center';ctx.textBaseline='middle';
    // Points rise from where the ball met the wall; timing is named at the racket.
    if(s.wallHit && wallAge<.9 && s.wallHit.target>=0){
      const p=project([s.wallHit.x,s.wallHit.y+.9+wallAge*.8,COURT.wall]);
      ctx.globalAlpha=clamp((.9-wallAge)/.3,0,1);ctx.font=`800 ${Math.max(20,width/44)}px ${FONT}`;
      ctx.lineWidth=5;ctx.strokeStyle='#173c36';const word=`+${s.wallHit.points}`;ctx.strokeText(word,p[0],p[1]);ctx.fillStyle=s.wallHit.lit?'#ffe98a':'#fffdf2';ctx.fillText(word,p[0],p[1]);
    }
    // What the lit target is worth right now, over the target itself, once a chain is going.
    if(s.ready && s.streak>0 && !(s.wallHit && wallAge<.9)){
      const [tx,ty]=COURT.targets[s.lit],p=project([tx,ty+COURT.ring+.42,COURT.wall]);
      ctx.globalAlpha=1;ctx.font=`800 ${Math.max(16,width/60)}px ${FONT}`;
      ctx.lineWidth=5;ctx.strokeStyle='#173c36';ctx.strokeText(`+${next}`,p[0],p[1]);ctx.fillStyle='#ffe98a';ctx.fillText(`+${next}`,p[0],p[1]);
    }
    if(s.lastHit?.label && hitAge<.5 && !fault){
      const p=project([s.lastHit.x,s.lastHit.y,s.lastHit.z]);
      ctx.globalAlpha=clamp((.5-hitAge)/.2,0,1)*.9;ctx.font=`800 ${Math.max(15,width/70)}px ${FONT}`;ctx.fillStyle='#fffdf2';
      ctx.shadowColor='#173c36';ctx.shadowBlur=8;ctx.fillText(s.lastHit.label,clamp(p[0],80,width-80),clamp(p[1]-height*.13,height*.16,height*.8));
    }
    ctx.restore();
  }
  return {render, stats: () => ({calls: renderer.info.render.calls, triangles: renderer.info.render.triangles, contactFlash: stringMat.opacity === 1, viewport: {...viewport}, panels: panelBounds,
    surface:[canvas.width,canvas.height],camera:camera.position.toArray(),ball:ball.visible?ball.position.toArray():null,
    meetingRing:{visible:cueRing.visible,tube:cueRing.geometry.parameters.tube,opacity:ringMaterial.opacity},
    hand: {visible:false, forearm:false},
    racket: {wrist: project(wrist.position.toArray()), head: modelPoint([0,1.38,0]), top: modelPoint([0,2.04,0]), face: modelPoint([0,1.38,.6]),
      worldHand:wrist.position.toArray(),worldHead:racket.localToWorld(new T.Vector3(0,1.38,0)).toArray(),
      outline:Array.from({length:32},(_,i)=>modelPoint([Math.sin(i/16*Math.PI)*.56,1.38+Math.cos(i/16*Math.PI)*.71,0])),
      orientation: wrist.quaternion.toArray()}}), dispose() {for (const g of geometries) g.dispose(); for (const m of materials) m.dispose(); for (const t of textures) t.dispose(); renderer.dispose();}};
}
