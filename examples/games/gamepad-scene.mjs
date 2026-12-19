import * as T from '../../vendor/three/three.module.min.js';
import {COLOURS, ACTIONS, keyNames, triedCount, controlCount, GOALS, BALL, ARCH_NAMES, nextArch} from './gamepad-demo.mjs';

const FONT = '"Avenir Next", "Trebuchet MS", sans-serif';
const INK = '#29463e', MUTED = '#65796c', PAPER = '#fffdf4';
const TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function panel(ctx, x, y, w, h, color, r = 16) {
  ctx.fillStyle = color; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
}
function text(ctx, value, x, y, size = 16, weight = 600, color = INK, align = 'left', max) {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color;
  ctx.textAlign = align; ctx.textBaseline = 'middle';
  if (max) ctx.fillText(String(value), x, y, max); else ctx.fillText(String(value), x, y);
}
function circle(ctx, x, y, radius, fill, stroke, width = 1.5) {
  ctx.beginPath(); ctx.arc(x, y, radius, 0, TAU); ctx.fillStyle = fill; ctx.fill();
  if (stroke) {ctx.strokeStyle = stroke; ctx.lineWidth = width; ctx.stroke();}
}
function check(ctx, x, y, size, color) {
  ctx.strokeStyle = color; ctx.lineWidth = size * .22; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x - size * .45, y); ctx.lineTo(x - size * .1, y + size * .35); ctx.lineTo(x + size * .5, y - size * .4); ctx.stroke();
}

// --- The controller drawing on each player's card. ---------------------------------------
// Every control starts grey. Once tried it takes its colour and keeps it; while held it glows
// in the player's colour. Nothing is inferred from the character: these are the raw inputs.
const FACE = [[0, 'B', 236, 112, '#e2bd4c'], [1, 'A', 258, 91, '#e7806f'], [2, 'Y', 214, 91, '#6fb07f'], [3, 'X', 236, 70, '#6fa6cc']];
const UNTRIED = '#c2cabd', UNTRIED_TEXT = '#748170';
const shells = new Map();
// The shell and sockets never change, so each size is painted once.
function shell(scale) {
  const key = Math.round(scale * 100) / 100;
  if (shells.has(key)) return shells.get(key);
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(290 * scale); canvas.height = Math.ceil(160 * scale);
  const c = canvas.getContext('2d'); c.scale(scale, scale);
  const gradient = c.createLinearGradient(0, 38, 0, 150);
  gradient.addColorStop(0, '#f8f7ec'); gradient.addColorStop(.48, '#e0e2d6'); gradient.addColorStop(1, '#c3cdc1');
  const path = new Path2D();
  path.moveTo(42, 40); path.bezierCurveTo(14, 42, 9, 86, 10, 124);
  path.bezierCurveTo(10, 154, 37, 160, 57, 140); path.lineTo(80, 120);
  path.bezierCurveTo(112, 129, 172, 129, 204, 120); path.lineTo(227, 140);
  path.bezierCurveTo(247, 160, 274, 154, 274, 124); path.bezierCurveTo(275, 86, 270, 42, 242, 40); path.closePath();
  c.save(); c.shadowBlur = 10; c.shadowColor = '#233d3030'; c.shadowOffsetY = 5; c.fillStyle = gradient; c.fill(path); c.restore();
  c.strokeStyle = '#aebcad'; c.lineWidth = 1.5; c.stroke(path);
  circle(c, 60, 86, 24, '#b9c6b6'); circle(c, 60, 86, 19, '#5a6e60');
  circle(c, 180, 116, 24, '#b9c6b6'); circle(c, 180, 116, 19, '#5a6e60');
  circle(c, 104, 120, 27, '#cbd4c6');
  for (const [, , x, y] of FACE) circle(c, x, y + 2, 13, '#a6b5a7');
  panel(c, 96, 46, 92, 24, '#43574b', 6);
  shells.set(key, canvas);
  return canvas;
}
function fillFor(on, tried, own, lit) {
  return on ? lit : tried ? own : UNTRIED;
}
export function drawController(ctx, actor, x, y, scale = 1, time = 0) {
  if (actor.mode === 'keyboard') {drawKeyboard(ctx, actor, x, y, scale, time); return;}
  const pixels = Math.abs(ctx.getTransform?.().a || 1);
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
  ctx.drawImage(shell(scale * pixels), 0, 0, 290, 160);
  const b = actor.input.buttons, a = actor.input.axes, t = actor.tested, lit = COLOURS[actor.colour], soft = lit + 'a8';
  const invite = .55 + .45 * Math.sin(time * 4);
  const key = (index, label, xx, yy, w, h = 13) => {
    const on = b[index] > .02;
    panel(ctx, xx - w / 2, yy - h / 2, w, h, fillFor(on, t[index], soft, lit), 5);
    if (!t[index]) {ctx.strokeStyle = `rgba(110,128,108,${.35 + .4 * invite})`; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.roundRect(xx - w / 2, yy - h / 2, w, h, 5); ctx.stroke();}
    text(ctx, label, xx, yy + .5, 9, 800, on || t[index] ? '#fffdf4' : UNTRIED_TEXT, 'center');
  };
  // Triggers: how far each is pressed.
  for (const [i, xx, label] of [[6, 54, 'L2'], [7, 230, 'R2']]) {
    panel(ctx, xx - 31, 2, 62, 17, t[i] ? '#43534b' : '#9aa596', 7);
    if (b[i] > 0) panel(ctx, xx - 29, 4, 58 * b[i], 13, lit, 5);
    text(ctx, `${label} ${Math.round(b[i] * 100)}%`, xx, 11, 9, 800, '#fffdf4', 'center');
  }
  key(4, 'L', 54, 29, 62); key(5, 'R', 230, 29, 62);
  // The LCD shows the last thing this player did.
  const fresh = actor.noticeUntil > time;
  text(ctx, actor.paused ? 'PAUSED' : fresh ? actor.notice.toUpperCase() : actor.complete ? 'ALL WORKING' : 'TRY EVERY BUTTON', 142, 58.5, 8.5, 800, '#deebad', 'center', 86);
  key(8, 'SELECT', 120, 83, 36, 12); key(9, 'START', 164, 83, 36, 12);
  for (const [i, dx, dy, arrow] of [[12, 0, -15, '↑'], [13, 0, 15, '↓'], [14, -15, 0, '←'], [15, 15, 0, '→']]) key(i, arrow, 104 + dx, 120 + dy, 14, 14);
  for (const [i, label, xx, yy, own] of FACE) {
    const on = b[i] > .02;
    if (on) circle(ctx, xx, yy, 16, lit + '55');
    circle(ctx, xx, yy, 12, fillFor(on, t[i], own, lit), on ? '#fffdf4' : t[i] ? '#53695840' : `rgba(110,128,108,${.35 + .4 * invite})`, on ? 2.4 : 1.6);
    text(ctx, label, xx, yy, 12, 800, on || t[i] ? '#233e34' : UNTRIED_TEXT, 'center');
  }
  for (const [axis, click, xx, yy, label] of [[0, 10, 60, 86, 'L3'], [2, 11, 180, 116, 'R3']]) {
    const moved = t[16 + axis] || t[17 + axis], pressed = b[click] > .02, pushed = Math.hypot(a[axis], a[axis + 1]) > .12;
    if (!moved) {ctx.strokeStyle = `rgba(150,170,148,${.4 + .5 * invite})`; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(xx, yy, 24, 0, TAU); ctx.stroke();}
    const kx = xx + a[axis] * 10, ky = yy + a[axis + 1] * 10;
    circle(ctx, kx, ky, 13.5, pressed ? lit : pushed ? soft : moved ? '#8fa392' : UNTRIED, pressed ? '#fffdf4' : t[click] ? lit : '#d0dac9', t[click] ? 2.6 : 1.5);
    text(ctx, label, kx, ky, 8, 800, pressed ? INK : '#fffdf4', 'center');
  }
  ctx.restore();
}

