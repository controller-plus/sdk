import test from 'node:test';
import assert from 'node:assert/strict';
import * as plane from '../examples/games/plane-demo.mjs';
import * as car from '../examples/games/car-demo.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {chunkObjects, terrainHeight, riverX, rockShape} from '../examples/games/demo-world.mjs';

const players = [{id: 'me', name: 'Pilot'}];
const input = (x = 0, y = 0, buttons = {}) => {const i = NEUTRAL(); i.axes[0] = x; i.axes[1] = y; Object.assign(i.buttons, buttons); return i;};
const run = (mod, g, i, seconds) => {for (let t = 0; t < seconds - 1e-8; t += 1 / 120) mod.step(g, {me: i}, 1 / 120);};
const direction = (q, [x, y, z]) => {
  const [a,b,c,d] = q, tx = 2 * (b*z-c*y), ty = 2 * (c*x-a*z), tz = 2 * (a*y-b*x);
  return [x+d*tx+b*tz-c*ty, y+d*ty+c*tx-a*tz, z+d*tz+a*ty-b*tx];
};
const obstacle = (g, kind, type) => {
  for (let z = -1; z <= 1; z++) for (let x = -1; x <= 1; x++) {
    const o = chunkObjects(x, z, g.public.seed, kind).find(o => o.type === type);
    if (o) return o;
  }
  throw new Error('Seed must contain the obstacle');
};

test('Plane: full tilt rolls through inverted; letting go rolls it upright; STEADY levels', () => {
  const g = plane.create(players, 17), p = g.public.vehicle; p.y = 1800;
  run(plane, g, input(1), 1.1);
  assert.ok(Array.isArray(p.attitude), 'attitude is a saved quaternion');
  assert.ok(direction(p.attitude, [0,1,0])[1] < -.5, 'roll passes upside down');
  run(plane, g, input(), 1.2);
  assert.ok(direction(p.attitude, [0,1,0])[1] > .9, 'a still phone levels the plane, from upside down too');
  run(plane, g, input(1, 1, {2: 1}), 1.2);
  assert.ok(direction(p.attitude, [0,1,0])[1] > .999, 'STEADY levels despite held tilt');
  assert.ok(Math.abs(Math.hypot(...p.attitude) - 1) < 1e-10);
});

test('Plane: sustained climb makes a full loop without a pitch limit or altitude ceiling', () => {
  const g = plane.create(players, 18), p = g.public.vehicle; p.y = 1800;
  let backward = false, inverted = false, downward = false;
  for (let t = 0; t < 3; t += 1/120) {
    plane.step(g, {me: input(0, 1, {3: 1})}, 1/120);
    assert.ok(Array.isArray(p.attitude), 'loop needs a quaternion');
    backward ||= direction(p.attitude, [0,0,1])[2] < -.5;
    inverted ||= direction(p.attitude, [0,1,0])[1] < -.5;
    downward ||= direction(p.attitude, [0,0,1])[1] < -.5;
  }
  assert.ok(backward && inverted && downward, 'nose passes over the top and down the other side');
  assert.ok(p.y > 1500);
  const v = plane.view(g, 'me'); assert.ok(Math.abs(v.instruments.attitude.roll) <= 180); assert.ok(Math.abs(v.instruments.attitude.pitch) <= 90);
});

