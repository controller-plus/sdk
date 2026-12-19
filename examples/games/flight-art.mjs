// Shared art for the two flight games (Plane Demo and Sky Slalom): the little propeller plane,
// a gradient sky with a sun, soft cloud puffs drawn as camera-facing sprites, and glow sprites.
// Everything is generated here; no downloaded models or textures. Every geometry, material and
// texture goes into the caller's `kit` so the renderer can dispose of all of it.
//
// Plane axes: local +Z is the nose, +Y the canopy, +X the wing on screen left.

export function createKit(T) {
  const geometries = new Set(), materials = new Set(), textures = new Set();
  return {
    T, geometries, materials, textures,
    geo(g) {geometries.add(g); return g;},
    mat(m) {materials.add(m); return m;},
    tex(t) {textures.add(t); return t;},
    dispose() {
      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      for (const t of textures) t.dispose();
      geometries.clear(); materials.clear(); textures.clear();
    },
  };
}

function canvasTexture(kit, size, paint) {
  const {T} = kit, c = document.createElement('canvas');
  c.width = c.height = size;
  paint(c.getContext('2d'), size);
  const texture = new T.CanvasTexture(c);
  texture.colorSpace = T.SRGBColorSpace;
  return kit.tex(texture);
}

/** A soft white glow, brightest in the middle. */
export function glowTexture(kit) {
  return canvasTexture(kit, 64, (c, s) => {
    const g = c.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
    g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(.25, 'rgba(255,255,255,.55)');
    g.addColorStop(.6, 'rgba(255,255,255,.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = g; c.fillRect(0, 0, s, s);
  });
}

/** One cloud puff: a lumpy round shape with soft edges, white with alpha. */
export function puffTexture(kit) {
  return canvasTexture(kit, 128, (c, s) => {
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let i = 0; i < 22; i++) {
      const a = rand() * Math.PI * 2, r = rand() * s * .2, x = s / 2 + Math.cos(a) * r, y = s / 2 + Math.sin(a) * r * .8;
      const size = s * (.16 + rand() * .16), g = c.createRadialGradient(x, y, 0, x, y, size);
      g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(.65, 'rgba(255,255,255,.28)'); g.addColorStop(1, 'rgba(255,255,255,0)');
      c.fillStyle = g; c.fillRect(0, 0, s, s);
    }
  });
}

