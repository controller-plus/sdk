// Shared, deterministic world coordinates. Rendering and physics sample the same ground.
export const CHUNK_SIZE = 240;
export const CHUNK_RADIUS = 3;
export const TERRAIN_SEGMENTS = 20;
export const ROAD = Object.freeze({halfWidth: 9.8, shoulderHalfWidth: 11, lift: .055, shoulderLift: .035});
export const chunkSize = kind => kind === 'plane' ? CHUNK_SIZE * 2 : CHUNK_SIZE;
export const roadX = z => Math.sin(z / 690) * 52 + Math.sin(z / 241) * 13;
export const roadHeading = z => Math.atan((52 / 690) * Math.cos(z / 690) + (13 / 241) * Math.cos(z / 241));
export const riverX = z => -270 + Math.sin(z / 740) * 150 + Math.sin(z / 310) * 45;
export function hash(x, z, seed = 1) {
  let n = Math.imul(x | 0, 374761393) ^ Math.imul(z | 0, 668265263) ^ Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ n >>> 13, 1274126177);
  return ((n ^ n >>> 16) >>> 0) / 4294967296;
}
const smooth = (a, b, x) => {const t = Math.max(0, Math.min(1, (x - a) / (b - a))); return t * t * (3 - 2 * t);};
export function groundHeight(x, z, seed = 1, kind = 'car') {
  const phase = (seed >>> 0) % 1000 * .013;
  if (kind === 'plane') {
    const distance = Math.abs(x - riverX(z));
    const hills = 23 + Math.sin(x / 230 + phase) * Math.cos(z / 290) * 19
      + Math.sin((x + z) / 159) * 9 + Math.cos((x - z) / 87) * 4;
    const ridges = 95 * (1 + Math.sin(x / 450 + z / 610 + phase)) ** 2
      + 65 * (1 + Math.cos(x / 630 - z / 480)) ** 2;
    return 4 + hills * smooth(28, 150, distance) + ridges * smooth(220, 1150, distance);
  }
  const distance = Math.abs(x - roadX(z));
  const dunes = 5 + 5 * Math.sin(x / 39 + phase) * Math.cos(z / 63)
    + 2.5 * Math.sin(x / 17 + z / 54) + 1.4 * Math.cos(z / 27 - x / 31);
  const road = Math.sin(z / 190) * 1.4;
  return road + dunes * smooth(10, 35, distance);
}
// Sample the same Float32 vertices and diagonal split that the renderer uses.
// Vehicles and scenery between vertices must follow the mesh, not the analytic hill.
export function terrainHeight(x, z, seed = 1, kind = 'car') {
  const spacing = chunkSize(kind) / TERRAIN_SEGMENTS;
  const ix = Math.floor(x / spacing), iz = Math.floor(z / spacing);
  const u = (x - ix * spacing) / spacing, v = (z - iz * spacing) / spacing;
  const at = (dx, dz) => Math.fround(groundHeight((ix + dx) * spacing, (iz + dz) * spacing, seed, kind));
  if (u + v <= 1) {const a = at(0, 0); return a + u * (at(1, 0) - a) + v * (at(0, 1) - a);}
  const b = at(1, 1); return b + (1 - u) * (at(0, 1) - b) + (1 - v) * (at(1, 0) - b);
}
export function drivingHeight(x, z, seed = 1) {
  const spacing = chunkSize('car') / TERRAIN_SEGMENTS, row = Math.floor(z / spacing) * spacing, t = (z - row) / spacing;
  const center = roadX(row) * (1 - t) + roadX(row + spacing) * t;
  const distance = Math.abs(x - center);
  return terrainHeight(x, z, seed) + (distance <= ROAD.halfWidth ? ROAD.lift : distance <= ROAD.shoulderHalfWidth ? ROAD.shoulderLift : 0);
}
export const chunkAt = (x, z, kind = 'car') => ({x: Math.floor(x / chunkSize(kind)), z: Math.floor(z / chunkSize(kind))});

export function chunkObjects(cx, cz, seed, kind) {
  const size = chunkSize(kind);
  // World details are derived from chunk coordinates, never a growing simulation array.
  return Array.from({length: 19}, (_, i) => {
    const x = (cx + hash(cx * 31 + i, cz, seed)) * size;
    const z = (cz + hash(cx, cz * 31 + i, seed + 1)) * size;
    return {x, z, y: terrainHeight(x, z, seed, kind), scale: .7 + hash(cx + i, cz - i, seed + 2) * 1.5,
      type: hash(cx - i, cz + i, seed + 3) < .62 ? 'plant' : 'rock', angle: hash(cx, cz + i, seed + 4) * Math.PI * 2};
  }).filter(o => kind === 'car' ? Math.abs(o.x - roadX(o.z)) > 17 : Math.abs(o.x - riverX(o.z)) > 40);
}