function drawKeyboard(ctx, actor, x, y, scale = 1, time = 0) {
  ctx.save(); ctx.translate(x, y); ctx.scale(scale, scale);
  const b = actor.input.buttons, t = actor.tested, lit = COLOURS[actor.colour], keys = keyNames(actor), invite = .55 + .45 * Math.sin(time * 4);
  const key = (index, label, xx, yy, w = 42) => {
    const on = b[index] > .02;
    panel(ctx, xx, yy + 3, w, 25, '#a5b5a5', 5);
    panel(ctx, xx, yy, w, 25, on ? lit : t[index] ? '#e2e8da' : UNTRIED, 5);
    if (!t[index]) {ctx.strokeStyle = `rgba(110,128,108,${.35 + .4 * invite})`; ctx.lineWidth = 1.4; ctx.beginPath(); ctx.roundRect(xx, yy, w, 25, 5); ctx.stroke();}
    text(ctx, label, xx + w / 2, yy + 12, 11, 800, on || t[index] ? INK : UNTRIED_TEXT, 'center');
  };
  panel(ctx, 3, 3, 278, 147, '#d3dccd', 12);
  key(6, 'Q', 16, 14); key(7, 'E', 65, 14);
  text(ctx, 'Jets', 119, 27, 11, 650, MUTED);
  key(12, '↑', 54, 58, 28); key(14, '←', 20, 89, 28);
  key(13, '↓', 54, 89, 28); key(15, '→', 88, 89, 28);
  for (const [i, action] of ACTIONS.entries()) {
    const xx = 130 + i % 2 * 72, yy = 52 + Math.floor(i / 2) * 38;
    key(i, keys.face[i], xx, yy, 63); text(ctx, action, xx + 31, yy + 31, 8.5, 650, MUTED, 'center');
  }
  text(ctx, 'Arrows / WASD', 65, 132, 10, 650, MUTED, 'center');
  key(8, keys.home, 177, 13, 28); key(9, keys.pause, 213, 13, 55);
  ctx.restore();
}