test('Plane: every FIRE launches an independent ballistic firework above the nose and kicks firmly', () => {
  const g = plane.create(players, 19), p = g.public.vehicle;
  // Nose points straight up, then turn away after launch.
  p.attitude = [-Math.SQRT1_2, 0, 0, Math.SQRT1_2]; p.y = 1500;
  plane.step(g, {me: input(0, 1, {0: 1, 3: 1})}, 1/120);
  assert.equal(p.flares?.length, 1, 'FIRE creates a projectile');
  const f = p.flares[0], launch = structuredClone(f);
  // Nose straight up: the firework leaves along it, tipped toward the canopy so it bursts in view.
  assert.ok(f.velocity[1] > 55 && f.velocity[2] < 0 && f.velocity[2] > -35);
  const fire = g.secret.feedback.find(f => f.rumble?.durationMs >= 120);
  assert.ok(fire?.rumble.low >= .65 && fire.rumble.high >= .7, 'firm FIRE kick');
  p.attitude = [0, 0, 0, 1];
  run(plane, g, input(), .3);
  assert.ok(f.y > launch.y + 15 && f.velocity[1] < launch.velocity[1], 'flare keeps its path and falls under gravity');
  assert.ok(f.trail.length > 2);
  for (let n = 0; n < 30; n++) {run(plane, g, input(0,0,{0:1}), .02); run(plane, g, input(), .02);}
  assert.ok(p.flares.length <= 8 && p.flares.every(f => f.trail.length <= 16));
});

test('Plane: water and ground bounce, scrape, tumble after hard impact and recover', () => {
  for (const water of [false, true]) {
    const g = plane.create(players, 20), p = g.public.vehicle;
    p.x = water ? riverX(0) : 100; p.z = 0; p.y = terrainHeight(p.x,p.z,g.public.seed,'plane') + 1.1;
    p.attitude = [Math.sin(.55),0,0,Math.cos(.55)];
    p.speed = 60;
    run(plane, g, input(0,-1), .04);
    assert.ok(p.impact?.id > 0 && p.impact.kind === (water ? 'water' : 'ground'));
    assert.ok(p.recovery > 0, 'hard landing tumbles briefly');
    assert.ok(g.secret.feedback.some(f => f.rumble?.low >= .5));
    assert.ok(p.y >= terrainHeight(p.x,p.z,g.public.seed,'plane'));
    run(plane, g, input(0,0,{2:1,3:1}), 2);
    assert.equal(p.recovery, 0); assert.ok(direction(p.attitude,[0,1,0])[1] > .9);
  }
  const g = plane.create(players,21), p = g.public.vehicle;
  p.x = 0; p.z = 0; p.y = terrainHeight(0,0,g.public.seed,'plane') + 1.22; p.attitude = [0,0,0,1];
  run(plane,g,input(),.04);
  assert.ok(g.secret.feedback.some(f=>f.rumble?.durationMs>=100), 'contact produces sustained scrape rumble');
});

// Car Demo's rocks and cacti are tested in car-demo.test.mjs: its cacti break when hit fast.
for (const [mod, kind, type] of [[plane,'plane','rock']]) {
  test(`${kind}: ${type} is solid with impact-scaled rumble and bounded nearby checks`, async () => {
    const g = mod.create(players, 23), p = g.public.vehicle, o = obstacle(g,kind,type);
    Object.assign(p,{x:o.x,z:o.z-2.5,y:o.y+(kind==='plane'?1:0),yaw:0,speed:55});
    if(kind==='plane') {const shape=rockShape(o,g.public.seed,kind);p.attitude=[0,0,0,1];p.y=shape.center[1];p.z=o.z-shape.axes[2]-4;}
    run(mod,g,input(0,0,{7:1}),.05);
    assert.ok(p.impact?.id>0 && p.impact.kind===(type==='rock'?'rock':'cactus'));
    assert.ok(g.secret.feedback.some(f=>f.rumble?.low>=.5 && f.rumble.durationMs>=120));
    assert.ok(p.speed<50, 'collision loses speed');
    const {collisionStats}=await import('../examples/games/demo-world.mjs');
    const stats=collisionStats(g); assert.ok(stats.chunks<=9 && stats.objects<=171 && stats.narrowChecks<200);
  });
}

test('Vehicle TV sound synthesizer exists and the standard scene uses the vehicle renderer',async()=>{
  const {createVehicleSound}=await import('../examples/games/demo-sound.mjs');
  assert.equal(typeof createVehicleSound,'function');
  assert.equal(plane.definition.renderer,'plane-3d');assert.equal(car.definition.renderer,'car-3d');
});