/** A dome with a vertical gradient, a warm glow toward the sun and the sun itself. */
export function skyDome(kit, {top, horizon, glow, sun = [-.32, .23, .91], radius = 2500}) {
  const {T} = kit;
  const material = kit.mat(new T.ShaderMaterial({
    side: T.BackSide, depthWrite: false, fog: false,
    uniforms: {top: {value: new T.Color(top)}, horizon: {value: new T.Color(horizon)}, glow: {value: new T.Color(glow)}, sun: {value: new T.Vector3(...sun).normalize()}},
    vertexShader: 'varying vec3 vDir; void main(){vDir=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `varying vec3 vDir; uniform vec3 top; uniform vec3 horizon; uniform vec3 glow; uniform vec3 sun;
      void main(){
        vec3 d=normalize(vDir); float up=max(d.y,0.);
        vec3 c=mix(horizon,top,pow(up,.55));
        float toward=max(dot(d,sun),0.);
        c=mix(c,glow,pow(toward,6.)*.55*(1.-up*.6));
        c+=vec3(1.,.93,.78)*pow(toward,900.)*2.6+vec3(1.,.85,.6)*pow(toward,40.)*.22;
        if(d.y<0.) c=mix(horizon,horizon*.92,min(1.,-d.y*3.));
        gl_FragColor=vec4(c,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  }));
  const mesh = new T.Mesh(kit.geo(new T.SphereGeometry(radius, 32, 16)), material);
  mesh.frustumCulled = false; mesh.renderOrder = -10;
  return mesh;
}

/** Instanced, camera-facing puffs. Each instance's matrix sets its centre and size; `aAlpha`
 *  its opacity. Shaded light on top and grey-blue underneath, and fogged like the world. */
export function puffMesh(kit, count, {light = '#ffffff', shade = '#b9c8d6', texture = puffTexture(kit), blending = null} = {}) {
  const {T} = kit, geometry = kit.geo(new T.PlaneGeometry(1, 1));
  const alpha = new T.InstancedBufferAttribute(new Float32Array(count), 1);
  geometry.setAttribute('aAlpha', alpha);
  const material = kit.mat(new T.ShaderMaterial({
    transparent: true, depthWrite: false, fog: true,
    ...(blending ? {blending} : {}),
    uniforms: {...T.UniformsUtils.merge([T.UniformsLib.fog, {light: {value: new T.Color(light)}, shade: {value: new T.Color(shade)}}]), map: {value: texture}},
    vertexShader: `attribute float aAlpha; varying vec2 vUv; varying float vAlpha;
      #include <fog_pars_vertex>
      void main(){
        vUv=uv; vAlpha=aAlpha;
        vec4 mvPosition=modelViewMatrix*instanceMatrix*vec4(0.,0.,0.,1.);
        float size=length(instanceMatrix[0].xyz);
        mvPosition.xy+=position.xy*size;
        gl_Position=projectionMatrix*mvPosition;
        #include <fog_vertex>
      }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 light; uniform vec3 shade; varying vec2 vUv; varying float vAlpha;
      #include <fog_pars_fragment>
      void main(){
        vec4 t=texture2D(map,vUv);
        vec3 c=mix(shade,light,smoothstep(.15,.8,vUv.y));
        gl_FragColor=vec4(c,t.a*vAlpha);
        if(gl_FragColor.a<.004) discard;
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
        #include <fog_fragment>
      }`,
  }));
  const mesh = new T.InstancedMesh(geometry, material, count);
  mesh.frustumCulled = false; mesh.count = 0;
  mesh.userData.alpha = alpha;
  return mesh;
}

/** The propeller plane, in any colours. Returns the moving parts for animation. */
export function buildPlane(kit, {body = '#dc9a28', accent = '#cc5b34', trim = '#fff5d9', canopy = '#437c89', shadows = false} = {}) {
  const {T} = kit;
  const std = (color, extras = {}) => kit.mat(new T.MeshStandardMaterial({color, roughness: .55, metalness: .1, ...extras}));
  const gold = std(body, {roughness: .45, metalness: .14}), orange = std(accent, {roughness: .46}), white = std(trim, {roughness: .7});
  const dark = std('#263c43', {roughness: .8}), rubber = std('#252e2b', {roughness: .9}), chrome = std('#b8c7be', {metalness: .5, roughness: .35});
  const glass = std(canopy, {roughness: .2, metalness: .35});
  const sphere = kit.geo(new T.SphereGeometry(1, 16, 12)), cylinder = kit.geo(new T.CylinderGeometry(1, 1, 1, 10)), torus = kit.geo(new T.TorusGeometry(1, .24, 8, 20));
  const group = new T.Group();
  function mesh(parent, geometry, material, position = [0, 0, 0], scale = [1, 1, 1]) {
    const m = new T.Mesh(geometry, material); m.position.fromArray(position); m.scale.fromArray(scale);
    m.castShadow = shadows; parent.add(m); return m;
  }
  const orb = (parent, material, x, y, z, sx, sy = sx, sz = sx) => mesh(parent, sphere, material, [x, y, z], [sx, sy, sz]);
  function tube(parent, material, a, b, radius) {
    const from = new T.Vector3(...a), to = new T.Vector3(...b), delta = to.clone().sub(from);
    const m = mesh(parent, cylinder, material, from.clone().add(to).multiplyScalar(.5).toArray(), [radius, delta.length(), radius]);
    m.quaternion.setFromUnitVectors(new T.Vector3(0, 1, 0), delta.normalize()); return m;
  }
  function plate(parent, material, points, y, thickness = .1) {
    const shape = new T.Shape(); points.forEach(([x, z], i) => i ? shape.lineTo(x, z) : shape.moveTo(x, z)); shape.closePath();
    const g = kit.geo(new T.ExtrudeGeometry(shape, {depth: thickness, bevelEnabled: true, bevelSize: .055, bevelThickness: .035, bevelSegments: 2, curveSegments: 4}));
    const m = mesh(parent, g, material, [0, y + thickness / 2, 0]); m.rotation.x = Math.PI / 2; return m;
  }
  function box(parent, material, x, y, z, w, h, d) {
    return mesh(parent, kit.geo(new T.BoxGeometry(w, h, d)), material, [x, y, z]);
  }
  const fuselage = kit.geo(new T.LatheGeometry([[-3.2,.09],[-2.8,.17],[-1.8,.32],[-.6,.53],[.5,.64],[1.5,.55],[2.1,.4],[2.4,.23]].map(([z, r]) => new T.Vector2(r, z)), 20));
  const hull = mesh(group, fuselage, gold, [0, .2, 0]); hull.rotation.x = Math.PI / 2;
  orb(group, gold, 0, .2, 2.37, .25, .25, .2);
  plate(group, gold, [[-5.5,-.68],[-5.3,.63],[-4.7,.96],[-1,1.05],[1,1.05],[4.7,.96],[5.3,.63],[5.5,-.68]], .15);
  for (const side of [-1, 1]) {
    plate(group, white, [[side*4.55,-.7],[side*5.5,-.7],[side*5.3,.64],[side*4.55,.95]], .25, .025);
    tube(group, dark, [side*.36,-.1,.55], [side*1.25,-.95,.5], .065);
    const wheel = mesh(group, torus, rubber, [side*1.25,-.98,.5], [.29,.29,.29]); wheel.rotation.y = Math.PI / 2;
    orb(group, chrome, side*1.25,-.98,.5,.09,.12,.12);
  }
  plate(group, white, [[-1.9,-2.95],[-1.6,-2.1],[1.6,-2.1],[1.9,-2.95]], .38, .07);
  const finShape = new T.Shape();
  [[1.95,0],[2.52,1.2],[2.98,1.2],[3.04,0]].forEach(([z,y],i)=>i?finShape.lineTo(z,y):finShape.moveTo(z,y)); finShape.closePath();
  const fin = mesh(group, kit.geo(new T.ExtrudeGeometry(finShape, {depth:.08,bevelEnabled:true,bevelSize:.04,bevelThickness:.025,bevelSegments:2})), gold, [-.04,.48,0]);
  fin.rotation.y = Math.PI / 2;
  orb(group, glass, 0, .79, -.2, .42, .45, .86);
  tube(group, white, [-.36,.89,-.7], [.36,.89,-.7], .045);
  const propeller = new T.Group(); propeller.position.set(0, .2, 2.67); group.add(propeller);
  orb(propeller, chrome, 0, 0, .05, .16, .16, .28);
  for (const angle of [0, Math.PI]) {const blade = orb(propeller, dark, 0, .63, 0, .12, .72, .045); blade.rotation.z = angle; blade.position.set(-Math.sin(angle) * .63, Math.cos(angle) * .63, 0);}
  const blurMaterial = kit.mat(new T.MeshBasicMaterial({color: '#fff4cf', transparent: true, opacity: .1, side: T.DoubleSide, depthWrite: false}));
  const propBlur = mesh(propeller, kit.geo(new T.CircleGeometry(1.37, 28)), blurMaterial);
  propBlur.castShadow = false;
  const ailerons = [-1, 1].map(side => {const root = new T.Group(); root.position.set(side * 3.6, .18, -.58); group.add(root); box(root, orange, 0, 0, -.15, 2.4, .08, .39); return root;});
  const elevator = new T.Group(); elevator.position.set(0, .43, -2.82); group.add(elevator); box(elevator, gold, 0, 0, -.16, 3.25, .07, .34);
  const rudder = new T.Group(); rudder.position.set(0, .75, -2.9); group.add(rudder); box(rudder, orange, 0, .23, -.12, .08, .62, .27);
  return {group, propeller, propBlur, ailerons, elevator, rudder};
}