// Card sizes by player count, in 1280 x 720 units.
function cardLayout(n) {
  const w = n === 1 ? 400 : n === 2 ? 360 : 296, h = Math.round(w * .62), gap = 16;
  const total = n * w + (n - 1) * gap, left = (1280 - total) / 2;
  return Array.from({length: n}, (_, i) => ({x: left + i * (w + gap), y: 720 - h - 14, w, h}));
}
function drawCard(ctx, p, box, time) {
  const {x, y, w, h} = box, scale = (w - 24) / 290, total = controlCount(p), tried = triedCount(p), done = tried >= total;
  ctx.save();
  ctx.shadowColor = 'rgba(30,60,50,.22)'; ctx.shadowBlur = 0; ctx.shadowOffsetY = 4;
  panel(ctx, x, y, w, h, 'rgba(255,253,244,.94)', 18);
  ctx.restore();
  panel(ctx, x + 14, y + 12, 6, 20, COLOURS[p.colour], 3);
  text(ctx, p.name, x + 28, y + 22, 16, 800, INK, 'left', w * .42);
  const status = p.preview ? 'Scan the QR to play' : p.retired ? 'Left the game' : !p.connected ? 'Reconnect to play' : p.paused ? `Paused · ${keyNames(p).pause} to play` : '';
  if (status) text(ctx, status, x + w - 16, y + 22, 12, 700, MUTED, 'right', w * .5);
  else if (done) {
    const pop = p.completeAt != null ? clamp((time - p.completeAt) * 4, 0, 1) : 1;
    panel(ctx, x + w - 136, y + 10, 122, 25, '#4f9a72', 12);
    check(ctx, x + w - 118, y + 22.5, 12 * pop, '#ffffff');
    text(ctx, `All ${total} work`, x + w - 66, y + 23, 12.5, 800, '#ffffff', 'center');
  } else {
    text(ctx, `${tried}/${total}`, x + w - 16, y + 21, 17, 800, INK, 'right');
    text(ctx, 'tried', x + w - 16 - ctx.measureText(`${tried}/${total}`).width - 6, y + 22, 12, 650, MUTED, 'right');
  }
  drawController(ctx, p, x + 12, y + 40, scale, time);
  // Pressing a stick is the one control a touch screen hides: once most others are lit and
  // L3 or R3 is still grey, say how.
  if (p.mode !== 'keyboard' && !done && tried >= total - 4 && !(p.tested[10] && p.tested[11]) && p.connected && !p.paused) {
    const tip = 'Touch sticks: tap the centre to press them';
    ctx.font = `750 13px ${FONT}`; const tw = Math.min(w - 20, ctx.measureText(tip).width + 28);
    panel(ctx, x + w / 2 - tw / 2, y - 30, tw, 24, COLOURS[p.colour], 12);
    text(ctx, tip, x + w / 2, y - 17.5, 13, 750, '#ffffff', 'center', tw - 16);
  }
  // Progress along the bottom, and goals.
  const bar = w - 28, by = y + h - 13;
  panel(ctx, x + 14, by, bar, 6, '#dfe4d6', 3);
  panel(ctx, x + 14, by, Math.max(6, bar * tried / total), 6, done ? '#4f9a72' : COLOURS[p.colour], 3);
  if (p.score) text(ctx, `${p.score} goal${p.score === 1 ? '' : 's'}`, x + w - 16, by - 11, 11, 800, INK, 'right');
}

