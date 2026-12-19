// Sky Slalom's TV: a WebGL city at dusk, the ring course, drones and every pilot's plane, one
// view per person (full screen, two stacked or four quadrants), with a quiet HUD on each.
//
// Cheap to draw: the whole city is one instanced mesh whose windows are painted by its shader
// (no textures, no per-building draw calls), the ground's streets and lamps are a shader too,
// nothing is allocated per frame in the hot paths, and the WebGL buffer is capped at
// 1920 x 1080. The simulation's world has +x to the pilot's right on screen, so the renderer
// mirrors x into Three.js's right-handed space.
import * as T from '../../vendor/three/three.module.min.js';
import {createKit, skyDome, puffMesh, glowTexture, buildPlane} from './flight-art.mjs';
import {courseOf, block, BLOCK} from './slalom-city.mjs';
import {eulerAttitude} from './demo-flight.mjs';
import {renderGame} from './render.mjs';
import {createPlaneSound} from './plane-sound.mjs';
queueMicrotask(() => import('./scene.mjs').then(({registerSceneRenderer}) =>
  registerSceneRenderer('slalom-3d', () => import('./slalom-scene.mjs'))));

const renderers = new WeakMap();
export function renderSlalom(ctx, state, options = {}) {
  if (!state?.pilots) {renderGame(ctx, state || null, options); return;}
  let scene = renderers.get(ctx.canvas);
  if (!scene) {scene = createRenderer({sound: options.sound}); renderers.set(ctx.canvas, scene);}
  scene.draw(ctx, state, options);
}
export const slalomRenderStats = canvas => renderers.get(canvas)?.stats() || null;
export function disposeSlalomRenderer(canvas) {renderers.get(canvas)?.dispose(); renderers.delete(canvas);}

const SUN = new T.Vector3(-.25, .1, .96).normalize();
const SKY = {top: '#1d2b63', horizon: '#f0a070', glow: '#ffd59a', fog: '#b98095'};
const FONT = '"Avenir Next", "Trebuchet MS", system-ui, sans-serif';
const GOLD = '#ffc83d', CYAN = '#7ee7ff', TAU = Math.PI * 2;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MEDALS = [['gold', '#ffd166'], ['silver', '#d6dde8'], ['bronze', '#e19a62']];

