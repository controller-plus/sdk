import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {GAMES, GAME_LIST, createGame, restoreGame} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {groundHeight, chunkObjects, chunkAt, roadX, CHUNK_SIZE} from '../examples/games/demo-world.mjs';
import {driveHeight} from '../examples/games/car-drive.mjs';
const players=[{id:'me',name:'Pilot'}];
const input=(axes={},buttons={})=>{const i=NEUTRAL();Object.assign(i.axes,axes);Object.assign(i.buttons,buttons);return i;};
const run=(m,g,i=NEUTRAL(),seconds=1)=>{for(let t=0;t<seconds-1e-8;t+=1/60)m.step(g,{me:i},1/60);};
for(const id of ['plane-demo','car-demo']) {
  const m=GAMES[id];
  test(`${id}: immediate free roam, deterministic physics, views and JSON restore`,()=>{
    const {state:g}=createGame(id,players,23),copy=m.create(players,23),controls=input({0:.3,1:.3,3:-.8},{7:.8});
    assert.equal(g.public.phase,'play');assert.equal(g.public.result,null);assert.equal(g.public.players[0].score,undefined);
    run(m,g,controls,2);run(m,copy,controls,2);
    assert.deepEqual(g.public,copy.public);assert.ok(g.public.vehicle.z>0);
    const saved=restoreGame(id,JSON.parse(JSON.stringify(g))).state;
    run(m,g,controls,4);run(m,saved,controls,4);assert.deepEqual(g.public,saved.public);assert.deepEqual(g.secret,saved.secret);
    for(const motion of [{tilt:'off',receiving:false},{tilt:'needs-permission',receiving:false},{tilt:'on',receiving:false},{tilt:'on',receiving:true},{tilt:'denied',receiving:false},{tilt:'unavailable',receiving:false}]) {
      g.public.vehicle.motion=motion;const v=m.view(g,'me');validateInstruments(v.instruments);
      assert.deepEqual(v.modes,m.definition.modes);assert.ok(v.instruments.lcd.length<=3);assert.match(v.hint,/START opens the menu/);
      assert.match(v.instruments.lcd[0],/KM\/H/);
      if(motion.tilt==='needs-permission')assert.equal(v.instruments.lcd.at(-1),id==='plane-demo'?'TAP THE DIAL':'TAP THE WHEEL');
      if(motion.tilt==='off')assert.equal(v.instruments.lcd.at(-1),id==='plane-demo'?'DRAG THE DIAL':'DRAG THE WHEEL');
      if(motion.tilt==='on'&&motion.receiving)assert.doesNotMatch(v.instruments.lcd.join(' '),/TILT OFF|TAP THE (DIAL|WHEEL)|MOVE YOUR PHONE/);
    }
    assert.throws(()=>createGame(id,[...players,{id:'two',name:'Two'}],1));
  });
  test(`${id}: pause, view change, disconnect and reconnect preserve the trip`,()=>{
    const g=m.create(players,2),p=g.public.vehicle;
    assert.equal(m.event(g,'stranger','connection',{connected:false}),false);
    run(m,g,input({}, {8:1}),.2);assert.equal(p.camera,1,'SELECT is a press, not a held toggle');
    run(m,g,input({}, {9:1}),.2);assert.equal(p.paused,true);
    const before=JSON.stringify(g.public);run(m,g,input({}, {9:1}),1);assert.equal(JSON.stringify(g.public),before);
    run(m,g,NEUTRAL(),.1);run(m,g,input({}, {9:1}),.1);assert.equal(p.paused,false);
    assert.equal(m.event(g,'me','connection',{connected:false}),true);const location=[p.x,p.y,p.z];run(m,g,input({0:1,1:1},{7:1}),2);assert.deepEqual([p.x,p.y,p.z],location);
    assert.match(m.view(g,'me').instruments.lcd.join(' '),/RECONNECT/);
    m.event(g,'me','connection',{connected:true});run(m,g,input({}, {7:1}),1);assert.notDeepEqual([p.x,p.y,p.z],location);
    m.event(g,'me','retire');run(m,g,input({}, {7:1}));assert.equal(g.public.paused,true);assert.equal(g.public.phase,'play');
  });
  test(`${id}: connectGame binding publishes motion status, instruments and stops on close`,()=>{
    const host=new EventEmitter(),views=[],patches=[],stop=[],feedback=[];
    host.players=new Map([['me',{id:'me',name:'Pilot',connected:true,motion:{tilt:'off',receiving:false},input:NEUTRAL()}]]);
    host.setView=(id,v)=>views.push(v);host.instruments=(id,v)=>patches.push(v);host.state=()=>{};host.stopFeedback=id=>stop.push(id);
    host.rumble=(id,v)=>feedback.push(v);host.playFeedback=()=>{};
    const g=m.create(players,4),binding=m.connect(host,g,{autoStart:false});
    host.players.get('me').motion={tilt:'on',receiving:true};binding.tick(.2);
    assert.equal(g.public.vehicle.motion.receiving,true);assert.ok(patches.length);
    host.emit('status',{playerId:'me',motion:{tilt:'denied',receiving:false}});
    assert.equal(g.public.vehicle.motion.tilt,'denied');
    assert.match(patches.at(-1).lcd.join(' '),/ALLOW MOTION/);
    binding.close();assert.ok(stop.includes('me'));assert.equal(host.listenerCount('status'),0);assert.equal(host.listenerCount('input'),0);
    const before=JSON.stringify(g.public);binding.tick(1);assert.equal(JSON.stringify(g.public),before);
  });
}
test('Plane Demo: bank, climb, lever, both app throttle paths, wings level and flare',()=>{
  const m=GAMES['plane-demo'],g=m.create(players,1),p=g.public.vehicle;
  const altitude=p.y;run(m,g,input({0:.6,1:.5,3:-.4}),2);
  assert.ok(p.roll>.4&&p.pitch>.15);assert.ok(p.y>altitude);assert.ok(p.yaw<-.2);assert.equal(p.throttle,.4);
  run(m,g,input({3:-.7},{7:.7}),3);assert.equal(p.throttle,.7,'app axes and trigger are not added together');const fast=p.speed;
  run(m,g,NEUTRAL(),3);assert.ok(p.speed<fast*.7,'zero throttle actually slows the plane');
  run(m,g,input({}, {3:1}));assert.equal(p.throttle,1);
  run(m,g,input({0:1,1:1},{2:1}));assert.ok(Math.abs(p.roll)<.01&&Math.abs(p.pitch)<.01,'STEADY wins over held tilt');
  run(m,g,input({}, {0:1}),.5);assert.equal(p.flareId,1);assert.equal(g.secret.feedback.length,1);
  assert.ok(p.propeller>0);assert.ok(p.aileron>=0);
  p.y= -100;run(m,g,input({1:-1}),10);assert.ok(p.y>groundHeight(p.x,p.z,g.public.seed,'plane'));
});
// Car Demo's driving rules (pedals, gears, nitro, assists) are in car-demo.test.mjs.
test('Car Demo: dunes rumble on real terrain; long trips have no borders or growing public arrays',()=>{
  const m=GAMES['car-demo'],g=m.create(players,8),p=g.public.vehicle;p.x=130;
  run(m,g,input({}, {7:1}),8);assert.ok(g.secret.feedback.some(f=>f.rumble.durationMs===70));
  if(!p.airborne)assert.equal(p.y,driveHeight(p.x,p.z,g.public.seed));
  p.x=1e7;p.z=-1e7;run(m,g,input({}, {7:1}),1);assert.ok(p.x>9999000&&p.z< -9999000);
  for(const id of ['plane-demo','car-demo']) {
    const m=GAMES[id],g=m.create(players,2);run(m,g,input({}, {7:1}),900);
    // The plane follows its meandering ring course, so it ends a little nearer the start.
    assert.equal(g.public.phase,'play');assert.equal(g.public.result,null);assert.ok(Math.hypot(g.public.vehicle.x,g.public.vehicle.z)>(id==='plane-demo'?15000:20000));
    assert.ok(JSON.stringify(g.public).length<5000);
  }
});
test('Plane and Car follow the two motion demos in the catalogue and share continuous deterministic chunks',()=>{
  assert.deepEqual(GAME_LIST.slice(0,5).map(d=>d.id),['racket-demo','gamepad-demo','shooter-demo','plane-demo','car-demo']);
  assert.deepEqual(chunkAt(-1,CHUNK_SIZE),{x:-1,z:1});
  for(const kind of ['car','plane'])for(const coordinate of [-1e7,-240,0,240,1e7]) {
    const a=groundHeight(coordinate-1e-5,coordinate,42,kind),b=groundHeight(coordinate+1e-5,coordinate,42,kind);assert.ok(Math.abs(a-b)<1e-4);
    assert.deepEqual(chunkObjects(coordinate,0,42,kind),chunkObjects(coordinate,0,42,kind));
  }
  assert.ok(Math.abs(groundHeight(roadX(10000),10000,2))<2,'road remains smooth in every chunk');
});