export function createRenderer({sound, maxPixels = 1920 * 1080} = {}) {
  maxPixels = Math.min(maxPixels, 1440 * 810);
  const surface = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas: surface, antialias: true, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.12;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = T.PCFSoftShadowMap;
  const world = new T.Scene(); world.background = new T.Color('#cce6df'); world.fog = new T.Fog('#cce6df', 30, 80);
  const camera = new T.OrthographicCamera(-14, 14, 6, -6, .1, 150);
  camera.position.set(0, 15, 21); camera.lookAt(0, .3, 0);
  world.add(new T.HemisphereLight('#fff5db', '#88a99a', 2.7));
  const sun = new T.DirectionalLight('#fff0cb', 3.2); sun.position.set(-12, 20, 10); sun.castShadow = true;
  sun.shadow.mapSize.set(1024, 1024); sun.shadow.bias = -.0004; sun.shadow.normalBias = .035;
  Object.assign(sun.shadow.camera, {left: -11, right: 11, top: 9, bottom: -9, near: 1, far: 60});
  world.add(sun);
  const geometries = new Set(), materials = new Set(), textures = new Set(), cache = new Map();
  const geo = g => {geometries.add(g); return g;};
  const mat = (color, extra = {}) => {
    const key = color + JSON.stringify(extra);
    if (!cache.has(key)) {const m = new T.MeshStandardMaterial({color, roughness: .76, ...extra}); materials.add(m); cache.set(key, m);}
    return cache.get(key);
  };
  const sphere = geo(new T.SphereGeometry(1, 16, 12)), cylinder = geo(new T.CylinderGeometry(1, 1, 1, 24));
  const fixed = new T.Group(); world.add(fixed);
  function mesh(parent, geometry, material, x, y, z, sx = 1, sy = sx, sz = sx, cast = true) {
    const m = new T.Mesh(geometry, typeof material === 'string' ? mat(material) : material);
    m.position.set(x, y, z); m.scale.set(sx, sy, sz); m.castShadow = cast; m.receiveShadow = true; parent.add(m); return m;
  }
  const orb = (parent, color, x, y, z, sx, sy = sx, sz = sx, cast = true) => mesh(parent, sphere, color, x, y, z, sx, sy, sz, cast);
  // A sky dome, distant hills and drifting cloud shapes all ship with the module.
  const skyMaterial = new T.ShaderMaterial({side: T.BackSide, depthWrite: false,
    vertexShader: 'varying vec3 v;void main(){v=position;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: 'varying vec3 v;void main(){float h=smoothstep(-10.0,65.0,v.y);gl_FragColor=vec4(mix(vec3(.86,.93,.85),vec3(.58,.79,.85),h),1.0);}',
  }); materials.add(skyMaterial); mesh(world, geo(new T.SphereGeometry(100, 24, 16)), skyMaterial, 0, 0, 0, 1, 1, 1, false);
  const sea = mat('#91c8bf', {roughness: .48}); mesh(fixed, cylinder, sea, 0, -1.35, 0, 70, .4, 70, false);
  for (let i = 0; i < 9; i++) orb(fixed, i % 2 ? '#a6c8ad' : '#a0c1a5', -42 + i * 11, -1.5, -27 - i % 3 * 6, 8, 3 + i % 4, 6, false);
  for (let i = 0; i < 7; i++) {
    const cloud = new T.Group(); cloud.position.set(-23 + i * 8, 6 + i % 3, -14 - i % 2 * 10); fixed.add(cloud);
    for (let j = 0; j < 4; j++) orb(cloud, '#fff9e9', j * .8, Math.sin(j) * .3, 0, 1.1, .5 + j % 2 * .3, .7, false);
  }
  // Speckled clay and grass keep the ground tactile at both TV resolutions.
  const textureCanvas = document.createElement('canvas'); textureCanvas.width = textureCanvas.height = 256;
  const tc = textureCanvas.getContext('2d'); tc.fillStyle = '#e5e4bd'; tc.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 1600; i++) {
    tc.fillStyle = i % 2 ? '#aeb49325' : '#fff9db55'; tc.fillRect((i * 73.7) % 256, (i * 137.3) % 256, 1.2, 1.2);
  }
  const texture = new T.CanvasTexture(textureCanvas); texture.colorSpace = T.SRGBColorSpace; texture.wrapS = texture.wrapT = T.RepeatWrapping; texture.repeat.set(5, 5); textures.add(texture);
  mesh(fixed, cylinder, '#d0ae79', 0, -.7, 0, 9.7, .7, 7.4);
  mesh(fixed, geo(new T.CylinderGeometry(1, 1.03, 1, 96)), '#9cb99a', 0, -.28, 0, 9.5, .38, 7.2);
  const soil = mat('#fff4d5', {map: texture}); mesh(fixed, geo(new T.CylinderGeometry(1, 1, 1, 96)), soil, 0, -.065, 0, 8.7, .09, 6.5);
  const path = mesh(fixed, geo(new T.TorusGeometry(6.5, .32, 8, 96)), '#f0c89a', 0, .005, 0, 1, .73, .12, false); path.rotation.x = -Math.PI / 2;
  const middle = mesh(fixed, geo(new T.CircleGeometry(2.4, 64)), '#c6d9be', 0, -.01, 0, 1, .77, 1, false); middle.rotation.x = -Math.PI / 2;
  const rim = mesh(fixed, geo(new T.TorusGeometry(2.45, .045, 6, 64)), '#f7f3d4', 0, .005, 0, 1, .77, 1, false); rim.rotation.x = -Math.PI / 2;
  // The three arches are the goals: posts, an arch, a flag and a line on the ground between the
  // posts. Each arch has its own paint, so the one the arch run wants next can glow.
  const archPaint = [];
  for (const [goal, color] of [[GOALS[0], '#ed9a78'], [GOALS[1], '#5fb0a0'], [GOALS[2], '#e3b54f']]) {
    const paint = new T.MeshStandardMaterial({color, roughness: .76, emissive: color, emissiveIntensity: 0}); materials.add(paint); archPaint.push(paint);
    mesh(fixed, geo(new T.TorusGeometry(1.1, .19, 10, 40, Math.PI)), paint, goal.x, .42, goal.z);
    for (const side of [-1, 1]) mesh(fixed, cylinder, paint, goal.x + side * 1.1, .23, goal.z, .19, .46, .19);
    mesh(fixed, cylinder, '#f8f4e2', goal.x, .012, goal.z, 1.0, .02, .09, false).scale.set(goal.half, .02, .07);
    mesh(fixed, cylinder, '#7d6a55', goal.x, 1.95, goal.z, .035, .9, .035);
    const flag = mesh(fixed, geo(new T.ConeGeometry(.28, .62, 3)), color, goal.x + .3, 2.22, goal.z, 1, 1, .25); flag.rotation.z = -Math.PI / 2;
  }
  const archRing = mesh(world, geo(new T.RingGeometry(1.35, 1.7, 48)), new T.MeshBasicMaterial({color: '#ffc93c', transparent: true, opacity: .9, depthWrite: false}), 0, .03, 0, 1, 1, 1, false);
  archRing.rotation.x = -Math.PI / 2; materials.add(archRing.material); archRing.visible = false;
  // Trees stand at the back and the far sides, so they never hide a player in front of them.
  for (const [i, x, z] of [[0, -8.4, -.9], [1, 8.3, -.6], [2, -4.6, -5.6], [3, 4, -5.9], [4, -7.6, -3.6]]) {
    mesh(fixed, cylinder, '#b18a61', x, .67, z, .13, 1.4, .13);
    for (let k = 0; k < 3; k++) orb(fixed, ['#739e79', '#8caf7d', '#689b83'][(i + k) % 3], x + (k - 1) * .42, 1.7 + (k === 1 ? .55 : 0), z, .7, 1, .7);
  }
  for (let i = 0; i < 20; i++) {
    const angle = i / 20 * TAU, x = Math.cos(angle) * 8.85, z = Math.sin(angle) * 6.6;
    orb(fixed, ['#88ad82', '#a8c08c', '#91b69a'][i % 3], x, .18, z, .4, .27, .4);
  }
  const flowerGeo = geo(new T.SphereGeometry(1, 6, 4)), flowerMat = mat('#fff6c7');
  const flowers = new T.InstancedMesh(flowerGeo, flowerMat, 100), dummy = new T.Object3D();
  for (let i = 0; i < 100; i++) {
    const a = i * 2.399, r = 8.9 + (i % 6) * .065;
    dummy.position.set(Math.cos(a) * r, .06, Math.sin(a) * r * .74); dummy.scale.set(.035, .06, .035); dummy.updateMatrix(); flowers.setMatrixAt(i, dummy.matrix);
  }
  fixed.add(flowers);
  // Batch the fixed meshes by material so the playground stays light on a shared TV.
  const groups = new Map();
  for (const child of [...fixed.children].filter(c => c.isMesh && !c.isInstancedMesh)) {
    child.updateMatrix(); const key = child.material.uuid + child.castShadow;
    if (!groups.has(key)) groups.set(key, {material: child.material, cast: child.castShadow, parts: []});
    const indexed = child.geometry.clone().applyMatrix4(child.matrix), part = indexed.index ? indexed.toNonIndexed() : indexed;
    if (part !== indexed) indexed.dispose(); groups.get(key).parts.push(part); fixed.remove(child);
  }
  for (const group of groups.values()) {
    const merged = geo(new T.BufferGeometry());
    for (const name of ['position', 'normal', 'uv']) {
      const source = group.parts.filter(g => g.attributes[name]); if (source.length !== group.parts.length) continue;
      const buffer = new Float32Array(source.reduce((sum, g) => sum + g.attributes[name].array.length, 0)); let offset = 0;
      for (const g of source) {buffer.set(g.attributes[name].array, offset); offset += g.attributes[name].array.length;}
      merged.setAttribute(name, new T.BufferAttribute(buffer, name === 'uv' ? 2 : 3));
    }
    group.parts.forEach(g => g.dispose()); mesh(fixed, merged, group.material, 0, 0, 0, 1, 1, 1, group.cast);
  }
  fixed.traverse(o => {if (o.isMesh || o.isInstancedMesh) {o.matrixAutoUpdate = false; o.updateMatrix();}});
  // The beach ball: six coloured segments painted once.
  const ballCanvas = document.createElement('canvas'); ballCanvas.width = 256; ballCanvas.height = 128;
  const bc = ballCanvas.getContext('2d');
  ['#f2685a', '#fff7e6', '#f3c443', '#fff7e6', '#4fa9c9', '#fff7e6'].forEach((c, i) => {bc.fillStyle = c; bc.fillRect(i * 256 / 6, 0, 256 / 6 + 1, 128);});
  bc.fillStyle = '#fff7e6'; bc.fillRect(0, 0, 256, 10); bc.fillRect(0, 118, 256, 10);
  const ballTexture = new T.CanvasTexture(ballCanvas); ballTexture.colorSpace = T.SRGBColorSpace; textures.add(ballTexture);
  const ball = mesh(world, geo(new T.SphereGeometry(BALL.radius, 28, 18)), new T.MeshStandardMaterial({map: ballTexture, roughness: .38}), 0, BALL.radius, 0);
  materials.add(ball.material);
  const ballShadow = mesh(world, geo(new T.CircleGeometry(.6, 24)), new T.MeshBasicMaterial({color: '#3d5a4c', transparent: true, opacity: .22, depthWrite: false}), 0, .02, 0, 1, 1, 1, false);
  ballShadow.rotation.x = -Math.PI / 2; materials.add(ballShadow.material);
  const ballLast = new T.Vector3(), rollAxis = new T.Vector3(), rollTurn = new T.Quaternion(), up = new T.Vector3(0, 1, 0);
  let ballKnown = false;
  // Characters.
  const actors = new Map(), ringGeo = geo(new T.TorusGeometry(.65, .028, 6, 32)), flameGeo = geo(new T.ConeGeometry(.17, 1, 14, 1, true));
  flameGeo.rotateX(Math.PI); flameGeo.translate(0, -.5, 0);
  const flameMats = ['#7fd1dc', '#f3a27f'].map(color => {const m = new T.MeshBasicMaterial({color, transparent: true, opacity: .85, depthWrite: false}); materials.add(m); return m;});
  const actorFor = id => {
    if (actors.has(id)) return actors.get(id);
    const root = new T.Group(), body = new T.Group(); root.add(body); world.add(root);
    const coat = new T.MeshStandardMaterial({color: COLOURS[0], roughness: .56}); materials.add(coat);
    orb(body, coat, 0, .67, 0, .5, .65, .42);
    orb(body, '#fff0ce', 0, .52, .355, .29, .3, .095);
    const eyes = new T.Group(); body.add(eyes);
    for (const side of [-1, 1]) {
      orb(eyes, '#fffdf0', side * .17, .95, .345, .14, .18, .075);
      orb(eyes, '#293e36', side * .17, .94, .407, .065, .085, .03, false);
      orb(eyes, '#fffef5', side * .15, .975, .433, .021, .025, .009, false);
      orb(body, '#f7bb90', side * .32, .76, .35, .085, .045, .025, false);
      orb(body, '#e7b65c', side * .23, .1, .11, .19, .1, .27);
    }
    orb(body, '#e8bb60', 0, .8, .435, .105, .07, .095);
    const ears = [-1, 1].map(side => {const ear = orb(body, coat, side * .27, 1.3, -.02, .14, .32, .13); ear.rotation.z = -side * .3; return ear;});
    const arms = [-1, 1].map(side => {const arm = orb(body, coat, side * .5, .6, 0, .12, .27, .13); arm.rotation.z = side * .3; return arm;});
    const ring = mesh(root, ringGeo, coat, 0, .022, 0, 1, 1, 1, false); ring.rotation.x = -Math.PI / 2;
    const aim = mesh(world, geo(new T.ConeGeometry(.17, .46, 12)), '#4d968a', 0, .12, 0, 1, 1, 1, false); aim.rotation.x = Math.PI / 2;
    const jets = [-1, 1].map((side, i) => {const flame = mesh(body, flameGeo, flameMats[i], side * .3, .12, -.18, 1, 1, 1, false); flame.visible = false; return flame;});
    const value = {root, body, coat, eyes, ears, arms, ring, aim, jets, spin: null}; actors.set(id, value); return value;
  };
  // Effects are pure functions of their age, drawn with two instanced meshes.
  const particles = new T.InstancedMesh(geo(new T.OctahedronGeometry(.07)), mat('#ffffff', {roughness: .5}), 320);
  particles.instanceMatrix.setUsage(T.DynamicDrawUsage); particles.count = 0; world.add(particles);
  const palette = [...COLOURS, '#ffffff', '#fff1a8'].map(c => new T.Color(c));
  particles.setColorAt(0, palette[0]);
  const bubbles = new T.InstancedMesh(sphere, mat('#c4e8df', {transparent: true, opacity: .48, roughness: .18, metalness: .18}), 120);
  bubbles.instanceMatrix.setUsage(T.DynamicDrawUsage); bubbles.count = 0; world.add(bubbles);
  const projectVector = new T.Vector3(), forward = new T.Vector3();
  let lastEffect = 0, lastGame = null, lastPoseTime = null;
  const tried = new Map();
  const stats = {triangles: 0, calls: 0};
  // Drawn before the first state arrives, such as on a game card.
  const preview = [{id: 'preview', preview: true, name: 'You', colour: 0, x: 0, z: 1.4, y: 0, heading: 0, spin: 0, moving: 0, wave: 0, squish: 0, aim: 0, aimX: 0, aimY: 0, input: {axes: [0, 0, 0, 0], buttons: Array(16).fill(0)}, tested: Array(20).fill(false), score: 0, notice: '', noticeUntil: 0}];
  const SOUNDS = {dash: 'whoosh', double: 'blip', colour: 'flip', confetti: 'swish', kick: 'bump', bonk: 'hit', boing: 'tennisBounce', goal: 'win', complete: 'chime', ball: 'ding', home: 'click'};
  function draw(ctx, s, options = {}) {
    const w = options.width || ctx.canvas.width, h = options.height || ctx.canvas.height;
    const gameplayOnly = !!options.gameplayOnly;
    const limit = Math.min(1, Math.sqrt(maxPixels / (w * h)));
    const rw = Math.round(w * limit), rh = Math.round(h * limit);
    if (surface.width !== rw || surface.height !== rh) renderer.setSize(rw, rh, false);
    // The island sits in the upper part of the frame; the cards float over the sea below it.
    const aspect = w / h, range = gameplayOnly ? 16.2 : 17, above = gameplayOnly ? .5 : .355;
    camera.left = -range / 2 * aspect; camera.right = range / 2 * aspect; camera.top = range * above; camera.bottom = -range * (1 - above);
    camera.updateProjectionMatrix();
    const time = Number.isFinite(s?.time) ? s.time : options.time || 0;
    const poseDt = Math.max(0, time - (lastPoseTime ?? time)), snapPose = lastPoseTime === null || time < lastPoseTime;
    lastPoseTime = time;
    const list = s?.actors || preview, visible = new Set();
    for (const p of list) {
      if (p.retired) continue;
      visible.add(p.id); const a = actorFor(p.id), wave = p.wave > 0 ? Math.sin(p.wave * 22) : 0;
      a.root.visible = true; a.root.position.set(p.x, p.y, p.z);
      // Snapshot interpolation treats spin as a number. Animate its bounded angle
      // from the game clock so crossing a full turn cannot briefly run backwards.
      const freshPose = snapPose || a.spin === null;
      if (freshPose) a.spin = Math.atan2(Math.sin(p.spin), Math.cos(p.spin));
      if (!freshPose && !p.paused && p.connected !== false) {
        if (p.input.buttons[4] > .5) a.spin = Math.atan2(Math.sin(a.spin + poseDt * 10), Math.cos(a.spin + poseDt * 10));
        else a.spin = Math.sign(a.spin) * Math.max(0, Math.abs(a.spin) - poseDt * Math.PI / .25);
      }
      const dizzy = p.dizzy > 0 ? Math.sin(time * 30) * .25 : 0;
      a.body.rotation.set(dizzy * .5, p.heading + a.spin, dizzy); a.coat.color.set(COLOURS[p.colour]);
      const squish = Math.sin(clamp(p.squish / .6, 0, 1) * Math.PI) * .34, stretch = p.y > .05 ? clamp(p.vy / 30, -.12, .16) : 0;
      a.body.scale.set(1 + squish * .65 - stretch * .5, 1 - squish + stretch, 1 + squish * .65 - stretch * .5);
      a.body.position.y = p.moving > .05 && !p.paused && p.y < .02 ? Math.abs(Math.sin(time * 15)) * .07 : 0;
      a.arms[1].rotation.z = p.wave > 0 ? -1.9 + wave * .5 : .3;
      a.ears[1].rotation.z = -.3 + wave * .13;
      // Eyes look where the right stick points.
      const looking = Math.hypot(p.aimX, p.aimY) > .06, look = looking ? Math.atan2(Math.sin(p.aim - p.heading - a.spin), Math.cos(p.aim - p.heading - a.spin)) : 0;
      a.eyes.rotation.y = clamp(look, -.6, .6) * .5;
      a.aim.visible = looking;
      a.aim.position.set(p.x + Math.sin(p.aim) * 1.3, .2 + p.y, p.z + Math.cos(p.aim) * 1.3); a.aim.rotation.z = -p.aim;
      a.ring.material.color.set(COLOURS[p.colour]);
      for (const [side, flame] of a.jets.entries()) {
        const value = p.input.buttons[6 + side], on = value > .01 && !p.paused && p.connected !== false;
        flame.visible = on;
        if (on) flame.scale.set(.7 + value * .5, .35 + value * 1.25 + Math.sin(time * 40 + side) * .06, .7 + value * .5);
      }
    }
    for (const [id, a] of actors) if (!visible.has(id)) {a.root.visible = a.aim.visible = false;}
    // The ball rolls by the distance it actually moved on screen.
    const b = s?.ball;
    ball.visible = ballShadow.visible = !!b && !(b.resetAt > time);
    if (b) {
      ball.position.set(b.x, BALL.radius + b.y, b.z); ballShadow.position.set(b.x, .02, b.z);
      const shadow = 1 / (1 + b.y * .6); ballShadow.scale.set(shadow, shadow, shadow);
      if (ballKnown) {
        const dx = b.x - ballLast.x, dz = b.z - ballLast.z, moved = Math.hypot(dx, dz);
        if (moved > 1e-5 && moved < 3) {rollAxis.set(dz, 0, -dx).normalize(); rollTurn.setFromAxisAngle(rollAxis, moved / BALL.radius); ball.quaternion.premultiply(rollTurn);}
      }
      ballLast.set(b.x, 0, b.z); ballKnown = true;
    }
    let pi = 0, bi = 0;
    for (const e of s?.effects || []) {
      const age = time - e.at; if (age < 0 || age > 2.2) continue;
      const fade = Math.min(1, (2.2 - age) * 2);
      if (e.type === 'bubble') {
        for (let i = 0; i < e.count && bi < 120; i++) {
          const spread = (i - 1) * .25, a = (e.dir ?? 0) + spread, out = age * (1.6 + i * .3);
          dummy.position.set(e.x + Math.sin(a) * out, e.y + .9 + age * .9 + Math.sin(age * 5 + i) * .1, e.z + Math.cos(a) * out);
          dummy.scale.setScalar((.1 + i * .05) * fade); dummy.rotation.set(0, 0, 0); dummy.updateMatrix(); bubbles.setMatrixAt(bi++, dummy.matrix);
        }
        continue;
      }
      const burst = e.type === 'complete' || e.type === 'goal', aimed = e.type === 'confetti';
      for (let i = 0; i < e.count && pi < 320; i++) {
        const angle = i * 2.399 + e.id, speed = (burst ? 2.2 : .8) + (i % 5) * (burst ? .5 : .24);
        let dx = Math.sin(angle) * age * speed, dz = Math.cos(angle) * age * speed, rise = Math.max(0, age * (burst ? 7 : 3) - age * age * (burst ? 6 : 2));
        if (aimed) {const a = e.dir + ((i % 7) - 3) * .13, out = (1 - Math.exp(-age * 2.4)) * (2.4 + (i % 4) * .55); dx = Math.sin(a) * out; dz = Math.cos(a) * out; rise = Math.max(0, age * 4.2 - age * age * 3.4);}
        dummy.position.set(e.x + dx, (e.y ?? 0) + .2 + rise, e.z + dz);
        dummy.scale.setScalar(fade * (burst ? 1.3 : 1)); dummy.rotation.set(age * 3 + i, angle, age * 2); dummy.updateMatrix();
        particles.setMatrixAt(pi, dummy.matrix); particles.setColorAt(pi++, palette[(i + (e.type === 'goal' ? 2 : 0)) % palette.length]);
      }
      if (e.id > lastEffect && age < .3 && lastGame === s?.id && SOUNDS[e.type]) sound?.play(SOUNDS[e.type], undefined, e.type === 'bubble' ? .2 : .06);
    }
    lastEffect = s?.effectId || 0; lastGame = s?.id;
    particles.count = pi; particles.instanceMatrix.needsUpdate = true; if (particles.instanceColor) particles.instanceColor.needsUpdate = true;
    bubbles.count = bi; bubbles.instanceMatrix.needsUpdate = true;
    // A soft tick for every control a player tries for the first time.
    for (const p of list) {
      const n = triedCount(p), before = tried.get(p.id);
      if (before !== undefined && n > before && lastGame === s?.id) sound?.play('tick', undefined, .05);
      tried.set(p.id, n);
    }
    // The arch run: the arch it wants next glows and pulses.
    const litArch = nextArch(s?.run);
    archPaint.forEach((paint, i) => {paint.emissiveIntensity = i === litArch ? .3 + .2 * Math.sin(time * 6) : 0;});
    // A gold ring on the ground pulses under the arch the run wants next.
    archRing.visible = litArch !== null && litArch !== undefined;
    if (archRing.visible) {const goal = GOALS[litArch], k = 1 + .08 * Math.sin(time * 6); archRing.position.set(goal.x, .03, goal.z); archRing.scale.set(k, k, k);}
    renderer.render(world, camera); stats.triangles = renderer.info.render.triangles; stats.calls = renderer.info.render.calls;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(surface, 0, 0, w, h);
    if (gameplayOnly) {ctx.restore(); return;}
    const scale = Math.min(w / 1280, h / 720);
    ctx.translate((w - 1280 * scale) / 2, (h - 720 * scale) / 2); ctx.scale(scale, scale);
    // One line at the top: try every button first, then the ball.
    const everyone = list.filter(p => !p.retired), allDone = everyone.length && everyone.every(p => p.complete), someDone = everyone.some(p => p.complete);
    text(ctx, 'Gamepad Demo', 30, 34, 24, 800, INK);
    const keysOnly = everyone.length && everyone.every(p => p.mode === 'keyboard');
    const run = s?.run, lit = nextArch(run);
    const line = run?.live ? `Arch run: ${run.step} of 3 done. The ${ARCH_NAMES[lit]} arch is next.`
      : lit !== null && (someDone || run.finished) ? `Arch run: kick the ball through the glowing ${ARCH_NAMES[lit]} arch to start.`
      : allDone ? 'Kick the beach ball through an arch!' : someDone ? 'Kick the ball through an arch, or keep testing.' : keysOnly ? 'Press every key. Watch your keyboard light up.' : 'Press every button. Watch your controller light up.';
    ctx.font = `750 19px ${FONT}`; const lw = ctx.measureText(line).width + 40;
    panel(ctx, 640 - lw / 2, 16, lw, 38, 'rgba(255,253,244,.88)', 19);
    text(ctx, line, 640, 35.5, 19, 750, INK, 'center');
    // Name tags follow their characters; the last action pops up in a bubble.
    for (const p of list) {
      if (p.retired) continue;
      projectVector.set(p.x, p.y + 1.9, p.z).project(camera);
      const xx = (projectVector.x * .5 + .5) * w / scale - (w / scale - 1280) / 2, yy = (-projectVector.y * .5 + .5) * h / scale - (h / scale - 720) / 2;
      const fresh = p.noticeUntil > time && p.notice;
      if (fresh) {
        const k = clamp((p.noticeUntil - time) * 3, 0, 1);
        ctx.save(); ctx.globalAlpha = k; ctx.font = `800 15px ${FONT}`;
        const bw = Math.min(260, ctx.measureText(p.notice).width + 26);
        panel(ctx, xx - bw / 2, yy - 50, bw, 28, COLOURS[p.colour], 14);
        ctx.beginPath(); ctx.moveTo(xx - 7, yy - 23); ctx.lineTo(xx + 7, yy - 23); ctx.lineTo(xx, yy - 15); ctx.closePath(); ctx.fill();
        text(ctx, p.notice, xx, yy - 35.5, 15, 800, '#ffffff', 'center', bw - 12);
        ctx.restore();
      }
      panel(ctx, xx - 44, yy - 11, 88, 22, 'rgba(255,253,244,.93)', 11); text(ctx, p.name, xx, yy, 11, 750, INK, 'center', 78);
    }
    // The arch run's order: a numbered badge over each arch, the next one large and gold, and
    // the clock and the best time under the top line.
    if (lit !== null && (someDone || run.finished || run.live)) {
      run.order.forEach((arch, k) => {
        if (k < run.step) return;
        const goal = GOALS[arch]; projectVector.set(goal.x, 2.9, goal.z).project(camera);
        const gx = (projectVector.x * .5 + .5) * w / scale - (w / scale - 1280) / 2, gy = (-projectVector.y * .5 + .5) * h / scale - (h / scale - 720) / 2;
        const next = arch === lit, r = next ? 21 : 15;
        ctx.save(); ctx.fillStyle = next ? '#ffcf4a' : 'rgba(255,253,244,.9)'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 3;
        ctx.beginPath(); ctx.arc(gx, gy, r, 0, TAU); ctx.fill(); if (next) ctx.stroke(); ctx.restore();
        text(ctx, String(k + 1), gx, gy + 1, next ? 22 : 15, 900, INK, 'center');
      });
      const clock = run.live ? `${(time - run.startedAt).toFixed(1)} s` : '';
      const best = run.best !== null ? `Best ${run.best.toFixed(1)} s` : 'No best time yet';
      const sub = [clock, best].filter(Boolean).join('  ·  ');
      ctx.font = `750 15px ${FONT}`; const sw = ctx.measureText(sub).width + 30;
      panel(ctx, 640 - sw / 2, 60, sw, 28, 'rgba(255,253,244,.82)', 14);
      text(ctx, sub, 640, 74.5, 15, 750, run.live ? INK : MUTED, 'center');
    }
    // A finished run gets its time over the island for a moment.
    if (run?.last && time - run.last.at >= 0 && time - run.last.at < 2.4) {
      const age = time - run.last.at, word = run.last.stopped ? 'Run over' : `${run.last.seconds.toFixed(1)} s`;
      ctx.save(); ctx.globalAlpha = clamp((2.4 - age) * 2, 0, 1);
      ctx.font = `900 ${run.last.stopped ? 40 : 64}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      ctx.lineWidth = 10; ctx.strokeStyle = '#ffffff'; ctx.strokeText(word, 640, 210); ctx.fillStyle = run.last.stopped ? MUTED : '#d98a1c'; ctx.fillText(word, 640, 210);
      if (run.last.record) {ctx.font = `800 22px ${FONT}`; ctx.lineWidth = 6; ctx.strokeText('New best!', 640, 256); ctx.fillStyle = INK; ctx.fillText('New best!', 640, 256);}
      ctx.restore();
    }
    // A goal gets a big word over its arch, in the scorer's colour.
    for (const e of s?.effects || []) {
      const age = time - e.at;
      if (e.type !== 'goal' || age < 0 || age > 1.5) continue;
      projectVector.set(e.x, 3.4, e.z).project(camera);
      const gx = (projectVector.x * .5 + .5) * w / scale - (w / scale - 1280) / 2, gy = Math.max(100, (-projectVector.y * .5 + .5) * h / scale - (h / scale - 720) / 2 - age * 24);
      const pop = Math.min(1, age * 6), size = 54 * (.6 + .4 * pop) * (age < .17 ? 1 + (1 - pop) * .3 : 1);
      ctx.save(); ctx.globalAlpha = clamp((1.5 - age) * 3, 0, 1);
      ctx.font = `900 ${size}px ${FONT}`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.lineJoin = 'round';
      ctx.lineWidth = size * .16; ctx.strokeStyle = '#ffffff'; ctx.strokeText('GOAL!', gx, gy);
      ctx.fillStyle = e.colour || INK; ctx.fillText('GOAL!', gx, gy);
      ctx.restore();
    }
    const boxes = cardLayout(list.length);
    list.forEach((p, i) => drawCard(ctx, p, boxes[i], time));
    ctx.restore();
  }
  return {draw, stats: () => ({...stats, renderer: 'gamepad-3d', facing: Object.fromEntries([...actors].map(([id, actor]) => {
    actor.body.getWorldDirection(forward);
    return [id, Math.atan2(forward.x, forward.z)];
  }))}), dispose() {
    geometries.forEach(g => g.dispose()); materials.forEach(m => m.dispose()); textures.forEach(t => t.dispose());
    flowers.dispose(); particles.dispose(); bubbles.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }};
}