export function createRenderer({maxPixels = 1920 * 1080, sound = null} = {}) {
  // The first person's engine and wind; the scene already plays the ring, drone and bump sounds.
  const audio = createPlaneSound({sound}), engine = {connected: true, throttle: 0, boosting: false, speed: 0, ringBoost: 0, eventId: 0, flareId: 0, impact: {id: 0}, flares: []};
  const engineState = {id: 'sky-slalom', paused: false, vehicle: engine};
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  renderer.autoClear = false; renderer.setScissorTest(true);
  const kit = createKit(T), world = new T.Scene(), camera = new T.PerspectiveCamera(60, 16 / 9, 1.5, 4200);
  world.fog = new T.Fog(SKY.fog, 700, 3300);
  world.add(new T.HemisphereLight('#8d9bd6', '#3b2a3c', 1.1));
  const sun = new T.DirectionalLight('#ffb37a', 1.9); sun.position.copy(SUN).multiplyScalar(100); world.add(sun);
  const sky = skyDome(kit, {top: SKY.top, horizon: SKY.horizon, glow: SKY.glow, sun: SUN.toArray(), radius: 3800});
  sky.material.toneMapped = false; world.add(sky);
  const fogUniforms = () => T.UniformsUtils.merge([T.UniformsLib.fog]);

  // ---------------------------------------------------------------- the city
  // One box per block; the shader paints floors of windows on the walls, about half of them lit.
  const boxGeometry = kit.geo(new T.BoxGeometry(1, 1, 1).translate(0, .5, 0));
  const seeds = new T.InstancedBufferAttribute(new Float32Array(9000), 1);
  boxGeometry.setAttribute('aSeed', seeds);
  const cityMaterial = kit.mat(new T.ShaderMaterial({
    fog: true,
    uniforms: {...fogUniforms(), sun: {value: SUN.clone()}},
    vertexShader: `attribute float aSeed; varying vec3 vNormal; varying vec2 vFace; varying float vRoof; varying vec3 vTint; varying float vSeed;
      #include <fog_pars_vertex>
      void main(){
        vec3 scale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
        vec3 local=position*scale;
        vFace=abs(normal.x)>.5?vec2(local.z,local.y):vec2(local.x,local.y);
        vRoof=normal.y>.5?1.:0.;
        vNormal=normal; vTint=instanceColor; vSeed=aSeed;
        vec4 mvPosition=modelViewMatrix*instanceMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform vec3 sun; varying vec3 vNormal; varying vec2 vFace; varying float vRoof; varying vec3 vTint; varying float vSeed;
      #include <fog_pars_fragment>
      float hash(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
      void main(){
        vec3 n=normalize(vNormal);
        float lit=.42+.58*max(dot(n,sun),0.)+.12*n.y;
        vec3 col=vTint*lit;
        if(vRoof<.5){
          vec2 cell=vec2(vFace.x/2.6,(vFace.y-2.)/3.4), f=fract(cell), id=floor(cell);
          float inside=step(.24,f.x)*step(f.x,.76)*step(.3,f.y)*step(f.y,.74)*step(0.,cell.y);
          float on=step(.56,hash(id+vSeed*37.1));
          vec3 warm=vec3(1.,.74,.42), cool=vec3(.62,.82,1.);
          vec3 win=mix(warm,cool,step(.72,hash(id.yx+vSeed*11.3)))*(.7+.45*hash(id*1.7+vSeed));
          vec3 sharp=mix(col,win,inside*on);
          sharp=mix(sharp,col*.55+vec3(.02,.03,.05),inside*(1.-on)*.6);
          // Far away a window is smaller than a pixel: show the wall's average glow instead of
          // a flickering grid of dots.
          vec2 size=fwidth(cell);
          float far=smoothstep(.22,.6,max(size.x,size.y));
          vec3 average=mix(col*.8,vec3(1.,.8,.55)*.55,.12);
          col=mix(sharp,average,far);
        } else {
          vec2 edge=min(fract(vFace*.0)+.5-abs(vFace*0.),vec2(1.));
          col=vTint*.62+vec3(.035,.03,.045);
        }
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  }));
  const city = new T.InstancedMesh(boxGeometry, cityMaterial, 9000); city.frustumCulled = false; city.count = 0;
  city.setColorAt(0, new T.Color('#ffffff')); world.add(city);
  // Streets with lamps, between the blocks.
  const ground = new T.Mesh(kit.geo(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), kit.mat(new T.ShaderMaterial({
    fog: true,
    uniforms: {...fogUniforms(), block: {value: BLOCK}},
    vertexShader: `varying vec2 vWorld;
      #include <fog_pars_vertex>
      void main(){vec4 w=modelMatrix*vec4(position,1.); vWorld=w.xz; vec4 mvPosition=viewMatrix*w; gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `uniform float block; varying vec2 vWorld;
      #include <fog_pars_fragment>
      void main(){
        vec2 g=mod(vWorld,block), e=min(g,block-g);
        float lane=min(e.x,e.y), street=1.-smoothstep(7.,8.,lane);
        vec3 lot=vec3(.12,.11,.16), road=vec3(.045,.045,.07);
        vec3 col=mix(lot,road,street);
        // Lamps at the crossings and a faint centre line, fading out with distance.
        float fade=1.-smoothstep(.0,1.2,fwidth(vWorld.x)*.5);
        float cross=smoothstep(7.,0.,length(e));
        col+=vec3(1.,.68,.38)*cross*.55*fade;
        col+=vec3(.6,.55,.45)*street*(1.-smoothstep(.12,.35,lane))*.25*fade;
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })));
  world.add(ground);
  const glowTex = glowTexture(kit);
  const clouds = puffMesh(kit, 40, {light: '#ffd9bd', shade: '#6f5f86'}); world.add(clouds);

  // ---------------------------------------------------------------- rings, drones, shots
  const ringGeo = kit.geo(new T.TorusGeometry(1, .07, 10, 72)), haloGeo = kit.geo(new T.TorusGeometry(1, .2, 8, 56));
  const ringMats = {
    next: kit.mat(new T.MeshStandardMaterial({color: '#ffd062', emissive: '#ffae1a', emissiveIntensity: 1.6, roughness: .3, metalness: .3})),
    after: kit.mat(new T.MeshStandardMaterial({color: '#bff3ff', emissive: '#45d8ff', emissiveIntensity: 1.1, roughness: .3})),
    later: kit.mat(new T.MeshStandardMaterial({color: '#9fb6ff', emissive: '#4b62d8', emissiveIntensity: .6, roughness: .4})),
  };
  // The red dare rings beside some gold ones: bright when they are the pilot's next choice.
  const dareMats = {
    next: kit.mat(new T.MeshStandardMaterial({color: '#ff5470', emissive: '#ff1f4b', emissiveIntensity: 1.8, roughness: .3, metalness: .2})),
    later: kit.mat(new T.MeshStandardMaterial({color: '#c4566a', emissive: '#8a1830', emissiveIntensity: .7, roughness: .4})),
  };
  const dareGeo = kit.geo(new T.TorusGeometry(1, .14, 10, 56)), dares = [];
  const haloMat = kit.mat(new T.MeshBasicMaterial({color: '#ffc23a', transparent: true, opacity: .2, blending: T.AdditiveBlending, depthWrite: false}));
  const rings = [], halo = new T.Mesh(haloGeo, haloMat); halo.visible = false; world.add(halo);
  const droneBodies = new T.InstancedMesh(kit.geo(new T.SphereGeometry(1, 14, 10)), kit.mat(new T.MeshStandardMaterial({color: '#ff6fbf', emissive: '#ff2a9a', emissiveIntensity: 1.2, roughness: .35})), 40);
  const droneRotors = new T.InstancedMesh(kit.geo(new T.TorusGeometry(1, .08, 6, 28)), kit.mat(new T.MeshBasicMaterial({color: '#ffd1ef'})), 40);
  droneBodies.frustumCulled = droneRotors.frustumCulled = false; world.add(droneBodies, droneRotors);
  const shots = new T.InstancedMesh(kit.geo(new T.CylinderGeometry(.35, .35, 1, 6).rotateX(Math.PI / 2)), kit.mat(new T.MeshBasicMaterial({color: '#ffffff', blending: T.AdditiveBlending, transparent: true, depthWrite: false})), 64);
  shots.frustumCulled = false; for (let i = 0; i < 64; i++) shots.setColorAt(i, new T.Color('#ffffff')); world.add(shots);
  const SPARKS = 6 * 40, sparkPositions = new Float32Array(SPARKS * 3), sparkColors = new Float32Array(SPARKS * 3), sparkGeometry = kit.geo(new T.BufferGeometry());
  sparkGeometry.setAttribute('position', new T.BufferAttribute(sparkPositions, 3).setUsage(T.DynamicDrawUsage));
  sparkGeometry.setAttribute('color', new T.BufferAttribute(sparkColors, 3).setUsage(T.DynamicDrawUsage));
  const sparks = new T.Points(sparkGeometry, kit.mat(new T.PointsMaterial({size: 5, map: glowTex, vertexColors: true, transparent: true, blending: T.AdditiveBlending, depthWrite: false, fog: false})));
  sparks.frustumCulled = false; world.add(sparks);
  const bursts = Array.from({length: 4}, () => {const m = new T.Mesh(ringGeo, kit.mat(new T.MeshBasicMaterial({color: '#7dffb2', transparent: true, opacity: 0, blending: T.AdditiveBlending, depthWrite: false}))); m.visible = false; world.add(m); return m;});
  const SPARK_DIRS = Array.from({length: 40}, (_, i) => {const y = 1 - (i + .5) / 20, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.39996; return [Math.cos(a) * r, y, Math.sin(a) * r];});

  // ---------------------------------------------------------------- pilots
  const planes = new Map();
  function planeFor(p) {
    let model = planes.get(p.id);
    if (!model) {
      const color = new T.Color(p.color || '#ffc63d');
      model = buildPlane(kit, {body: '#' + color.getHexString(), accent: '#' + color.clone().multiplyScalar(.55).getHexString(), trim: '#fff5e6'});
      world.add(model.group); planes.set(p.id, model);
    }
    return model;
  }

  let courseKey = '', stats = {}, disposed = false, attached = null, lastTime = null;
  const cams = new Map(), q = new T.Quaternion(), v = new T.Vector3(), m4 = new T.Matrix4(), s3 = new T.Vector3(), c3 = new T.Color();
  const zAxis = new T.Vector3(0, 0, 1), xAxis = new T.Vector3(1, 0, 0), dir = new T.Vector3(), upv = new T.Vector3();
  function buildCity(s) {
    const course = courseOf(s);
    if (course.key === courseKey) return course;
    courseKey = course.key;
    const {bounds} = course, base = new T.Color('#2a2d4a'), alt = new T.Color('#4a3c5c'), steel = new T.Color('#344c6a');
    let n = 0;
    for (let i = Math.floor(bounds.minX / BLOCK); i <= Math.ceil(bounds.maxX / BLOCK) && n < 9000; i++)
      for (let j = Math.floor(bounds.minZ / BLOCK); j <= Math.ceil(bounds.maxZ / BLOCK) && n < 9000; j++) {
        const b = block(course, i, j);
        if (!b) continue;
        m4.makeScale(b.w, b.h, b.d).setPosition(-b.x, 0, b.z); city.setMatrixAt(n, m4);
        city.setColorAt(n, c3.copy(base).lerp(b.tint > .5 ? alt : steel, Math.abs(b.tint - .5) * 2));
        seeds.array[n] = b.lit * 97; n++;
      }
    city.count = n; city.instanceMatrix.needsUpdate = true; city.instanceColor.needsUpdate = true; seeds.needsUpdate = true;
    ground.position.set(-(bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2);
    ground.scale.set(bounds.maxX - bounds.minX + 6000, 1, bounds.maxZ - bounds.minZ + 6000);
    // Rings: one mesh each, sized and turned to its gate.
    for (const r of rings) {world.remove(r);}
    rings.length = 0;
    for (const d of dares) world.remove(d.mesh);
    dares.length = 0;
    for (const g of s.gates) {
      const ring = new T.Mesh(ringGeo, ringMats.later);
      ring.position.set(-g.x, g.y, g.z); ring.scale.setScalar(g.r);
      ring.quaternion.setFromUnitVectors(zAxis, dir.set(-Math.sin(g.h), 0, Math.cos(g.h)));
      world.add(ring); rings.push(ring);
      if (g.dare) {
        const mesh = new T.Mesh(dareGeo, dareMats.later);
        mesh.position.set(-g.dare.x, g.dare.y, g.dare.z); mesh.scale.setScalar(g.dare.r); mesh.quaternion.copy(ring.quaternion);
        world.add(mesh); dares.push({mesh, i: g.i});
      }
    }
    // A few high clouds catch the sunset.
    const alpha = clouds.userData.alpha.array;
    for (let i = 0; i < 40; i++) {
      const k = Math.floor(i / 8), cx = -(bounds.minX + (bounds.maxX - bounds.minX) * ((k * .37 + .15) % 1)), cz = bounds.minZ + (bounds.maxZ - bounds.minZ) * ((k * .23 + .1) % 1);
      const size = 120 + (i * 37 % 90);
      m4.makeScale(size, size, size).setPosition(cx + (i % 8 - 4) * 70, 420 + (i * 13 % 60), cz + (i * 29 % 140)); clouds.setMatrixAt(i, m4); alpha[i] = .7;
    }
    clouds.count = 40; clouds.instanceMatrix.needsUpdate = true; clouds.userData.alpha.needsUpdate = true;
    return course;
  }

  function attitude(p) {return eulerAttitude(-(p.yaw || 0), p.pitch || 0, p.roll || 0);}
  function viewports(s, w, h) {
    const people = s.pilots.filter(p => !p.bot), shown = (people.length ? people : s.pilots.slice(0, 1)).slice(0, 4), n = shown.length;
    const rects = n <= 1 ? [[0, 0, 1, 1]] : n === 2 ? [[0, 0, 1, .5], [0, .5, 1, .5]] : [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]];
    return shown.map((p, i) => ({p, x: rects[i][0] * w, y: rects[i][1] * h, w: rects[i][2] * w, h: rects[i][3] * h}));
  }

  function draw(ctx, s, options = {}) {
    if (disposed) throw new Error('Renderer was disposed.');
    if (!s?.pilots) {renderGame(ctx, s || null, options); return;}
    attached = ctx.canvas; renderers.set(ctx.canvas, api);
    const width = options.width ?? ctx.canvas.width, height = options.height ?? ctx.canvas.height;
    const factor = Math.min(1, Math.sqrt(maxPixels / (width * height))), W = Math.max(2, Math.round(width * factor)), H = Math.max(2, Math.round(height * factor));
    if (canvas.width !== W || canvas.height !== H) renderer.setSize(W, H, false);
    const now = options.time ?? performance.now() / 1000, dt = lastTime === null ? 1 / 60 : clamp(now - lastTime, 0, .05); lastTime = now;
    const reduced = options.reducedMotion ?? globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
    buildCity(s);
    const person = s.pilots.find(p => !p.bot);
    if (person) {
      engine.connected = person.connected !== false && !person.retired; engine.throttle = person.throttle || 0; engine.speed = (person.speed || 0) / 2.4;
      engineState.paused = s.paused || s.phase === 'end' || person.paused; audio.update(engineState, {reduced});
    }
    // Pilots' planes; any left from an earlier race are hidden.
    for (const model of planes.values()) model.group.visible = false;
    for (const p of s.pilots) {
      const model = planeFor(p), a = attitude(p);
      model.group.visible = !p.retired;
      model.group.position.set(-p.x, p.y, p.z); model.group.quaternion.fromArray(a);
      model.propeller.rotation.z = (now * (30 + (p.throttle || 0) * 50)) % TAU;
      model.propBlur.visible = !reduced;
    }
    // Drones, shots and effects.
    let nd = 0;
    for (const d of s.drones || []) {
      if (!d.alive || nd >= 40) continue;
      m4.compose(v.set(-d.x, d.y, d.z), q.identity(), s3.set(2.5, 2.5, 2.5)); droneBodies.setMatrixAt(nd, m4);
      q.setFromAxisAngle(xAxis, Math.PI / 2 + Math.sin(now * 2 + d.phase) * .3);
      m4.compose(v, q, s3.set(4.6, 4.6, 4.6)); droneRotors.setMatrixAt(nd++, m4);
    }
    droneBodies.count = droneRotors.count = nd; droneBodies.instanceMatrix.needsUpdate = droneRotors.instanceMatrix.needsUpdate = true;
    let ns = 0;
    for (const b of s.shots || []) {
      if (ns >= 64) break;
      const speed = Math.hypot(b.vx, b.vy, b.vz) || 1;
      q.setFromUnitVectors(zAxis, dir.set(-b.vx / speed, b.vy / speed, b.vz / speed));
      m4.compose(v.set(-b.x, b.y, b.z), q, s3.set(1, 1, 16)); shots.setMatrixAt(ns, m4); shots.setColorAt(ns++, c3.set(b.color || '#ffffff'));
    }
    shots.count = ns; shots.instanceMatrix.needsUpdate = true; if (shots.instanceColor) shots.instanceColor.needsUpdate = true;
    let nk = 0, nb = 0;
    for (const e of s.effects || []) {
      const k = 1 - e.life / (e.kind === 'pass' || e.kind === 'miss' || e.kind === 'dare' ? .8 : .7);
      if (s.phase === 'end') break;
      if ((e.kind === 'pass' || e.kind === 'miss' || e.kind === 'dare') && nb < bursts.length) {
        const g = s.gates[e.gate], m = bursts[nb++];
        m.visible = true; m.position.set(-e.x, e.y, e.z); m.scale.setScalar((e.kind === 'dare' ? g?.dare?.r * 1.6 || 13 : g?.r || 24) * (1 + k * (e.kind === 'dare' ? 1.6 : .7)));
        m.quaternion.setFromUnitVectors(zAxis, dir.set(-Math.sin(g?.h || 0), 0, Math.cos(g?.h || 0)));
        m.material.color.set(e.kind === 'pass' ? '#7dffb2' : e.kind === 'dare' ? '#ffd0dc' : '#ff5a5a'); m.material.opacity = (1 - k) * (e.kind === 'dare' ? .95 : .7);
      } else if ((e.kind === 'pop' || e.kind === 'scrape') && nk + 40 <= SPARKS) {
        const color = c3.set(e.kind === 'pop' ? '#ffb0e0' : '#ffb35c'), reach = (e.kind === 'pop' ? 22 : 8) * (1 - Math.exp(-k * 4)), fade = 1 - k;
        for (const [dx, dy, dz] of SPARK_DIRS) {
          const i = nk * 3; sparkPositions[i] = -e.x + dx * reach; sparkPositions[i + 1] = e.y + dy * reach; sparkPositions[i + 2] = e.z + dz * reach;
          sparkColors[i] = color.r * fade; sparkColors[i + 1] = color.g * fade; sparkColors[i + 2] = color.b * fade; nk++;
        }
      }
    }
    for (let i = nb; i < bursts.length; i++) bursts[i].visible = false;
    sparkGeometry.setDrawRange(0, nk); sparkGeometry.attributes.position.needsUpdate = nk > 0; sparkGeometry.attributes.color.needsUpdate = nk > 0;

    // One view per person.
    const views = viewports(s, W, H);
    renderer.setScissorTest(true);
    let calls = 0, triangles = 0;
    for (const view of views) {
      const p = view.p;
      // This pilot's next ring glows gold, the one after it cyan; passed rings are gone.
      rings.forEach((ring, i) => {ring.visible = i >= p.next; ring.material = i === p.next ? ringMats.next : i === p.next + 1 ? ringMats.after : ringMats.later;});
      for (const d of dares) {d.mesh.visible = d.i >= p.next; d.mesh.material = d.i === p.next ? dareMats.next : dareMats.later;}
      const next = s.gates[p.next];
      halo.visible = !!next && p.finished == null;
      if (next) {
        halo.position.set(-next.x, next.y, next.z); halo.quaternion.copy(rings[p.next].quaternion);
        halo.scale.setScalar(next.r * (1 + (reduced ? 0 : Math.sin(now * 5) * .03))); haloMat.opacity = .16 + (reduced ? 0 : Math.sin(now * 5) * .05);
      }
      // Chase camera, a little behind and above, following most of the bank.
      let cam = cams.get(p.id);
      const a = attitude(p), back = v.set(0, 6.2, -23).applyQuaternion(q.fromArray(eulerAttitude(-(p.yaw || 0), (p.pitch || 0) * .55, (p.roll || 0) * .75)));
      const wanted = back.add(s3.set(-p.x, p.y, p.z));
      if (!cam || Math.abs(s.time - cam.time) > 1 || s.time < cam.time) cam = {pos: wanted.clone(), look: new T.Vector3(-p.x, p.y, p.z), up: new T.Vector3(0, 1, 0), time: s.time};
      cam.pos.lerp(wanted, 1 - Math.exp(-dt * (reduced ? 14 : 8)));
      cam.look.lerp(upv.set(0, 2, 30).applyQuaternion(q.fromArray(a)).add(s3.set(-p.x, p.y, p.z)), 1 - Math.exp(-dt * 14));
      cam.up.set(0, 1, 0).applyQuaternion(q.fromArray(eulerAttitude(-(p.yaw || 0), 0, (p.roll || 0) * .75)));
      cam.time = s.time; cams.set(p.id, cam);
      camera.position.copy(cam.pos); camera.up.copy(cam.up); camera.lookAt(cam.look);
      const fov = 58 + clamp(((p.speed || 0) - 100) / 90, 0, 1) * 10;
      camera.aspect = view.w / view.h; if (Math.abs(camera.fov - fov) > .05) camera.fov = fov;
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);
      const y = H - view.y - view.h;
      renderer.setViewport(view.x, y, view.w, view.h); renderer.setScissor(view.x, y, view.w, view.h);
      renderer.clear();
      renderer.render(world, camera);
      calls += renderer.info.render.calls; triangles += renderer.info.render.triangles;
      cam.view ??= {matrix: new T.Matrix4(), projection: new T.Matrix4()};
      cam.view.matrix.copy(camera.matrixWorldInverse); cam.view.projection.copy(camera.projectionMatrix); view.camera = cam.view;
    }

    // Compose and draw each person's HUD.
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0);
    const shakeX = (options.fx?.shakeX || 0) * width / 1280, shakeY = (options.fx?.shakeY || 0) * height / 720;
    ctx.drawImage(canvas, shakeX, shakeY, width, height);
    if (!options.gameplayOnly) {
      const k = width / W;
      for (const view of views) hud(ctx, s, view.p, {x: view.x * k, y: view.y * k, w: view.w * k, h: view.h * k}, view.camera, now, reduced, views.length);
      if (views.length > 1) {ctx.fillStyle = '#05060c'; if (views.length === 2) ctx.fillRect(0, height / 2 - 2, width, 4); else {ctx.fillRect(0, height / 2 - 2, width, 4); ctx.fillRect(width / 2 - 2, 0, 4, height);}}
      overlay(ctx, s, width, height, now, options);
    }
    ctx.restore();
    stats = {kind: 'slalom', renderer: 'slalom-3d', buildings: city.count, views: views.length, drawCalls: calls, triangles, buffer: [W, H],
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, rings: rings.filter(r => r.visible).length, drones: nd, shots: ns, sparks: nk, planes: planes.size, sound: audio.stats()};
  }

  const api = {draw, stats: () => stats, dispose() {
    if (disposed) return; disposed = true; audio.dispose(); if (attached) renderers.delete(attached);
    for (const mesh of [city, droneBodies, droneRotors, shots, clouds]) mesh.dispose();
    kit.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }};
  return api;
}

// ======================================================================================
// HUD: per pilot, in that pilot's view. One short line at a time.
function text(ctx, value, x, y, size, weight = 800, color = '#ffffff', align = 'left') {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(String(value), x, y);
}
// A dark outline instead of a blurred shadow: as readable, and no blur pass per draw.
function shadowText(ctx, value, x, y, size, weight, color, align) {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(2, size * .14); ctx.strokeStyle = 'rgba(6,6,20,.6)';
  ctx.strokeText(String(value), x, y + 1); ctx.fillStyle = color; ctx.fillText(String(value), x, y);
}
function pill(ctx, x, y, w, h, fill) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, h / 2); ctx.fill();}
const clock = t => {const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;};
const ordinal = n => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
const v4 = new T.Vector4();
function project(view, x, y, z) {
  v4.set(-x, y, z, 1).applyMatrix4(view.matrix).applyMatrix4(view.projection);
  return v4.w > 0 ? [v4.x / v4.w, v4.y / v4.w, true] : [-v4.x / v4.w, -v4.y / v4.w, false];
}
function hud(ctx, s, p, vp, view, now, reduced, count) {
  const k = vp.h / 720 * (count > 2 ? 1.25 : count > 1 ? 1.3 : 1), cx = vp.x + vp.w / 2;
  ctx.save(); ctx.beginPath(); ctx.rect(vp.x, vp.y, vp.w, vp.h); ctx.clip();
  // Rings and place, top left.
  const place = [...s.pilots].sort((a, b) => (b.next - a.next) || ((a.finished ?? 1e9) - (b.finished ?? 1e9))).findIndex(o => o.id === p.id) + 1;
  ctx.strokeStyle = GOLD; ctx.lineWidth = 4 * k; ctx.beginPath(); ctx.arc(vp.x + 46 * k, vp.y + 52 * k, 15 * k, 0, TAU); ctx.stroke();
  shadowText(ctx, `${Math.min(p.next + 1, s.gates.length)}/${s.gates.length}`, vp.x + 72 * k, vp.y + 52 * k, 34 * k, 900, '#ffffff');
  if (count > 1) shadowText(ctx, p.name, vp.x + 32 * k, vp.y + 88 * k, 17 * k, 900, p.color || '#fff');
  else text(ctx, 'RINGS', vp.x + 32 * k, vp.y + 86 * k, 12 * k, 900, 'rgba(255,255,255,.85)');
  if (s.pilots.length > 1) shadowText(ctx, ordinal(place), vp.x + 32 * k, vp.y + 116 * k, 22 * k, 900, place === 1 ? GOLD : '#ffffff');
  // Clock and medal, top centre and right.
  const time = p.total ?? Math.max(0, (s.time || 0) + (p.penalty || 0) - (p.popped || 0) - (p.dared || 0) * 2);
  shadowText(ctx, clock(time), cx, vp.y + 50 * k, 36 * k, 900, '#ffffff', 'center');
  if (p.penalty) text(ctx, `+${p.penalty.toFixed(1)} s`, cx, vp.y + 80 * k, 13 * k, 900, '#ff9a9a', 'center');
  const target = MEDALS.find(([m]) => time <= (s.medals?.[m] ?? 0));
  if (count < 3) {
    const label = target ? `${target[0].toUpperCase()} UNDER ${clock(s.medals[target[0]])}` : 'NO MEDAL';
    ctx.font = `900 ${13 * k}px ${FONT}`; const lw = ctx.measureText(label).width;
    ctx.fillStyle = target?.[1] || 'rgba(255,255,255,.3)'; ctx.beginPath(); ctx.arc(vp.x + vp.w - 40 * k - lw - 16 * k, vp.y + 50 * k, 8 * k, 0, TAU); ctx.fill();
    text(ctx, label, vp.x + vp.w - 40 * k, vp.y + 50 * k, 13 * k, 900, target?.[1] || 'rgba(255,255,255,.6)', 'right');
  }
  shadowText(ctx, `${Math.round((p.speed || 0) * 1.8)}`, vp.x + vp.w - 30 * k, vp.y + vp.h - 62 * k, 30 * k, 900, '#ffffff', 'right');
  text(ctx, 'KM/H', vp.x + vp.w - 30 * k, vp.y + vp.h - 36 * k, 11 * k, 900, 'rgba(255,255,255,.8)', 'right');
  // The next ring, when it is off screen.
  const g = s.gates[p.next];
  if (g && p.finished == null && s.phase === 'play') {
    let [nx, ny, front] = project(view, g.x, g.y, g.z);
    if (!front || Math.abs(nx) > .9 || Math.abs(ny) > .85) {
      const angle = Math.atan2(-ny * vp.h, nx * vp.w), rx = vp.w * .42, ry = vp.h * .38;
      const r = Math.min(rx / Math.abs(Math.cos(angle) || 1e-6), ry / Math.abs(Math.sin(angle) || 1e-6));
      ctx.save(); ctx.translate(cx + Math.cos(angle) * r, vp.y + vp.h / 2 + Math.sin(angle) * r); ctx.rotate(angle);
      ctx.globalAlpha = reduced ? 1 : .8 + Math.sin(now * 6) * .2; ctx.fillStyle = GOLD; ctx.strokeStyle = 'rgba(70,40,0,.55)'; ctx.lineWidth = 3 * k; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(22 * k, 0); ctx.lineTo(-11 * k, -16 * k); ctx.lineTo(-4 * k, 0); ctx.lineTo(-11 * k, 16 * k); ctx.closePath(); ctx.stroke(); ctx.fill();
      ctx.restore();
    }
  }
  // The next ring's red dare ring: what it is worth, beside it.
  const dare = g?.dare;
  if (dare && p.finished == null && s.phase === 'play') {
    const [nx, ny, front] = project(view, dare.x, dare.y + dare.r + 7, dare.z), dist = Math.hypot(dare.x - p.x, dare.z - p.z);
    if (front && Math.abs(nx) < .92 && Math.abs(ny) < .9 && dist > 25) {
      const size = clamp(620 / dist, .75, 1.35) * 18 * k, x = cx + nx * vp.w / 2, y = vp.y + vp.h / 2 - ny * vp.h / 2;
      ctx.font = `900 ${size}px ${FONT}`; const w = ctx.measureText('−2 s').width + size;
      pill(ctx, x - w / 2, y - size * .75, w, size * 1.5, 'rgba(255,40,80,.92)');
      text(ctx, '−2 s', x, y, size, 900, '#ffffff', 'center');
    }
  }
  // Other pilots' names over their planes.
  for (const o of s.pilots) {
    if (o.id === p.id || o.retired) continue;
    const [nx, ny, front] = project(view, o.x, o.y + 6, o.z), d = Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z);
    if (!front || Math.abs(nx) > 1 || Math.abs(ny) > 1 || d > 1400) continue;
    text(ctx, o.name, cx + nx * vp.w / 2, vp.y + vp.h / 2 - ny * vp.h / 2, Math.max(11, 15 * k * clamp(400 / d, .6, 1.2)), 900, o.color || '#ffffff', 'center');
  }
  // The moment: through, missed, a drone, a bump. Explained in a few words.
  const last = p.lastGate, recent = last && (s.time || 0) - last.t < .9;
  if (recent && p.finished == null) {
    const age = (s.time || 0) - last.t, pass = last.result === 'pass', dared = last.result === 'dare';
    ctx.save(); ctx.globalAlpha = 1 - age / .9;
    shadowText(ctx, dared ? 'RED RING −2 S!' : pass ? 'THROUGH!' : 'MISSED +3 S', cx, vp.y + vp.h * .26, (pass || dared ? 46 : 36) * k * (reduced ? 1 : 1 + Math.max(0, .2 - age)), 900, dared ? '#ff8aa4' : pass ? '#7dffb2' : '#ff7070', 'center');
    ctx.restore();
  } else if (p.notice && p.notice.until > (s.time || 0) && /DRONE|BUILDING|GROUND|BACK/.test(p.notice.text)) {
    const words = p.notice.text.replace('DRONE POPPED -1S', 'DRONE −1 S').replace('HIT A BUILDING +1.5S', 'BUMPED A BUILDING +1.5 S').replace('GROUND HIT +1.5S', 'TOO LOW +1.5 S').replace('BACK ON COURSE +3S', 'BACK ON COURSE +3 S');
    shadowText(ctx, words, cx, vp.y + vp.h * .3, 22 * k, 900, /DRONE/.test(words) ? '#ffc2ea' : '#ffd29a', 'center');
  }
  if (p.lifting > .6 && p.finished == null && !recent) {pill(ctx, cx - 70 * k, vp.y + vp.h * .36, 140 * k, 26 * k, 'rgba(255,177,61,.9)'); text(ctx, 'PULLING UP', cx, vp.y + vp.h * .36 + 13 * k, 12 * k, 900, '#1a1430', 'center');}
  if (p.finished != null && s.phase !== 'end') {
    pill(ctx, cx - 210 * k, vp.y + vp.h * .38, 420 * k, 70 * k, 'rgba(10,8,26,.82)');
    shadowText(ctx, `FINISHED ${clock(p.total)}`, cx, vp.y + vp.h * .38 + 28 * k, 28 * k, 900, GOLD, 'center');
    text(ctx, `${p.passed}/${s.gates.length} rings · ${p.dared || 0} red · ${p.popped} drones`, cx, vp.y + vp.h * .38 + 54 * k, 13 * k, 800, '#e8e8f0', 'center');
  }
  if (count === 1) controller(ctx, p, vp, k, s);
  ctx.restore();
}

// What the phone sends, bottom left (one person): the phone's tilt, the speed lever, the keys.
function controller(ctx, p, vp, k, s) {
  const input = p.input || {x: 0, y: 0, throttle: 0, keys: []}, mode = p.controllerMode || 'flight';
  const tilt = p.motion?.tilt, ok = !p.motion || tilt === 'on' && p.motion.receiving;
  const x0 = vp.x + 34 * k, y0 = vp.y + vp.h - 98 * k;
  pill(ctx, x0 - 12 * k, y0 - 40 * k, 250 * k, 80 * k, 'rgba(8,8,26,.55)');
  ctx.save(); ctx.translate(x0 + 40 * k, y0 - 2 * k); ctx.rotate(input.x * 40 * Math.PI / 180); ctx.scale(k, k * (1 - Math.abs(input.y) * .28));
  ctx.fillStyle = ok ? '#f6fbff' : 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.roundRect(-34, -18, 68, 36, 8); ctx.fill();
  ctx.fillStyle = ok ? '#30335f' : '#8a8aa8'; ctx.beginPath(); ctx.roundRect(-28, -12, 56, 24, 4); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
  ctx.restore();
  if (Math.abs(input.y) > .08) {
    const up = input.y > 0, len = (9 + Math.abs(input.y) * 15) * k, ax = x0 + 92 * k, tip = up ? -len : len;
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(ax, y0 + tip); ctx.lineTo(ax - 7 * k, y0 + tip * .45); ctx.lineTo(ax + 7 * k, y0 + tip * .45); ctx.fill();
  }
  const lx = x0 + 112 * k, top = y0 - 28 * k, h = 44 * k, t = clamp(p.throttle ?? 0, 0, 1);
  ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.beginPath(); ctx.roundRect(lx - 3 * k, top, 6 * k, h, 3 * k); ctx.fill();
  ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(lx - 9 * k, top + h * (1 - t) - 4 * k, 18 * k, 8 * k, 4 * k); ctx.fill();
  text(ctx, 'SPEED', lx, y0 + 28 * k, 9 * k, 900, 'rgba(255,255,255,.7)', 'center');
  const label = tilt === 'on' && p.motion.receiving ? 'TILT ON' : tilt === 'off' || tilt === 'needs-permission' ? 'TILT OFF' : tilt === 'denied' ? 'TILT OFF' : tilt ? 'TILT' : 'READY';
  ctx.fillStyle = ok ? '#7ef0a8' : '#ffc46b'; ctx.beginPath(); ctx.arc(lx + 28 * k, y0 - 14 * k, 4.5 * k, 0, TAU); ctx.fill();
  text(ctx, label, lx + 38 * k, y0 - 14 * k, 12 * k, 900, '#ffffff');
  const names = ['FIRE', 'BRAKE', 'STEADY', 'BOOST'], lit = (input.keys || []).map(i => names[i]).filter(Boolean).join(' ');
  if (lit) text(ctx, lit, lx + 28 * k, y0 + 10 * k, 11 * k, 900, GOLD);
  // One line when the phone needs a hand.
  if (!ok && s.phase !== 'end') {
    const line = tilt === 'denied' ? 'Allow motion in the browser settings, then tap TAP FOR TILT. Or drag the dial.' : tilt === 'on' ? 'Tilt is on. Move your phone a little.' : tilt === 'unavailable' ? 'Drag the dial on your phone to fly.' : 'Tap TAP FOR TILT on your phone, or drag the dial.';
    ctx.font = `700 ${18 * k}px ${FONT}`; const w = ctx.measureText(line).width + 44 * k;
    pill(ctx, vp.x + vp.w / 2 - w / 2, vp.y + vp.h - 62 * k, w, 38 * k, 'rgba(255,240,214,.95)');
    text(ctx, line, vp.x + vp.w / 2, vp.y + vp.h - 43 * k, 18 * k, 700, '#1a1430', 'center');
  }
}

// Countdown, pause and results, over the whole screen; then the scene's toasts and confetti.
function overlay(ctx, s, width, height, now, options) {
  const scale = Math.min(width / 1280, height / 720);
  ctx.save(); ctx.translate((width - 1280 * scale) / 2, (height - 720 * scale) / 2); ctx.scale(scale, scale);
  if (s.phase === 'countdown') {
    const n = Math.max(1, Math.ceil(s.countdown - 1e-6)), t = clamp(n - s.countdown, 0, 1);
    ctx.save(); ctx.globalAlpha = t > .85 ? (1 - t) / .15 : 1; ctx.translate(640, 330); ctx.scale(1.6 - Math.min(t, .2) * 3, 1.6 - Math.min(t, .2) * 3);
    shadowText(ctx, n, 0, 0, 120, 900, '#ffffff', 'center'); ctx.restore();
    shadowText(ctx, 'Fly through the gold ring', 640, 210, 24, 800, '#ffffff', 'center');
    if (s.gates?.some(g => g.dare)) {
      // Under the plane, on a plate: the fork rule, readable over the city.
      const rule = 'Small red ring beside it? Thread it for −2 s. Miss both: +3 s';
      ctx.font = `800 22px ${FONT}`; const w = ctx.measureText(rule).width + 44;
      pill(ctx, 640 - w / 2, 572, w, 40, 'rgba(10,8,26,.82)');
      text(ctx, rule, 640, 592, 22, 800, '#ffb3c3', 'center');
    }
  } else if (s.phase === 'play' && s.time < .9) {
    ctx.save(); ctx.globalAlpha = 1 - s.time / .9; shadowText(ctx, 'GO!', 640, 330, 110, 900, GOLD, 'center'); ctx.restore();
  }
  if (s.paused && s.phase !== 'end') {
    ctx.fillStyle = 'rgba(8,8,24,.45)'; ctx.fillRect(0, 0, 1280, 720);
    pill(ctx, 430, 314, 420, 84, 'rgba(255,250,240,.96)');
    text(ctx, 'Paused', 640, 342, 26, 800, '#1a1430', 'center'); text(ctx, 'Press START on your phone, or reconnect, to fly on.', 640, 374, 15, 600, '#4a4560', 'center');
  }
  if (s.phase === 'end') {
    const r = s.result || {}, people = s.pilots.filter(p => !p.bot), solo = people.length === 1, me = people[0];
    const medal = solo && me ? (r.scores || []).find(x => x.id === me.id)?.medal : null, winner = s.pilots.find(p => p.id === r.winner);
    ctx.fillStyle = 'rgba(8,8,24,.6)'; ctx.fillRect(0, 0, 1280, 720);
    const rows = (r.scores || []).slice(0, 4), top = 330 - rows.length * 22;
    shadowText(ctx, medal ? `${medal.toUpperCase()} MEDAL!` : winner ? `${String(winner.name).toUpperCase()} WINS!` : 'OUT OF TIME', 640, top - 40, 54, 900, medal === 'silver' ? '#d6dde8' : medal === 'bronze' ? '#e19a62' : GOLD, 'center');
    rows.forEach((row, i) => {
      const y = top + 30 + i * 46, p = s.pilots.find(o => o.id === row.id);
      pill(ctx, 400, y - 19, 480, 38, i === 0 ? 'rgba(255,200,61,.22)' : 'rgba(255,255,255,.1)');
      text(ctx, `${i + 1}`, 428, y, 18, 900, '#ffffff', 'center');
      text(ctx, row.name, 452, y, 18, 800, p?.color || '#ffffff');
      text(ctx, row.time != null ? clock(row.time) : `${row.passed} rings`, 860, y, 18, 900, '#ffffff', 'right');
      if (row.dared) text(ctx, `${row.dared} red`, 760, y, 15, 900, '#ff8aa4', 'right');
    });
    text(ctx, `Gold under ${clock(s.medals?.gold || 0)} · missed ring +3 s · drone −1 s · red ring −2 s`, 640, top + 30 + rows.length * 46 + 10, 15, 700, 'rgba(255,255,255,.75)', 'center');
    text(ctx, 'Press START on your phone to play again.', 640, top + 30 + rows.length * 46 + 46, 18, 800, '#ffffff', 'center');
  }
  if (options.fx?.draw) {ctx.save(); options.fx.draw('top', ctx); ctx.restore();}
  ctx.restore();
}