// Clip a strip out of the actual terrain triangles. Every new vertex interpolates
// on that triangle's plane; the lift only prevents depth fighting. A separate
// analytic height grid can intersect the terrain even when its vertices are higher.
export function surfaceStrip(vertices, indices, {originX = 0, originZ = 0, center = roadX, width, lift = .04, dash} = {}) {
  const result = [];
  function clip(polygon, distance) {
    const output = [];
    for (let i = 0; i < polygon.length; i++) {
      const a = polygon[i], b = polygon[(i + 1) % polygon.length], da = distance(a), db = distance(b);
      if (da >= 0) output.push(a);
      if ((da >= 0) !== (db >= 0)) {const t = da / (da - db); output.push(a.map((v, k) => v + (b[k] - v) * t));}
    }
    return output;
  }
  function emit(polygon) {
    for (let i = 1; i < polygon.length - 1; i++) for (const p of [polygon[0], polygon[i], polygon[i + 1]]) result.push(p[0], p[1] + lift, p[2]);
  }
  for (let i = 0; i < indices.length; i += 3) {
    const triangle = indices.slice(i, i + 3).map(index => vertices.slice(index * 3, index * 3 + 3));
    const low = Math.min(...triangle.map(p => p[2])), high = Math.max(...triangle.map(p => p[2]));
    const left = center(originZ + low) - originX, right = center(originZ + high) - originX;
    const at = z => left + (right - left) * (z - low) / (high - low);
    let polygon = clip(triangle, p => p[0] - at(p[2]) + width);
    polygon = clip(polygon, p => at(p[2]) + width - p[0]);
    if (!dash) {emit(polygon); continue;}
    for (let z = Math.floor((originZ + low) / dash.period) * dash.period; z <= originZ + high; z += dash.period) {
      emit(clip(clip(polygon, p => p[2] + originZ - z), p => z + dash.length - originZ - p[2]));
    }
  }
  return result;
}

