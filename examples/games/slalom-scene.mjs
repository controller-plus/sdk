// Sky Slalom's TV: an air race at high noon through a red-rock canyon. Sandstone mesas rise on
// both sides of a dry riverbed; the course is a line of inflatable striped hoops tethered to the
// sand, the next one yellow and black, the one after it white and red. Every plane trails race
// smoke, and the balloons along the way are there to be popped. One view per person (full
// screen, two stacked or four quadrants), each with a race-board HUD.
//
// Cheap to draw: the canyon is one instanced mesh whose rock layers, erosion and facets are
// painted by its shader (no textures, no per-mesa draw calls), the sand and the riverbed are a
// shader too, nothing is allocated per frame in the hot paths, and the WebGL buffer is capped at
// 1920 x 1080. The simulation's world has +x to the pilot's right on screen, so the renderer
// mirrors x into Three.js's right-handed space.
import * as T from '../../vendor/three/three.module.min.js';
import {slalomMenu} from './flight.mjs';
import {drawMenu, menuFoot} from './pause-menu.mjs';
import {createKit, skyDome, puffMesh, puffTexture, glowTexture, buildPlane} from './flight-art.mjs';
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

// High sun a little behind the left shoulder at the start, so the mesas have a lit face and a
// cool shadowed face.
const SUN = new T.Vector3(.42, .78, -.46).normalize();
const SKY = {top: '#0b4fc4', horizon: '#a9d4ef', glow: '#fff6e0', fog: '#eed6b8'};
const FONT = '"Avenir Next Condensed", "DIN Condensed", "Arial Narrow", "Avenir Next", system-ui, sans-serif';
// Race colours: hazard yellow and ink black for what to fly through now, white and signal red
// for what comes after, sand cream for the boards.
const YELLOW = '#ffd21f', INK = '#17131c', RED = '#e8432a', CREAM = '#fbf1de', TAU = Math.PI * 2;
// The red dare rings: a hotter, pinker red than the hoops' signal red, so the two never blur.
const DARE_RED = '#ff2d55';
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const MEDALS = [['gold', '#ffd166'], ['silver', '#d6dde8'], ['bronze', '#e19a62']];
const BALLOONS = ['#e8432a', '#1f6fe0', '#ffd21f', '#f6f1e6', '#ff7a2f'];
const TRAIL = 44, TRAIL_STEP = .03, STREAKS = 70;

// Value noise, shared by the rock and the sand.
const NOISE = `float h3(vec3 p){return fract(sin(dot(p,vec3(127.1,311.7,74.7)))*43758.5453);}
  float vn(vec3 p){vec3 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);
    return mix(mix(mix(h3(i),h3(i+vec3(1,0,0)),f.x),mix(h3(i+vec3(0,1,0)),h3(i+vec3(1,1,0)),f.x),f.y),
               mix(mix(h3(i+vec3(0,0,1)),h3(i+vec3(1,0,1)),f.x),mix(h3(i+vec3(0,1,1)),h3(i+vec3(1,1,1)),f.x),f.y),f.z);}`;