test('Plane: a small rock strikes the middle of a wing as well as its tip',()=>{
  const g=plane.create(players,23),p=g.public.vehicle;
  let o;
  for(let z=-3;z<=3&&!o;z++)for(let x=-3;x<=3&&!o;x++)o=chunkObjects(x,z,g.public.seed,'plane').find(o=>{
    if(o.type!=='rock'||o.scale>=.85||rockShape(o,g.public.seed,'plane').axes[0]>=2)return false;
    for(let dx=-8;dx<4;dx+=2)for(let dz=-6;dz<=6;dz+=2)if(terrainHeight(o.x+dx,o.z+dz,g.public.seed,'plane')>o.y+.2)return false;
    return true;
  });
  assert.ok(o);
  Object.assign(p,{x:o.x+2.5,z:o.z-4,y:o.y+1.5,yaw:0,attitude:[0,0,1,0],speed:30});
  run(plane,g,input(),.18);
  assert.equal(p.impact.kind,'rock','the wing cannot pass through a rock between its tip and fuselage');
});

test('Plane: continuous scraping leaves room for FIRE in the phone feedback budget',()=>{
  const g=plane.create(players,20),p=g.public.vehicle;let frames=0,kicks=0;
  for(let n=0;n<240;n++) {
    // A steady skid on the flat river surface, with three FIRE presses per second.
    Object.assign(p,{x:riverX(0),z:0,y:4.055+1.22,attitude:[0,0,0,1],angularVelocity:[0,0,0],bounce:[0,0,0],speed:24});
    plane.step(g,{me:input(0,0,n%20===0?{0:1}:{})},1/60);
    for(const cue of g.secret.feedback?.splice(0)||[]) {
      frames+=(cue.cue?1:0)+(cue.rumble?1:0);
      if(cue.rumble?.low>=.7)kicks++;
    }
  }
  assert.equal(kicks,12,'every FIRE retains its firm kick');
  assert.ok(frames<=40,`${frames} output frames over four seconds must stay within 10/s`);
});

for(const mod of [plane,car])test(`${mod.definition.name}: a saved trip from the previous vehicle state resumes`,()=>{
  const g=mod.create(players,29),p=g.public.vehicle;
  // The previous demo stored Euler angles and no collision/projectile/gear-event state.
  for(const key of ['attitude','attitudeAt','angularVelocity','turnRate','velocity','bounce','recovery','tumble','flares','impact','scrapeAt','shake','shiftId','shiftAt','shiftCut','collisionVelocity','slip','offroad'])delete p[key];
  const position=[p.x,p.y,p.z];
  assert.doesNotThrow(()=>run(mod,g,input(0,0,{7:1}),.1));
  assert.notDeepEqual([p.x,p.y,p.z],position);
  assert.ok(p.impact&&Number.isFinite(p.shake));
  assert.doesNotThrow(()=>mod.view(g,'me'));
});

test('Plane: pulling back on a vertical wing pitches about the body axis and tightens the turn',()=>{
  const g=plane.create(players,31),p=g.public.vehicle;
  p.y=1800;p.attitude=[0,0,Math.SQRT1_2,Math.SQRT1_2];
  run(plane,g,input(.7,1),.2);
  assert.ok(p.angularVelocity[0]<-.8,'elevator authority follows the body axes, including a vertical wing');
});

test('Plane: STEADY levels the nose during impact recovery too',()=>{
  const g=plane.create(players,32),p=g.public.vehicle;
  p.y=1800;p.attitude=[0,0,1,0];p.recovery=1.65;
  run(plane,g,input(1,1,{2:1}),.6);
  assert.ok(p.recovery>0);
  assert.ok(Math.abs(p.pitch)<.005&&Math.abs(p.roll)<.04,'STEADY overrides the automatic recovery climb');
});