// A rock uses the same centre, axes and rotation in the renderer and collision world.
export function rockShape(o, seed, kind) {
  const large=hash(Math.floor(o.x),Math.floor(o.z),seed)>.91&&(kind!=='car'||Math.abs(o.x-roadX(o.z))>55);
  return {center:[o.x,o.y+(large?8:1)*o.scale,o.z],axes:[large?16:1.6,large?12:1.1,large?14:1.8].map(v=>v*o.scale),rotation:[.1,o.angle,.12]};
}
const collisionWorlds=new WeakMap();
export const collisionStats=g=>{const w=collisionWorlds.get(g);return w?{chunks:w.chunks.size,objects:w.objects.length,narrowChecks:w.narrowChecks}:null;};
function nearby(g,kind) {
  const p=g.public.vehicle,c=chunkAt(p.x,p.z,kind),key=`${kind}/${g.public.seed}/${c.x}/${c.z}`;
  let w=collisionWorlds.get(g);
  if(w?.key===key){w.narrowChecks=0;return w;}
  const chunks=new Map();
  for(let z=c.z-1;z<=c.z+1;z++)for(let x=c.x-1;x<=c.x+1;x++) {
    const k=`${x}/${z}`;
    const objects=w?.kind===kind&&w.seed===g.public.seed?w.chunks.get(k):null;
    chunks.set(k,objects||chunkObjects(x,z,g.public.seed,kind).filter(o=>o.type==='rock'||kind==='car').map(o=>{
      if(o.type==='rock') {
        const shape=rockShape(o,g.public.seed,kind),q=eulerQuaternion(shape.rotation);
        return {...o,parts:[{...shape,q}],reach:Math.max(...shape.axes)+6};
      }
      const s=o.scale,height=3.6*s;
      return {...o,reach:1.5*s+6,parts:[
        {a:[o.x,o.y,o.z],b:[o.x,o.y+height,o.z],radius:.3*s},
        ...[-1,1].flatMap(side=>[
          {a:[o.x,o.y+height*.53,o.z],b:[o.x+side*1.1*s,o.y+height*.53,o.z],radius:.22*s},
          {a:[o.x+side*1.1*s,o.y+height*.53,o.z],b:[o.x+side*1.1*s,o.y+height*.83,o.z],radius:.21*s}
        ])]};
    }));
  }
  w={key,kind,seed:g.public.seed,chunks,objects:[...chunks.values()].flat(),narrowChecks:0};collisionWorlds.set(g,w);return w;
}
function eulerQuaternion([x,y,z]) {
  const a=Math.cos(x/2),b=Math.cos(y/2),c=Math.cos(z/2),d=Math.sin(x/2),e=Math.sin(y/2),f=Math.sin(z/2);
  return [d*b*c+a*e*f,a*e*c-d*b*f,a*b*f+d*e*c,a*b*c-d*e*f];
}
function rotateVector([a,b,c,d],[x,y,z]) {
  const tx=2*(b*z-c*y),ty=2*(c*x-a*z),tz=2*(a*y-b*x);
  return [x+d*tx+b*tz-c*ty,y+d*ty+c*tx-a*tz,z+d*tz+a*ty-b*tx];
}
function solidHit(point,radius,part) {
  if(part.a) {
    const ab=part.b.map((v,i)=>v-part.a[i]),ap=point.map((v,i)=>v-part.a[i]);
    const t=Math.max(0,Math.min(1,ap.reduce((sum,v,i)=>sum+v*ab[i],0)/ab.reduce((sum,v)=>sum+v*v,0)));
    const delta=ap.map((v,i)=>v-ab[i]*t),length=Math.hypot(...delta),depth=part.radius+radius-length;
    return depth>0?{normal:length>1e-7?delta.map(v=>v/length):[0,0,-1],depth}:null;
  }
  const local=rotateVector([-part.q[0],-part.q[1],-part.q[2],part.q[3]],point.map((v,i)=>v-part.center[i]));
  const axes=part.axes.map(v=>v+radius),length=Math.hypot(...local.map((v,i)=>v/axes[i]));
  if(length>=1)return null;
  if(length<1e-7)return {normal:[0,0,-1],depth:Math.min(...axes)};
  const gradient=local.map((v,i)=>v/(axes[i]*axes[i])),norm=Math.hypot(...gradient);
  return {normal:rotateVector(part.q,gradient.map(v=>v/norm)),depth:Math.min(4,(1-length)*length/norm)};
}
export function flightSurface(x,z,seed) {
  const spacing=chunkSize('plane')/TERRAIN_SEGMENTS,row=Math.floor(z/spacing)*spacing,t=(z-row)/spacing;
  const center=riverX(row)*(1-t)+riverX(row+spacing)*t,water=Math.abs(x-center)<=26;
  return {height:terrainHeight(x,z,seed,'plane')+(water?.055:0),kind:water?'water':'ground'};
}
// Only nine chunks are cached. Broad phase discards far objects before any probe test.
// Probe offsets are in world axes; resolving a hit moves the whole vehicle.
export function resolveScenery(g,kind,probes,velocity) {
  const p=g.public.vehicle,w=nearby(g,kind),contacts=[];
  const push=(hit,type)=>{
    const closing=Math.max(0,-velocity.reduce((sum,v,i)=>sum+v*hit.normal[i],0));
    p.x+=hit.normal[0]*(hit.depth+.001);p.y+=hit.normal[1]*(hit.depth+.001);p.z+=hit.normal[2]*(hit.depth+.001);
    if(closing>0)for(let i=0;i<3;i++)velocity[i]+=hit.normal[i]*closing*(type==='water'?1.18:1.32);
    contacts.push({kind:type,speed:closing,normal:hit.normal});
  };
  for(const probe of probes) {
    let point=[p.x+probe[0],p.y+probe[1],p.z+probe[2]];
    if(kind==='plane') {
      const surface=flightSurface(point[0],point[2],g.public.seed),depth=surface.height+probe[3]-point[1];
      if(depth>=0) {
        const sample=(x,z)=>flightSurface(x,z,g.public.seed).height;
        const normal=[sample(point[0]-.3,point[2])-sample(point[0]+.3,point[2]),.6,sample(point[0],point[2]-.3)-sample(point[0],point[2]+.3)];
        const length=Math.hypot(...normal);push({normal:normal.map(v=>v/length),depth},surface.kind);
        point=[p.x+probe[0],p.y+probe[1],p.z+probe[2]];
      }
    }
    for(const o of w.objects) {
      if(Math.abs(point[0]-o.x)>o.reach||Math.abs(point[2]-o.z)>o.reach)continue;
      for(const part of o.parts) {
        w.narrowChecks++;
        const hit=solidHit(point,probe[3],part);if(!hit)continue;
        push(hit,o.type==='rock'?'rock':'cactus');point=[p.x+probe[0],p.y+probe[1],p.z+probe[2]];
      }
    }
  }
  return contacts;
}