export function createRenderer({maxPixels = 1920 * 1080, sound = null} = {}) {
  // The first person's engine and wind; the scene already plays the ring, balloon and bump sounds.
  const audio = createPlaneSound({sound}), engine = {connected: true, throttle: 0, boosting: false, speed: 0, ringBoost: 0, eventId: 0, flareId: 0, impact: {id: 0}, flares: []};
  const engineState = {id: 'sky-slalom', paused: false, vehicle: engine};
  const canvas = document.createElement('canvas');
  const renderer = new T.WebGLRenderer({canvas, antialias: true, alpha: false, powerPreference: 'high-performance'});
  renderer.setPixelRatio(1); renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.02;
  renderer.autoClear = false; renderer.setScissorTest(true);
  const kit = createKit(T), world = new T.Scene(), camera = new T.PerspectiveCamera(60, 16 / 9, 1.5, 4200);
  world.fog = new T.Fog(SKY.fog, 800, 3600);
  world.add(new T.HemisphereLight('#bcd6ff', '#c08a5a', 1.25));
  const sun = new T.DirectionalLight('#fff0d8', 2.3); sun.position.copy(SUN).multiplyScalar(100); world.add(sun);
  const sky = skyDome(kit, {top: SKY.top, horizon: SKY.horizon, glow: SKY.glow, sun: SUN.toArray(), radius: 3800});
  sky.material.toneMapped = false; world.add(sky);
  const fogUniforms = () => T.UniformsUtils.merge([T.UniformsLib.fog]);

  // ---------------------------------------------------------------- the canyon
  // One rough box per block, pushed about by noise so no two mesas share a silhouette. The
  // noise depends only on the vertex's place in the world, so the faces stay closed. Rock
  // layers follow the altitude across the whole canyon, as real strata do.
  const rockGeometry = kit.geo(new T.BoxGeometry(1, 1, 1, 2, 5, 2).translate(0, .5, 0));
  const seeds = new T.InstancedBufferAttribute(new Float32Array(9000), 1);
  rockGeometry.setAttribute('aSeed', seeds);
  const rockMaterial = kit.mat(new T.ShaderMaterial({
    fog: true,
    uniforms: {...fogUniforms(), sun: {value: SUN.clone()}},
    vertexShader: `attribute float aSeed; varying vec3 vWorld; varying vec3 vTint; varying float vSeed; varying float vRoof;
      ${NOISE}
      #include <fog_pars_vertex>
      void main(){
        vec3 scale=vec3(length(instanceMatrix[0].xyz),length(instanceMatrix[1].xyz),length(instanceMatrix[2].xyz));
        vec3 p=position; p.xz*=1.+.24*pow(1.-p.y,3.);
        vec4 w=modelMatrix*instanceMatrix*vec4(p,1.);
        float amp=min(7.,min(scale.x,scale.z)*.17);
        vec3 q=w.xyz*.045;
        w.x+=(vn(q)-.5)*amp*2.; w.z+=(vn(q+17.3)-.5)*amp*2.;
        w.y+=(vn(q+41.1)-.5)*amp*.5*position.y;
        vWorld=w.xyz; vTint=instanceColor; vSeed=aSeed; vRoof=step(.99,position.y)*step(.5,normal.y);
        vec4 mvPosition=viewMatrix*w;
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform vec3 sun; varying vec3 vWorld; varying vec3 vTint; varying float vSeed; varying float vRoof;
      ${NOISE}
      #include <fog_pars_fragment>
      vec3 layer(float i){
        float r=fract(sin(i*91.7)*4375.85);
        return r<.32?vec3(.74,.31,.17):r<.6?vec3(.86,.46,.25):r<.8?vec3(.6,.22,.13):r<.93?vec3(.93,.7,.47):vec3(.95,.84,.66);
      }
      void main(){
        vec3 n=normalize(cross(dFdx(vWorld),dFdy(vWorld)));
        float y=vWorld.y+(vn(vec3(vWorld.xz*.012,3.))-.5)*16.;
        float id=floor(y/9.), f=fract(y/9.);
        vec3 col=mix(layer(id),layer(id+1.),smoothstep(.82,1.,f));
        col*=1.-.22*smoothstep(.9,1.,f)*(1.-smoothstep(.97,1.,f));
        // Vertical streaks of desert varnish.
        float streak=vn(vec3((vWorld.x+vWorld.z)*.22,vWorld.y*.018,vSeed));
        col*=.86+.22*streak;
        col*=vTint;
        float top=smoothstep(.75,.9,n.y);
        vec3 cap=vec3(.84,.58,.36)*(.9+.2*vn(vec3(vWorld.xz*.15,1.)));
        float scrub=step(.8,vn(vec3(vWorld.xz*.55,7.)));
        cap=mix(cap,vec3(.42,.43,.26),scrub*.75);
        col=mix(col,cap,top);
        float d=max(dot(n,sun),0.);
        vec3 light=mix(vec3(.5,.5,.78),vec3(1.16,1.04,.9),d);
        light*=.82+.18*smoothstep(0.,26.,vWorld.y);
        col*=light;
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  }));
  rockMaterial.extensions = {derivatives: true};
  const canyon = new T.InstancedMesh(rockGeometry, rockMaterial, 9000); canyon.frustumCulled = false; canyon.count = 0;
  canyon.setColorAt(0, new T.Color('#ffffff')); world.add(canyon);
  // Sand, with scrub and pebbles that give the ground a sense of speed close up.
  const ground = new T.Mesh(kit.geo(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), kit.mat(new T.ShaderMaterial({
    fog: true,
    uniforms: {...fogUniforms()},
    vertexShader: `varying vec2 vWorld;
      #include <fog_pars_vertex>
      void main(){vec4 w=modelMatrix*vec4(position,1.); vWorld=w.xz; vec4 mvPosition=viewMatrix*w; gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `varying vec2 vWorld;
      ${NOISE}
      #include <fog_pars_fragment>
      void main(){
        float big=vn(vec3(vWorld*.006,0.)), mid=vn(vec3(vWorld*.04,2.));
        vec3 col=mix(vec3(.86,.6,.39),vec3(.95,.74,.5),big);
        col*=.9+.14*mid;
        float fade=1.-smoothstep(.15,.9,fwidth(vWorld.x)*.12);
        vec2 cell=floor(vWorld/7.), f=fract(vWorld/7.)-.5;
        float r=h3(vec3(cell,5.)), bush=step(.86,r)*(1.-smoothstep(.12,.24,length(f-vec2(r-.5,fract(r*13.)-.5)*.4)));
        col=mix(col,vec3(.38,.38,.22),bush*.85*fade);
        float ripple=sin(vWorld.x*.35+vWorld.y*.12+mid*6.)*.5+.5;
        col*=1.-.05*ripple*fade;
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  })));
  world.add(ground);
  // The dry riverbed under the course: pale cracked clay with darker banks.
  const wash = new T.Mesh(kit.geo(new T.BufferGeometry()), kit.mat(new T.ShaderMaterial({
    fog: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    uniforms: {...fogUniforms()},
    vertexShader: `attribute float aAcross; varying float vAcross; varying vec2 vWorld;
      #include <fog_pars_vertex>
      void main(){vAcross=aAcross; vec4 w=modelMatrix*vec4(position,1.); vWorld=w.xz; vec4 mvPosition=viewMatrix*w; gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `varying float vAcross; varying vec2 vWorld;
      ${NOISE}
      #include <fog_pars_fragment>
      void main(){
        float a=abs(vAcross);
        vec3 clay=vec3(.96,.86,.7)*(.93+.1*vn(vec3(vWorld*.05,4.)));
        vec2 c=vWorld*.09; vec2 g=abs(fract(c+vn(vec3(c*.7,9.))*.6)-.5);
        float crack=1.-smoothstep(.0,.035,min(g.x,g.y));
        float fade=1.-smoothstep(.1,.6,fwidth(vWorld.x)*.12);
        clay*=1.-.18*crack*fade;
        vec3 bank=vec3(.66,.4,.24);
        vec3 col=mix(clay,bank,smoothstep(.62,.86,a));
        float alpha=1.-smoothstep(.86,1.,a);
        gl_FragColor=vec4(col,alpha);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
    transparent: true, depthWrite: false,
  })));
  wash.frustumCulled = false; world.add(wash);
  const glowTex = glowTexture(kit), puffTex = puffTexture(kit);
  const clouds = puffMesh(kit, 40, {light: '#ffffff', shade: '#b9c4df', texture: puffTex}); world.add(clouds);

  // ---------------------------------------------------------------- hoops, tethers, shadows
  // An inflatable hoop with painted stripes. Next: hazard yellow and black. After: white and
  // signal red. Later: faded cream, thinner, so the eye goes to the next one first.
  const ringGeo = kit.geo(new T.TorusGeometry(1, .095, 12, 96));
  const hoop = (a, b, glow) => kit.mat(new T.ShaderMaterial({
    fog: true,
    uniforms: {...fogUniforms(), a: {value: new T.Color(a)}, b: {value: new T.Color(b)}, glow: {value: glow}, sun: {value: SUN.clone()}},
    vertexShader: `varying vec2 vUv; varying vec3 vNormal;
      #include <fog_pars_vertex>
      void main(){vUv=uv; vNormal=normalize(mat3(modelMatrix)*normal); vec4 mvPosition=modelViewMatrix*vec4(position,1.); gl_Position=projectionMatrix*mvPosition;
      #include <fog_vertex>
      }`,
    fragmentShader: `uniform vec3 a; uniform vec3 b; uniform float glow; uniform vec3 sun; varying vec2 vUv; varying vec3 vNormal;
      #include <fog_pars_fragment>
      void main(){
        float s=step(.5,fract(vUv.x*14.));
        vec3 col=mix(a,b,s);
        float d=max(dot(normalize(vNormal),sun),0.);
        col*=mix(.62,1.15,d)+glow;
        // A soft seam of shine along the top of the tube.
        col+=vec3(.25)*pow(d,12.);
        gl_FragColor=vec4(col,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  }));
  const ringMats = {next: hoop('#ffd21f', '#1a1720', .25), after: hoop('#fff8ec', '#e8432a', .08), later: hoop('#e9d9bd', '#c9a27c', 0)};
  // The red dare rings beside some hoops: smaller, fatter and solid signal red with a dark band,
  // so they never read as the white-and-red hoop after next. Bright when they are the next choice.
  const dareMats = {next: hoop(DARE_RED, '#6e0a1a', .35), later: hoop('#c45560', '#6e2430', 0)};
  const dareGeo = kit.geo(new T.TorusGeometry(1, .16, 12, 64)), dares = [];
  // A sight that closes in on the next hoop, so the eye always finds it.
  const sightMat = kit.mat(new T.MeshBasicMaterial({color: '#fffbe8', transparent: true, opacity: .6, depthWrite: false, fog: false}));
  const sight = new T.Mesh(kit.geo(new T.TorusGeometry(1, .018, 6, 72)), sightMat); sight.visible = false; world.add(sight);
  const rings = [];
  const tethers = new T.LineSegments(kit.geo(new T.BufferGeometry()), kit.mat(new T.LineBasicMaterial({color: '#3b2a22', transparent: true, opacity: .75})));
  tethers.frustumCulled = false; world.add(tethers);
  const shadows = new T.InstancedMesh(kit.geo(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2)), kit.mat(new T.MeshBasicMaterial({color: '#5a2c18', map: glowTex, transparent: true, opacity: .42, depthWrite: false})), 64);
  shadows.frustumCulled = false; shadows.count = 0; world.add(shadows);

  // ---------------------------------------------------------------- balloons, shots, effects
  const balloonBodies = new T.InstancedMesh(kit.geo(new T.SphereGeometry(1, 16, 12)), kit.mat(new T.MeshStandardMaterial({color: '#ffffff', roughness: .28, metalness: 0})), 40);
  const balloonStrings = new T.InstancedMesh(kit.geo(new T.CylinderGeometry(.05, .05, 1, 4).translate(0, -.5, 0)), kit.mat(new T.MeshBasicMaterial({color: '#3b2a22'})), 40);
  for (let i = 0; i < 40; i++) balloonBodies.setColorAt(i, new T.Color('#ffffff'));
  balloonBodies.frustumCulled = balloonStrings.frustumCulled = false; world.add(balloonBodies, balloonStrings);
  const shots = new T.InstancedMesh(kit.geo(new T.CylinderGeometry(.35, .35, 1, 6).rotateX(Math.PI / 2)), kit.mat(new T.MeshBasicMaterial({color: '#ffffff'})), 64);
  shots.frustumCulled = false; for (let i = 0; i < 64; i++) shots.setColorAt(i, new T.Color('#ffffff')); world.add(shots);
  // Confetti and dust: one points cloud, normal blending so it reads on the bright sky.
  const SPARKS = 4 * 48, sparkPositions = new Float32Array(SPARKS * 3), sparkColors = new Float32Array(SPARKS * 4), sparkGeometry = kit.geo(new T.BufferGeometry());
  sparkGeometry.setAttribute('position', new T.BufferAttribute(sparkPositions, 3).setUsage(T.DynamicDrawUsage));
  sparkGeometry.setAttribute('color', new T.BufferAttribute(sparkColors, 4).setUsage(T.DynamicDrawUsage));
  const sparks = new T.Points(sparkGeometry, kit.mat(new T.PointsMaterial({size: 1.3, map: glowTex, vertexColors: true, transparent: true, depthWrite: false, fog: false})));
  sparks.frustumCulled = false; world.add(sparks);
  const bursts = Array.from({length: 4}, () => {const m = new T.Mesh(ringGeo, kit.mat(new T.MeshBasicMaterial({color: YELLOW, transparent: true, opacity: 0, depthWrite: false}))); m.visible = false; world.add(m); return m;});
  const CONFETTI = [[1, .82, .12], [.09, .08, .11], [1, .98, .93]], RUBBER = new T.Color(), WHITE = new T.Color('#ffffff'), DUST = new T.Color('#c99d6e');

  // ---------------------------------------------------------------- race smoke
  // Each plane leaves a white trail: points that grow and fade with age. Sizes are in world units.
  const smokeCount = 4 * TRAIL, smokePos = new Float32Array(smokeCount * 3), smokeSize = new Float32Array(smokeCount), smokeAlpha = new Float32Array(smokeCount), smokeTint = new Float32Array(smokeCount * 3);
  const smokeGeometry = kit.geo(new T.BufferGeometry());
  smokeGeometry.setAttribute('position', new T.BufferAttribute(smokePos, 3).setUsage(T.DynamicDrawUsage));
  smokeGeometry.setAttribute('aSize', new T.BufferAttribute(smokeSize, 1).setUsage(T.DynamicDrawUsage));
  smokeGeometry.setAttribute('aAlpha', new T.BufferAttribute(smokeAlpha, 1).setUsage(T.DynamicDrawUsage));
  smokeGeometry.setAttribute('aTint', new T.BufferAttribute(smokeTint, 3).setUsage(T.DynamicDrawUsage));
  const smokeMaterial = kit.mat(new T.ShaderMaterial({
    transparent: true, depthWrite: false,
    uniforms: {map: {value: puffTex}, scale: {value: 400}},
    vertexShader: `attribute float aSize; attribute float aAlpha; attribute vec3 aTint; uniform float scale; varying float vAlpha; varying vec3 vTint;
      void main(){vAlpha=aAlpha; vTint=aTint; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=clamp(aSize*scale/-mv.z,1.,120.); vAlpha*=smoothstep(10.,30.,-mv.z); gl_Position=projectionMatrix*mv;}`,
    fragmentShader: `uniform sampler2D map; varying float vAlpha; varying vec3 vTint;
      void main(){vec4 t=texture2D(map,gl_PointCoord); gl_FragColor=vec4(vTint,t.a*vAlpha*1.6); if(gl_FragColor.a<.01) discard;
        #include <colorspace_fragment>
      }`,
  }));
  const smoke = new T.Points(smokeGeometry, smokeMaterial); smoke.frustumCulled = false; world.add(smoke);
  const trails = new Map();

  // ---------------------------------------------------------------- speed streaks
  // Wind-blown grit around the camera, drawn as short lines along the flight: the faster, the longer.
  const streakPos = new Float32Array(STREAKS * 6), streakCol = new Float32Array(STREAKS * 8), streakSeeds = [];
  const streakGeometry = kit.geo(new T.BufferGeometry());
  streakGeometry.setAttribute('position', new T.BufferAttribute(streakPos, 3).setUsage(T.DynamicDrawUsage));
  streakGeometry.setAttribute('color', new T.BufferAttribute(streakCol, 4).setUsage(T.DynamicDrawUsage));
  const streaks = new T.LineSegments(streakGeometry, kit.mat(new T.LineBasicMaterial({vertexColors: true, transparent: true, depthWrite: false, fog: false})));
  streaks.frustumCulled = false; world.add(streaks);
  let streakRand = 1;
  const rand = () => ((streakRand = (streakRand * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < STREAKS; i++) streakSeeds.push({x: 0, y: 0, z: 0, born: false});

  // ---------------------------------------------------------------- pilots
  const planes = new Map();
  function planeFor(p) {
    let model = planes.get(p.id);
    if (!model) {
      const color = new T.Color(p.color || '#ffc63d');
      model = buildPlane(kit, {body: '#' + color.getHexString(), accent: '#1a1720', trim: '#fff8ec', canopy: '#2b4a6f'});
      world.add(model.group); planes.set(p.id, model);
    }
    return model;
  }

  let courseKey = '', stats = {}, disposed = false, attached = null, lastTime = null;
  const cams = new Map(), q = new T.Quaternion(), v = new T.Vector3(), m4 = new T.Matrix4(), s3 = new T.Vector3(), c3 = new T.Color();
  const zAxis = new T.Vector3(0, 0, 1), xAxis = new T.Vector3(1, 0, 0), dir = new T.Vector3(), upv = new T.Vector3(), fwd = new T.Vector3();
  function buildCanyon(s) {
    const course = courseOf(s);
    if (course.key === courseKey) return course;
    courseKey = course.key;
    const {bounds} = course, warm = new T.Color('#fff1e6'), cool = new T.Color('#e8d2c8'), pale = new T.Color('#fff6e8');
    let n = 0;
    for (let i = Math.floor(bounds.minX / BLOCK); i <= Math.ceil(bounds.maxX / BLOCK) && n < 9000; i++)
      for (let j = Math.floor(bounds.minZ / BLOCK); j <= Math.ceil(bounds.maxZ / BLOCK) && n < 9000; j++) {
        const b = block(course, i, j);
        if (!b) continue;
        m4.makeScale(b.w, b.h, b.d).setPosition(-b.x, 0, b.z); canyon.setMatrixAt(n, m4);
        canyon.setColorAt(n, c3.copy(pale).lerp(b.tint > .5 ? warm : cool, Math.abs(b.tint - .5) * 2));
        seeds.array[n] = b.lit * 97; n++;
      }
    canyon.count = n; canyon.instanceMatrix.needsUpdate = true; canyon.instanceColor.needsUpdate = true; seeds.needsUpdate = true;
    ground.position.set(-(bounds.minX + bounds.maxX) / 2, 0, (bounds.minZ + bounds.maxZ) / 2);
    ground.scale.set(bounds.maxX - bounds.minX + 6000, 1, bounds.maxZ - bounds.minZ + 6000);
    // The riverbed: a smooth strip along the course line.
    const curve = new T.CatmullRomCurve3(course.points.map(([x, z]) => new T.Vector3(-x, 0, z)), false, 'centripetal');
    const N = 420, pts = curve.getSpacedPoints(N), positions = new Float32Array((N + 1) * 6), across = new Float32Array((N + 1) * 2), index = [];
    for (let k = 0; k <= N; k++) {
      const a = pts[Math.max(0, k - 1)], b = pts[Math.min(N, k + 1)], dx = b.x - a.x, dz = b.z - a.z, l = Math.hypot(dx, dz) || 1;
      const width = 46 + 16 * Math.sin(k * .09) + 8 * Math.sin(k * .31), nx = -dz / l * width, nz = dx / l * width;
      positions.set([pts[k].x + nx, .2, pts[k].z + nz, pts[k].x - nx, .2, pts[k].z - nz], k * 6); across.set([-1, 1], k * 2);
      if (k < N) index.push(k * 2, k * 2 + 1, k * 2 + 2, k * 2 + 1, k * 2 + 3, k * 2 + 2);
    }
    wash.geometry.setAttribute('position', new T.BufferAttribute(positions, 3));
    wash.geometry.setAttribute('aAcross', new T.BufferAttribute(across, 1));
    wash.geometry.setIndex(index); wash.geometry.computeBoundingSphere();
    // Hoops: one mesh each, sized and turned to its gate, held down by two tethers, with a soft
    // shadow on the sand straight below.
    for (const r of rings) world.remove(r);
    rings.length = 0;
    for (const d of dares) world.remove(d.mesh);
    dares.length = 0;
    const dareCount = s.gates.filter((g) => g.dare).length;
    const lines = new Float32Array((s.gates.length + dareCount) * 12);
    s.gates.forEach((g, i) => {
      const ring = new T.Mesh(ringGeo, ringMats.later);
      ring.position.set(-g.x, g.y, g.z); ring.scale.setScalar(g.r);
      ring.quaternion.setFromUnitVectors(zAxis, dir.set(-Math.sin(g.h), 0, Math.cos(g.h)));
      world.add(ring); rings.push(ring);
      const lx = -Math.cos(g.h), lz = -Math.sin(g.h);
      for (const [k, side] of [[0, -1], [1, 1]]) {
        const o = i * 12 + k * 6, rx = side * g.r * .7, ry = g.r * .7;
        lines.set([-g.x + lx * rx, g.y - ry, g.z + lz * rx, -g.x + lx * side * g.r * 1.5, 0, g.z + lz * side * g.r * 1.5], o);
      }
      m4.compose(v.set(-g.x, .35, g.z), q.setFromAxisAngle(upv.set(0, 1, 0), -g.h), s3.set(g.r * 2.6, 1, g.r * .9)); shadows.setMatrixAt(i, m4);
      if (g.dare) {
        // Its red dare ring: the same hoop, small, tethered and shadowed like the others.
        const d = g.dare, mesh = new T.Mesh(dareGeo, dareMats.later), j = s.gates.length + dares.length;
        mesh.position.set(-d.x, d.y, d.z); mesh.scale.setScalar(d.r); mesh.quaternion.copy(ring.quaternion);
        world.add(mesh); dares.push({mesh, i: g.i});
        for (const [k, side] of [[0, -1], [1, 1]]) {
          const rx = side * d.r * .7, ry = d.r * .7;
          lines.set([-d.x + lx * rx, d.y - ry, d.z + lz * rx, -d.x + lx * side * d.r * 1.5, 0, d.z + lz * side * d.r * 1.5], j * 12 + k * 6);
        }
        m4.compose(v.set(-d.x, .35, d.z), q.setFromAxisAngle(upv.set(0, 1, 0), -g.h), s3.set(d.r * 2.6, 1, d.r * .9)); shadows.setMatrixAt(j, m4);
      }
    });
    tethers.geometry.setAttribute('position', new T.BufferAttribute(lines, 3)); tethers.geometry.computeBoundingSphere();
    shadows.count = s.gates.length + dares.length; shadows.instanceMatrix.needsUpdate = true;
    // Fair-weather cumulus, high over the canyon.
    const alpha = clouds.userData.alpha.array;
    for (let i = 0; i < 40; i++) {
      const k = Math.floor(i / 8), cx = -(bounds.minX + (bounds.maxX - bounds.minX) * ((k * .37 + .15) % 1)), cz = bounds.minZ + (bounds.maxZ - bounds.minZ) * ((k * .23 + .1) % 1);
      const size = 110 + (i * 37 % 90);
      m4.makeScale(size, size, size).setPosition(cx + (i % 8 - 4) * 60, 480 + (i * 13 % 50) + (i % 3) * 30, cz + (i * 29 % 140)); clouds.setMatrixAt(i, m4); alpha[i] = .9;
    }
    clouds.count = 40; clouds.instanceMatrix.needsUpdate = true; clouds.userData.alpha.needsUpdate = true;
    trails.clear();
    return course;
  }

  function attitude(p) {return eulerAttitude(-(p.yaw || 0), p.pitch || 0, p.roll || 0);}
  function viewports(s, w, h) {
    const people = s.pilots.filter(p => !p.bot), shown = (people.length ? people : s.pilots.slice(0, 1)).slice(0, 4), n = shown.length;
    const rects = n <= 1 ? [[0, 0, 1, 1]] : n === 2 ? [[0, 0, 1, .5], [0, .5, 1, .5]] : [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]];
    return shown.map((p, i) => ({p, x: rects[i][0] * w, y: rects[i][1] * h, w: rects[i][2] * w, h: rects[i][3] * h}));
  }

  // A trail is a ring buffer of tail positions, one every TRAIL_STEP seconds of race time. After
  // a jump in time (a restore, a recovery, a skipped stretch) it is drawn back along the heading.
  function trailFor(p, t) {
    let trail = trails.get(p.id);
    const tail = [-p.x, p.y + .2, p.z];
    const back = fwd.set(-Math.sin(p.yaw) * Math.cos(p.pitch), Math.sin(p.pitch), Math.cos(p.yaw) * Math.cos(p.pitch));
    tail[0] += back.x * -3.2; tail[1] += back.y * -3.2; tail[2] += back.z * -3.2;
    if (!trail || t < trail.t || t - trail.t > .25) {
      trail = {t, points: []};
      for (let k = 0; k < TRAIL; k++) {
        const d = k * TRAIL_STEP * (p.speed || 100);
        trail.points.push({x: tail[0] - back.x * d, y: tail[1] - back.y * d, z: tail[2] - back.z * d, t: t - k * TRAIL_STEP});
      }
      trails.set(p.id, trail);
    }
    while (t - trail.t >= TRAIL_STEP) {
      trail.t += TRAIL_STEP;
      const f = clamp((trail.t - (trail.points[0]?.t ?? trail.t)) / Math.max(1e-3, t - (trail.points[0]?.t ?? t)), 0, 1), head = trail.points[0] || {x: tail[0], y: tail[1], z: tail[2]};
      trail.points.unshift({x: head.x + (tail[0] - head.x) * f, y: head.y + (tail[1] - head.y) * f, z: head.z + (tail[2] - head.z) * f, t: trail.t});
      if (trail.points.length > TRAIL) trail.points.pop();
    }
    return {trail, tail};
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
    buildCanyon(s);
    const person = s.pilots.find(p => !p.bot);
    if (person) {
      engine.connected = person.connected !== false && !person.retired; engine.throttle = person.throttle || 0; engine.speed = (person.speed || 0) / 2.4;
      engineState.paused = s.paused || s.phase === 'end' || person.paused; audio.update(engineState, {reduced});
    }
    // Pilots' planes and their smoke; any left from an earlier race are hidden.
    for (const model of planes.values()) model.group.visible = false;
    let nsm = 0;
    const t = s.time || 0;
    for (const p of s.pilots) {
      const model = planeFor(p), a = attitude(p);
      model.group.visible = !p.retired;
      model.group.position.set(-p.x, p.y, p.z); model.group.quaternion.fromArray(a);
      model.propeller.rotation.z = (now * (30 + (p.throttle || 0) * 50)) % TAU;
      model.propBlur.visible = !reduced;
      if (p.retired || s.phase === 'countdown' || nsm + TRAIL > smokeCount) continue;
      const {trail} = trailFor(p, t), tint = c3.set(p.color || '#ffffff').lerp(WHITE, p.bot ? .55 : .8);
      trail.points.forEach((pt, k) => {
        const age = t - pt.t, life = TRAIL * TRAIL_STEP, f = clamp(age / life, 0, 1);
        smokePos.set([pt.x, pt.y + age * 1.5, pt.z], nsm * 3); smokeSize[nsm] = 2.2 + f * 9; smokeAlpha[nsm] = (1 - f) * (1 - f) * (p.bot ? .45 : .7) * clamp(k / 2, 0, 1);
        smokeTint[nsm * 3] = tint.r; smokeTint[nsm * 3 + 1] = tint.g; smokeTint[nsm * 3 + 2] = tint.b; nsm++;
      });
    }
    smokeGeometry.setDrawRange(0, nsm);
    for (const name of ['position', 'aSize', 'aAlpha', 'aTint']) smokeGeometry.attributes[name].needsUpdate = nsm > 0;
    // Balloons, shots and effects.
    let nd = 0;
    for (const d of s.drones || []) {
      if (!d.alive || nd >= 40) continue;
      const sway = Math.sin(now * 1.3 + d.phase) * .12;
      m4.compose(v.set(-d.x, d.y + 1.5, d.z), q.setFromAxisAngle(zAxis, sway), s3.set(2.6, 3.1, 2.6)); balloonBodies.setMatrixAt(nd, m4);
      balloonBodies.setColorAt(nd, c3.set(BALLOONS[Math.floor(d.phase * 7) % BALLOONS.length]));
      m4.compose(v.set(-d.x, d.y - 1.5, d.z), q, s3.set(1, 9, 1)); balloonStrings.setMatrixAt(nd++, m4);
    }
    balloonBodies.count = balloonStrings.count = nd; balloonBodies.instanceMatrix.needsUpdate = balloonStrings.instanceMatrix.needsUpdate = true;
    if (balloonBodies.instanceColor) balloonBodies.instanceColor.needsUpdate = true;
    let ns = 0;
    for (const b of s.shots || []) {
      if (ns >= 64) break;
      const speed = Math.hypot(b.vx, b.vy, b.vz) || 1;
      q.setFromUnitVectors(zAxis, dir.set(-b.vx / speed, b.vy / speed, b.vz / speed));
      m4.compose(v.set(-b.x, b.y, b.z), q, s3.set(.8, .8, 14)); shots.setMatrixAt(ns, m4); shots.setColorAt(ns++, c3.set(b.color || '#ffffff').lerp(WHITE, .35));
    }
    shots.count = ns; shots.instanceMatrix.needsUpdate = true; if (shots.instanceColor) shots.instanceColor.needsUpdate = true;
    let nk = 0, nb = 0;
    const put = (x, y, z, r, g, b, a) => {sparkPositions.set([x, y, z], nk * 3); sparkColors.set([r, g, b, a], nk * 4); nk++;};
    for (const e of s.effects || []) {
      if (s.phase === 'end') break;
      const hoop = e.kind === 'pass' || e.kind === 'miss' || e.kind === 'dare', life = hoop ? .8 : .7, k = 1 - e.life / life, fade = 1 - k;
      if (hoop && nb < bursts.length) {
        const g = s.gates[e.gate], m = bursts[nb++], dared = e.kind === 'dare', r = dared ? (g?.dare?.r || 8) * 1.6 : g?.r || 24, h = g?.h || 0;
        // The hoop's echo races on ahead of the plane and closes, like a slingshot.
        m.visible = true; m.position.set(-e.x - Math.sin(h) * k * 150, e.y, e.z + Math.cos(h) * k * 150); m.scale.setScalar(r * (.85 - k * .4));
        m.quaternion.setFromUnitVectors(zAxis, dir.set(-Math.sin(h), 0, Math.cos(h)));
        m.material.color.set(e.kind === 'pass' ? YELLOW : dared ? DARE_RED : RED); m.material.opacity = fade * fade * (e.kind === 'pass' ? .5 : .85);
        if (e.kind === 'miss') m.position.set(-e.x, e.y, e.z);
        // Confetti flies off the hoop's rim, forward with the plane.
        if (e.kind !== 'miss' && nk + 48 <= SPARKS) {
          const lx = -Math.cos(h), lz = -Math.sin(h), nx = -Math.sin(h), nz = Math.cos(h), reach = r * (1 + (1 - Math.exp(-k * 3)) * .9);
          for (let i = 0; i < 48; i++) {
            const ang = i / 48 * TAU + i * .37, rr = reach * (.85 + (i * 7 % 5) * .06), c = CONFETTI[i % 3];
            const ahead = k * (90 + (i * 13 % 7) * 12);
            put(-e.x + lx * Math.cos(ang) * rr + nx * ahead, e.y + Math.sin(ang) * rr - k * k * 8, e.z + lz * Math.cos(ang) * rr + nz * ahead, c[0], c[1], c[2], fade);
          }
        }
      } else if ((e.kind === 'pop' || e.kind === 'scrape') && nk + 40 <= SPARKS) {
        const pop = e.kind === 'pop', reach = (pop ? 16 : 7) * (1 - Math.exp(-k * 4)), col = pop ? RUBBER.set(BALLOONS[0]) : DUST;
        for (let i = 0; i < 40; i++) {
          const y = 1 - (i + .5) / 20, r = Math.sqrt(Math.max(0, 1 - y * y)), ang = i * 2.39996;
          put(-e.x + Math.cos(ang) * r * reach, e.y + y * reach - (pop ? k * k * 10 : 0), e.z + Math.sin(ang) * r * reach, col.r, col.g, col.b, fade);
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
      rings.forEach((ring, i) => {ring.visible = i >= p.next; ring.material = i === p.next ? ringMats.next : i === p.next + 1 ? ringMats.after : ringMats.later;
        ring.scale.setScalar(s.gates[i].r * (i === p.next ? 1 : i === p.next + 1 ? .97 : .94));});
      for (const d of dares) {d.mesh.visible = d.i >= p.next; d.mesh.material = d.i === p.next ? dareMats.next : dareMats.later;}
      const next = s.gates[p.next];
      sight.visible = !!next && p.finished == null && s.phase !== 'end';
      if (next) {
        const pulse = reduced ? .5 : (now * .9) % 1;
        sight.position.set(-next.x, next.y, next.z); sight.quaternion.copy(rings[p.next].quaternion);
        sight.scale.setScalar(next.r * (1.9 - pulse * .9)); sightMat.opacity = reduced ? .5 : Math.sin(pulse * Math.PI) * .75;
      }
      // Chase camera, a little behind and above, following most of the bank.
      let cam = cams.get(p.id);
      const a = attitude(p), back = v.set(0, 5.6, -21).applyQuaternion(q.fromArray(eulerAttitude(-(p.yaw || 0), (p.pitch || 0) * .55, (p.roll || 0) * .75)));
      const wanted = back.add(s3.set(-p.x, p.y, p.z));
      if (!cam || Math.abs(s.time - cam.time) > 1 || s.time < cam.time) cam = {pos: wanted.clone(), look: new T.Vector3(-p.x, p.y, p.z), up: new T.Vector3(0, 1, 0), time: s.time, fov: 60};
      cam.pos.lerp(wanted, 1 - Math.exp(-dt * (reduced ? 14 : 8)));
      cam.look.lerp(upv.set(0, 2, 30).applyQuaternion(q.fromArray(a)).add(s3.set(-p.x, p.y, p.z)), 1 - Math.exp(-dt * 14));
      cam.up.set(0, 1, 0).applyQuaternion(q.fromArray(eulerAttitude(-(p.yaw || 0), 0, (p.roll || 0) * .75)));
      cam.time = s.time; cams.set(p.id, cam);
      camera.position.copy(cam.pos); camera.up.copy(cam.up); camera.lookAt(cam.look);
      // Wider at speed, and a short kick through each hoop.
      const kick = !reduced && p.lastGate?.result === 'pass' ? Math.max(0, 1 - (t - p.lastGate.t) / .5) * 7 : 0;
      const fov = 58 + clamp(((p.speed || 0) - 100) / 90, 0, 1) * 12 + kick;
      cam.fov += (fov - cam.fov) * (1 - Math.exp(-dt * 10));
      camera.aspect = view.w / view.h; camera.fov = reduced ? fov - kick : cam.fov;
      camera.updateProjectionMatrix();
      sky.position.copy(camera.position);
      smokeMaterial.uniforms.scale.value = view.h / (2 * Math.tan(camera.fov * Math.PI / 360));
      // Grit streaks, for the one-person view only.
      const fast = views.length === 1 && !reduced && s.phase === 'play' ? clamp(((p.speed || 0) - 90) / 110, 0, 1) : 0;
      streaks.visible = fast > 0;
      if (fast > 0) {
        fwd.set(-Math.sin(p.yaw) * Math.cos(p.pitch), Math.sin(p.pitch), Math.cos(p.yaw) * Math.cos(p.pitch));
        const len = (p.speed || 0) * .045 * (.6 + fast);
        streakSeeds.forEach((g, i) => {
          const rel = upv.set(g.x - camera.position.x, g.y - camera.position.y, g.z - camera.position.z), along = rel.dot(fwd);
          if (!g.born || along < 2 || along > 170 || rel.lengthSq() > 200 * 200) {
            const ahead = 30 + rand() * 140, ang = rand() * TAU, rad = 9 + rand() * 34;
            v.set(Math.cos(ang) * rad, Math.sin(ang) * rad * .7, -ahead).applyQuaternion(camera.quaternion).add(camera.position);
            g.x = v.x; g.y = v.y; g.z = v.z; g.born = true;
          }
          streakPos.set([g.x, g.y, g.z, g.x - fwd.x * len, g.y - fwd.y * len, g.z - fwd.z * len], i * 6);
          const al = .5 * fast;
          streakCol.set([1, .97, .9, al, 1, .97, .9, 0], i * 8);
        });
        streakGeometry.attributes.position.needsUpdate = streakGeometry.attributes.color.needsUpdate = true;
      }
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
      if (views.length > 1) {ctx.fillStyle = INK; if (views.length === 2) ctx.fillRect(0, height / 2 - 3, width, 6); else {ctx.fillRect(0, height / 2 - 3, width, 6); ctx.fillRect(width / 2 - 3, 0, 6, height);}}
      overlay(ctx, s, width, height, now, options);
    }
    ctx.restore();
    stats = {kind: 'slalom', renderer: 'slalom-3d', mesas: canyon.count, buildings: canyon.count, views: views.length, drawCalls: calls, triangles, buffer: [W, H],
      geometries: renderer.info.memory.geometries, textures: renderer.info.memory.textures, rings: rings.filter(r => r.visible).length, balloons: nd, drones: nd, shots: ns, sparks: nk, smoke: nsm, planes: planes.size, sound: audio.stats()};
  }

  const api = {draw, stats: () => stats, dispose() {
    if (disposed) return; disposed = true; audio.dispose(); if (attached) renderers.delete(attached);
    for (const mesh of [canyon, balloonBodies, balloonStrings, shots, clouds, shadows]) mesh.dispose();
    kit.dispose(); renderer.dispose(); renderer.forceContextLoss();
  }};
  return api;
}

// ======================================================================================
// HUD: race boards per pilot, in that pilot's view. One short line at a time.
function text(ctx, value, x, y, size, weight = 800, color = '#ffffff', align = 'left') {
  ctx.font = `${weight} ${size}px ${FONT}`; ctx.fillStyle = color; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(String(value), x, y);
}
// Big words: a fill with a heavy ink outline, readable on sky, sand and rock alike.
function inked(ctx, value, x, y, size, color = YELLOW, align = 'center', italic = true) {
  ctx.font = `${italic ? 'italic ' : ''}900 ${size}px ${FONT}`; ctx.textAlign = align; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = Math.max(3, size * .2); ctx.strokeStyle = INK;
  ctx.strokeText(String(value), x, y); ctx.fillStyle = color; ctx.fillText(String(value), x, y);
}
function tag(ctx, x, y, w, h, fill, r = Math.min(10, h * .25)) {ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();}
// A board with a word in it, centred on (x, y). Returns its width.
function board(ctx, value, x, y, size, fill, color, {weight = 900, padX = .7, align = 'center'} = {}) {
  ctx.font = `${weight} ${size}px ${FONT}`; const w = ctx.measureText(String(value)).width + size * padX * 2, h = size * 1.6;
  const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
  tag(ctx, left, y - h / 2, w, h, fill); text(ctx, value, left + w / 2, y + size * .04, size, weight, color, 'center');
  return w;
}
const clock = t => {const m = Math.floor(t / 60), s = t - m * 60; return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;};
const ordinal = n => n + (n === 1 ? 'st' : n === 2 ? 'nd' : n === 3 ? 'rd' : 'th');
const v4 = new T.Vector4();
function project(view, x, y, z) {
  v4.set(-x, y, z, 1).applyMatrix4(view.matrix).applyMatrix4(view.projection);
  return v4.w > 0 ? [v4.x / v4.w, v4.y / v4.w, true] : [-v4.x / v4.w, -v4.y / v4.w, false];
}
// The hoop icon: a striped ring.
function hoopIcon(ctx, x, y, r, a = YELLOW, b = INK) {
  ctx.lineWidth = r * .42;
  for (let i = 0; i < 8; i++) {ctx.strokeStyle = i % 2 ? b : a; ctx.beginPath(); ctx.arc(x, y, r, i / 8 * TAU, (i + 1) / 8 * TAU + .02); ctx.stroke();}
}
function hud(ctx, s, p, vp, view, now, reduced, count) {
  const k = vp.h / 720 * (count > 2 ? 1.25 : count > 1 ? 1.3 : 1), cx = vp.x + vp.w / 2;
  ctx.save(); ctx.beginPath(); ctx.rect(vp.x, vp.y, vp.w, vp.h); ctx.clip();
  const t = s.time || 0, last = p.lastGate, recent = last && t - last.t < .9;
  // A flash of the hoop's colours round the edge as you go through.
  if (!reduced && recent && last.result === 'pass' && t - last.t < .35) {
    const f = 1 - (t - last.t) / .35;
    ctx.save(); ctx.globalAlpha = f * .55; ctx.strokeStyle = YELLOW; ctx.lineWidth = 26 * k; ctx.strokeRect(vp.x, vp.y, vp.w, vp.h); ctx.restore();
  }
  // Rings and place, top left: an ink board with the hoop.
  const place = [...s.pilots].sort((a, b) => (b.next - a.next) || ((a.finished ?? 1e9) - (b.finished ?? 1e9))).findIndex(o => o.id === p.id) + 1;
  tag(ctx, vp.x + 22 * k, vp.y + 20 * k, 176 * k, 64 * k, 'rgba(23,19,28,.88)');
  hoopIcon(ctx, vp.x + 54 * k, vp.y + 52 * k, 15 * k);
  text(ctx, `${Math.min(p.next + 1, s.gates.length)}/${s.gates.length}`, vp.x + 82 * k, vp.y + 48 * k, 38 * k, 900, '#ffffff');
  text(ctx, count > 1 ? p.name : 'RINGS', vp.x + 84 * k, vp.y + 73 * k, 12 * k, 900, count > 1 ? (p.color || YELLOW) : YELLOW);
  if (s.pilots.length > 1) board(ctx, ordinal(place), vp.x + 22 * k, vp.y + 108 * k, 22 * k, place === 1 ? YELLOW : CREAM, INK, {align: 'left', padX: .5});
  // The race clock on a cream board, top centre; penalties in red under it.
  const time = p.total ?? Math.max(0, t + (p.penalty || 0) - (p.popped || 0) - (p.dared || 0) * 2);
  tag(ctx, cx - 92 * k, vp.y + 18 * k, 184 * k, 60 * k, CREAM);
  ctx.font = `900 ${42 * k}px ${FONT}`; ctx.fillStyle = INK; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(clock(time), cx, vp.y + 50 * k);
  if (p.penalty) board(ctx, `+${p.penalty.toFixed(1)} s`, cx, vp.y + 96 * k, 14 * k, RED, '#ffffff');
  const target = MEDALS.find(([m]) => time <= (s.medals?.[m] ?? 0));
  if (count < 3) {
    const label = target ? `${target[0].toUpperCase()} UNDER ${clock(s.medals[target[0]])}` : 'NO MEDAL';
    ctx.font = `900 ${15 * k}px ${FONT}`; const lw = ctx.measureText(label).width, right = vp.x + vp.w - 22 * k;
    tag(ctx, right - lw - 52 * k, vp.y + 28 * k, lw + 52 * k, 40 * k, 'rgba(23,19,28,.88)');
    ctx.fillStyle = target?.[1] || 'rgba(255,255,255,.3)'; ctx.beginPath(); ctx.arc(right - lw - 30 * k, vp.y + 48 * k, 9 * k, 0, TAU); ctx.fill();
    text(ctx, label, right - 14 * k, vp.y + 49 * k, 15 * k, 900, target?.[1] || 'rgba(255,255,255,.65)', 'right');
  }
  // Speed, bottom right, with a bar that fills toward top speed.
  const kmh = Math.round((p.speed || 0) * 1.8), right = vp.x + vp.w - 22 * k, base = vp.y + vp.h - 22 * k;
  tag(ctx, right - 150 * k, base - 70 * k, 150 * k, 70 * k, 'rgba(23,19,28,.88)');
  text(ctx, kmh, right - 52 * k, base - 40 * k, 38 * k, 900, '#ffffff', 'right');
  text(ctx, 'KM/H', right - 12 * k, base - 34 * k, 12 * k, 900, YELLOW, 'right');
  tag(ctx, right - 138 * k, base - 16 * k, 126 * k, 6 * k, 'rgba(255,255,255,.18)', 3 * k);
  tag(ctx, right - 138 * k, base - 16 * k, 126 * k * clamp(kmh / 400, .04, 1), 6 * k, kmh > 330 ? YELLOW : '#ffffff', 3 * k);
  // The next hoop, when it is off screen.
  const g = s.gates[p.next];
  if (g && p.finished == null && s.phase === 'play') {
    let [nx, ny, front] = project(view, g.x, g.y, g.z);
    if (!front || Math.abs(nx) > .9 || Math.abs(ny) > .85) {
      const angle = Math.atan2(-ny * vp.h, nx * vp.w), rx = vp.w * .42, ry = vp.h * .38;
      const r = Math.min(rx / Math.abs(Math.cos(angle) || 1e-6), ry / Math.abs(Math.sin(angle) || 1e-6));
      ctx.save(); ctx.translate(cx + Math.cos(angle) * r, vp.y + vp.h / 2 + Math.sin(angle) * r); ctx.rotate(angle);
      ctx.globalAlpha = reduced ? 1 : .85 + Math.sin(now * 6) * .15; ctx.fillStyle = YELLOW; ctx.strokeStyle = INK; ctx.lineWidth = 4 * k; ctx.lineJoin = 'round';
      ctx.beginPath(); ctx.moveTo(24 * k, 0); ctx.lineTo(-12 * k, -18 * k); ctx.lineTo(-4 * k, 0); ctx.lineTo(-12 * k, 18 * k); ctx.closePath(); ctx.stroke(); ctx.fill();
      ctx.restore();
    }
  }
  // The next ring's red dare ring: what it is worth, beside it.
  const dare = g?.dare;
  if (dare && p.finished == null && s.phase === 'play') {
    const [nx, ny, front] = project(view, dare.x, dare.y + dare.r + 7, dare.z), dist = Math.hypot(dare.x - p.x, dare.z - p.z);
    if (front && Math.abs(nx) < .92 && Math.abs(ny) < .9 && dist > 25) {
      const size = clamp(620 / dist, .75, 1.35) * 18 * k, x = cx + nx * vp.w / 2, y = vp.y + vp.h / 2 - ny * vp.h / 2;
      board(ctx, '−2 s', x, y, size, DARE_RED, '#ffffff');
    }
  }
  // Other pilots' names over their planes, on small tags in their colour.
  for (const o of s.pilots) {
    if (o.id === p.id || o.retired) continue;
    const [nx, ny, front] = project(view, o.x, o.y + 6, o.z), d = Math.hypot(o.x - p.x, o.y - p.y, o.z - p.z);
    if (!front || Math.abs(nx) > 1 || Math.abs(ny) > 1 || d > 1400) continue;
    board(ctx, o.name, cx + nx * vp.w / 2, vp.y + vp.h / 2 - ny * vp.h / 2, Math.max(10, 13 * k * clamp(400 / d, .6, 1.2)), o.color || '#ffffff', INK, {padX: .45});
  }
  // The moment: through, missed, a balloon, a bump. Explained in a few words, unless an open menu is there.
  const waits = !!p.menu || p.connected === false;
  if (waits) {/* below */} else if (recent && p.finished == null) {
    const age = t - last.t, pass = last.result === 'pass', dared = last.result === 'dare';
    ctx.save(); ctx.globalAlpha = Math.min(1, (1 - age / .9) * 1.6);
    const grow = reduced ? 1 : 1 + Math.max(0, .18 - age) * 1.4;
    if (dared) inked(ctx, 'RED RING −2 S!', cx, vp.y + vp.h * .25, 50 * k * grow, DARE_RED);
    else if (pass) inked(ctx, 'THROUGH!', cx, vp.y + vp.h * .25, 54 * k * grow, YELLOW);
    else board(ctx, 'MISSED +3 S', cx, vp.y + vp.h * .25, 30 * k * grow, RED, '#ffffff');
    ctx.restore();
  } else if (p.notice && p.notice.until > t && /BALLOON|BUILDING|ROCK|GROUND|BACK/.test(p.notice.text)) {
    const words = p.notice.text.replace('BALLOON POPPED -1S', 'BALLOON  −1 S').replace('HIT A ROCK +1.5S', 'BUMPED THE ROCK +1.5 S').replace('GROUND HIT +1.5S', 'TOO LOW +1.5 S').replace('BACK ON COURSE +3S', 'BACK ON COURSE +3 S');
    board(ctx, words, cx, vp.y + vp.h * .29, 22 * k, /BALLOON/.test(words) ? CREAM : INK, /BALLOON/.test(words) ? INK : '#ffffff');
  }
  if (p.lifting > .6 && p.finished == null && !recent && !waits) board(ctx, 'PULLING UP', cx, vp.y + vp.h * .37, 15 * k, YELLOW, INK);
  if (p.finished != null && s.phase !== 'end') {
    tag(ctx, cx - 200 * k, vp.y + vp.h * .36, 400 * k, 80 * k, 'rgba(23,19,28,.9)', 12 * k);
    inked(ctx, `FINISHED ${clock(p.total)}`, cx, vp.y + vp.h * .36 + 32 * k, 32 * k, YELLOW);
    text(ctx, `${p.passed}/${s.gates.length} rings · ${p.dared || 0} red · ${p.popped} balloons`, cx, vp.y + vp.h * .36 + 62 * k, 14 * k, 800, CREAM, 'center');
  }
  if (count === 1) controller(ctx, p, vp, k, s);
  if (waits && s.phase !== 'end') {
    // This pilot's own part of the picture waits; the others fly on.
    ctx.fillStyle = 'rgba(40,20,10,.45)'; ctx.fillRect(vp.x, vp.y, vp.w, vp.h);
    if (p.connected === false) board(ctx, 'Reconnect to fly on', cx, vp.y + vp.h / 2, 26 * k, CREAM, INK);
    else {
      const size = Math.min(k, vp.w / 520); ctx.translate(count > 1 ? cx - 216 * size : vp.x + 72 * size, vp.y + (count > 1 ? 130 : 214) * size); ctx.scale(size, size);
      drawMenu(ctx, p, slalomMenu(s, p), {x: 0, y: 0, foot: menuFoot(p.mode, p.source), accent: YELLOW, ink: INK, panel: 'rgba(23,19,28,.94)', text: '#ffffff', soft: CREAM, font: FONT, radius: 14});
    }
  }
  ctx.restore();
}

// What the phone sends, bottom left (one person): the phone's tilt, the speed lever, the keys.
function controller(ctx, p, vp, k, s) {
  const input = p.input || {x: 0, y: 0, throttle: 0, keys: []};
  const tilt = p.motion?.tilt, ok = !p.motion || tilt === 'on' && p.motion.receiving;
  const x0 = vp.x + 34 * k, y0 = vp.y + vp.h - 98 * k;
  tag(ctx, x0 - 12 * k, y0 - 40 * k, 250 * k, 80 * k, 'rgba(23,19,28,.8)', 12 * k);
  ctx.save(); ctx.translate(x0 + 40 * k, y0 - 2 * k); ctx.rotate(input.x * 40 * Math.PI / 180); ctx.scale(k, k * (1 - Math.abs(input.y) * .28));
  ctx.fillStyle = ok ? CREAM : 'rgba(255,255,255,.55)'; ctx.beginPath(); ctx.roundRect(-34, -18, 68, 36, 8); ctx.fill();
  ctx.fillStyle = ok ? INK : '#8a8aa8'; ctx.beginPath(); ctx.roundRect(-28, -12, 56, 24, 4); ctx.fill();
  ctx.fillStyle = YELLOW; ctx.beginPath(); ctx.arc(0, 0, 4, 0, TAU); ctx.fill();
  ctx.restore();
  if (Math.abs(input.y) > .08) {
    const up = input.y > 0, len = (9 + Math.abs(input.y) * 15) * k, ax = x0 + 92 * k, tip = up ? -len : len;
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.moveTo(ax, y0 + tip); ctx.lineTo(ax - 7 * k, y0 + tip * .45); ctx.lineTo(ax + 7 * k, y0 + tip * .45); ctx.fill();
  }
  const lx = x0 + 112 * k, top = y0 - 28 * k, h = 44 * k, th = clamp(p.throttle ?? 0, 0, 1);
  ctx.fillStyle = 'rgba(255,255,255,.22)'; ctx.beginPath(); ctx.roundRect(lx - 3 * k, top, 6 * k, h, 3 * k); ctx.fill();
  ctx.fillStyle = YELLOW; ctx.beginPath(); ctx.roundRect(lx - 9 * k, top + h * (1 - th) - 4 * k, 18 * k, 8 * k, 4 * k); ctx.fill();
  text(ctx, 'SPEED', lx, y0 + 28 * k, 10 * k, 900, 'rgba(255,255,255,.75)', 'center');
  const label = tilt === 'on' && p.motion.receiving ? 'TILT ON' : tilt === 'off' || tilt === 'needs-permission' ? 'TILT OFF' : tilt === 'denied' ? 'TILT OFF' : tilt ? 'TILT' : 'READY';
  ctx.fillStyle = ok ? '#7ef0a8' : '#ffc46b'; ctx.beginPath(); ctx.arc(lx + 28 * k, y0 - 14 * k, 4.5 * k, 0, TAU); ctx.fill();
  text(ctx, label, lx + 38 * k, y0 - 14 * k, 13 * k, 900, '#ffffff');
  const names = ['FIRE', 'BRAKE', 'STEADY', 'BOOST'], lit = (input.keys || []).map(i => names[i]).filter(Boolean).join(' ');
  if (lit) text(ctx, lit, lx + 28 * k, y0 + 10 * k, 12 * k, 900, YELLOW);
  // One line when the phone needs a hand.
  if (!ok && s.phase !== 'end') {
    const line = tilt === 'denied' ? 'Allow motion in the browser settings, then tap TAP FOR TILT. Or drag the dial.' : tilt === 'on' ? 'Tilt is on. Move your phone a little.' : tilt === 'unavailable' ? 'Drag the dial on your phone to fly.' : 'Tap TAP FOR TILT on your phone, or drag the dial.';
    ctx.font = `800 ${19 * k}px ${FONT}`; const w = ctx.measureText(line).width + 44 * k;
    tag(ctx, vp.x + vp.w / 2 - w / 2, vp.y + vp.h - 64 * k, w, 40 * k, YELLOW, 10 * k);
    text(ctx, line, vp.x + vp.w / 2, vp.y + vp.h - 44 * k, 19 * k, 800, INK, 'center');
  }
}

// Countdown, pause and results, over the whole screen; then the scene's toasts and confetti.
function overlay(ctx, s, width, height, now, options) {
  const scale = Math.min(width / 1280, height / 720);
  ctx.save(); ctx.translate((width - 1280 * scale) / 2, (height - 720 * scale) / 2); ctx.scale(scale, scale);
  if (s.phase === 'countdown') {
    const n = Math.max(1, Math.ceil(s.countdown - 1e-6)), t = clamp(n - s.countdown, 0, 1);
    ctx.save(); ctx.globalAlpha = t > .85 ? (1 - t) / .15 : 1; ctx.translate(640, 330); ctx.scale(1.6 - Math.min(t, .2) * 3, 1.6 - Math.min(t, .2) * 3);
    inked(ctx, n, 0, 0, 130, YELLOW); ctx.restore();
    board(ctx, 'Fly through the yellow ring', 640, 196, 24, 'rgba(23,19,28,.88)', '#ffffff', {weight: 800});
    if (s.gates?.some(g => g.dare)) {
      // Under the plane, on a plate: the fork rule, readable over the canyon.
      board(ctx, 'Small red ring beside it? Thread it for −2 s. Miss both: +3 s', 640, 592, 22, 'rgba(23,19,28,.88)', '#ffb3c3', {weight: 800});
    }
  } else if (s.phase === 'play' && s.time < .9) {
    ctx.save(); ctx.globalAlpha = 1 - s.time / .9; inked(ctx, 'GO!', 640, 330, 130 * (1 + s.time * .25), YELLOW); ctx.restore();
  }
  if (s.phase === 'end') {
    const r = s.result || {}, people = s.pilots.filter(p => !p.bot), solo = people.length === 1, me = people[0];
    const medal = solo && me ? (r.scores || []).find(x => x.id === me.id)?.medal : null, winner = s.pilots.find(p => p.id === r.winner);
    ctx.fillStyle = 'rgba(40,20,10,.36)'; ctx.fillRect(0, 0, 1280, 720);
    const rows = (r.scores || []).slice(0, 4), top = 330 - rows.length * 24;
    inked(ctx, medal ? `${medal.toUpperCase()} MEDAL!` : winner ? `${String(winner.name).toUpperCase()} WINS!` : 'OUT OF TIME', 640, top - 44, 66, medal === 'silver' ? '#e4e9f0' : medal === 'bronze' ? '#f0a46a' : YELLOW);
    rows.forEach((row, i) => {
      const y = top + 34 + i * 50, p = s.pilots.find(o => o.id === row.id);
      tag(ctx, 390, y - 21, 500, 42, i === 0 ? YELLOW : CREAM, 8);
      tag(ctx, 390, y - 21, 12, 42, p?.color || INK, 4);
      text(ctx, `${i + 1}`, 428, y + 1, 22, 900, INK, 'center');
      text(ctx, row.name, 452, y + 1, 22, 900, INK);
      text(ctx, row.time != null ? clock(row.time) : `${row.passed} rings`, 870, y + 1, 22, 900, INK, 'right');
      if (row.dared) text(ctx, `${row.dared} red`, 770, y + 1, 17, 900, '#b8102a', 'right');
    });
    board(ctx, `Gold under ${clock(s.medals?.gold || 0)} · missed ring +3 s · balloon −1 s · red ring −2 s`, 640, top + 34 + rows.length * 50 + 12, 16, 'rgba(23,19,28,.88)', CREAM, {weight: 800});
    board(ctx, 'Press START on your phone to play again.', 640, top + 34 + rows.length * 50 + 56, 18, YELLOW, INK, {weight: 800});
  }
  if (options.fx?.draw) {ctx.save(); options.fx.draw('top', ctx); ctx.restore();}
  ctx.restore();
}
