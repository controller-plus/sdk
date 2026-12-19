import test from 'node:test';
import assert from 'node:assert/strict';
import * as arena from '../examples/games/arena.mjs';
import * as vault from '../examples/games/heist.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {privateView} from '../src/instruments.mjs';
import {validateFeedback} from '../src/feedback.mjs';
import {revive} from '../examples/games/common.mjs';
import {orbitPatrol} from './demo-games-orbit-pilot.mjs';
const players=n=>Array.from({length:n},(_,i)=>({id:'p'+i,name:'Player '+i}));
const pad=(buttons=[],axes=[0,0,0,0])=>{const v=NEUTRAL();v.axes=axes;for(const b of buttons)v.buttons[b]=1;return v;};
function run(mod,g,seconds,inputs={}){for(let t=0;t<seconds&&g.public.phase!=='end';t+=1/30)mod.step(g,inputs,1/30);return g.public;}
function playArena(n=1){const g=arena.create(players(n),7);g.public.phase='play';g.public.between=1e6;g.queue=[];return g;}
function enemy(g,x,y,kind='drone',hp){const k=arena.KINDS[kind],e={id:g.nextId++,kind,x,y,vx:0,vy:0,hp:hp??k.hp,max:hp??k.hp,state:kind==='gunship'||kind==='mother'?'orbit':'approach',timer:99,orbit:Math.atan2(y-320,x-480),dir:1,aim:0,charging:0,target:null,spawnAt:0,seed:0};g.public.enemies.push(e);return e;}
function solve(g){g.secret.answer.forEach((value,index)=>assert.equal(vault.event(g,'p0','dial',{index,value}),true));assert.equal(vault.event(g,'p0','submit',{}),true);}

test('Orbit Crew and Signal Vault declare controllers and validate every private view',()=>{
 for(const mod of [arena,vault]){
  assert.ok(mod.definition.modes.includes('gamepad'));
  for(const feature of ['rumble','lcd','sound'])assert.ok(mod.definition.features.includes(feature));
  const g=mod.create(players(6),7);
  for(const p of g.public.players){const v=privateView(mod.view(g,p.id));assert.ok(Buffer.byteLength(JSON.stringify(v))<14000);assert.ok(v.kind);}
 }
 const v=arena.view(arena.create(players(1),7),'p0');
 assert.equal(v.layout,'compact');assert.deepEqual(v.buttons.map(b=>b.label),['FIRE','SHIELD','DASH']);
 assert.equal(vault.definition.controller.kind,'surface');
});

test('Orbit Crew: one enemy cannot hit two overlapping ships or a ship after hitting the reactor',()=>{
 const g=playArena(2),s=g.public;
 for(const p of s.ships)Object.assign(p,{x:300,y:300});enemy(g,300,300);arena.step(g,{},1/30);
 assert.equal(s.ships.reduce((n,p)=>n+p.hp,0),2*arena.HULL-1);assert.equal(s.enemies.length,0);
 for(const p of s.ships)Object.assign(p,{x:480,y:320,invulnerable:0});enemy(g,480,320);arena.step(g,{},1/30);
 assert.equal(s.core.hp,s.core.max-1);assert.equal(s.ships.reduce((n,p)=>n+p.hp,0),2*arena.HULL-1);
});

test('Orbit Crew: a downed ship flies again beside the reactor; only a broken reactor loses',()=>{
 const g=playArena(2),s=g.public,p=s.ships[0];p.hp=1;enemy(g,p.x,p.y);arena.step(g,{},1/30);
 assert.equal(p.hp,0);assert.ok(p.respawn>0);assert.equal(s.phase,'play');
 s.ships[1].hp=1;s.ships[1].invulnerable=0;enemy(g,s.ships[1].x,s.ships[1].y);arena.step(g,{},1/30);
 assert.equal(s.ships[1].hp,0);assert.equal(s.phase,'play','a fully downed crew keeps playing');
 run(arena,g,arena.RESPAWN+.1);assert.equal(p.hp,arena.HULL);assert.ok(p.invulnerable>0);assert.ok(Math.hypot(p.x-s.core.x,p.y-s.core.y)<100);
 assert.ok(arena.feedback(g).some(f=>f.cue==='game.ready'&&f.playerId===p.id));
 s.core.hp=1;enemy(g,s.core.x,s.core.y);arena.step(g,{},1/30);
 assert.equal(s.phase,'end');assert.equal(s.result.reason,'reactor');assert.equal(s.result.won,false);
});

test('Orbit Crew: swept shots hit, expired shots cannot hit, and targeted impacts carry valid rumble',()=>{
 const g=playArena(2),s=g.public;const e=enemy(g,330,200,'drone',1);
 s.bullets.push({id:g.nextId++,x:300,y:200,vx:2000,vy:0,life:1,owner:'p0',color:'#fff'});arena.step(g,{},1/30);
 assert.equal(e.hp,0);assert.equal(s.ships[0].score,10);
 const frames=arena.feedback(g);assert.ok(frames.some(f=>f.playerId==='p0'&&f.cue==='game.hit'));assert.ok(frames.every(f=>f.playerId!=='p1'));
 for(const f of frames){validateFeedback({mode:'rumble',...f.rumble,id:f.id});validateFeedback({mode:'cue',cue:f.cue,id:f.id});}
 const untouched=enemy(g,400,200,'gunship');s.bullets.push({x:400,y:200,vx:0,vy:0,life:0,owner:'p0'});arena.step(g,{},1/30);assert.equal(untouched.hp,arena.KINDS.gunship.hp);
});

test('Orbit Crew: the stick flies, SHIELD breaks rammers, DASH darts, the right stick aims, triggers fire and shield, crosses fix the reactor',()=>{
 const g=playArena(),s=g.public,p=s.ships[0],start=p.x;
 arena.step(g,{p0:pad([],[1,0,0,0])},.05);assert.ok(p.x>start);
 enemy(g,p.x+20,p.y);arena.step(g,{p0:pad([1])},1/30);assert.equal(p.hp,arena.HULL);assert.equal(p.shield,true);assert.ok(p.charge<100);assert.equal(s.enemies.length,0,'the shield broke the drone');
 run(arena,g,1.2);const x=p.x;arena.step(g,{p0:pad([2],[1,0,0,0])},.05);assert.ok(p.x-x>20);assert.ok(p.dashCooldown>0);
 run(arena,g,.6,{p0:pad([],[0,0,0,1])});assert.ok(Math.abs(p.aim-Math.PI/2)<.05,'the right stick turns the gun');
 arena.step(g,{p0:pad([7],[0,0,0,1])},1/30);assert.ok(s.bullets.some(b=>b.vy>0&&Math.abs(b.vx)<1),'R2 fires where the right stick points');
 arena.step(g,{p0:pad([6])},1/30);assert.equal(p.shield,true);
 s.core.hp=10;p.hp=1;s.kits.push({id:g.nextId++,x:p.x,y:p.y,life:5});arena.step(g,{},1/30);
 assert.equal(s.core.hp,12);assert.equal(p.hp,arena.HULL);assert.equal(s.kits.length,0);
});

test('Orbit Crew: the gun locks onto enemies in front of the ship, never behind it',()=>{
 const g=playArena(),s=g.public,p=s.ships[0];Object.assign(p,{x:300,y:320,heading:0,aim:0});
 const behind=enemy(g,120,320,'gunship');
 run(arena,g,.5,{p0:pad([0])});assert.equal(behind.hp,arena.KINDS.gunship.hp,'a target behind the ship is left alone');
 const ahead=enemy(g,520,250,'gunship');
 run(arena,g,.6,{p0:pad([0])});assert.ok(ahead.hp<arena.KINDS.gunship.hp,'a target 18 degrees off the nose is hit');assert.equal(p.target,ahead.hp>0?ahead.id:p.target);
 assert.equal(behind.hp,arena.KINDS.gunship.hp);
});

test('Orbit Crew: a shield held up before a shot arrives blocks it for BOLT.hurt, with no parry',()=>{
 const g=playArena(),s=g.public,p=s.ships[0],gun=enemy(g,480,40,'gunship');Object.assign(p,{x:480,y:190});
 run(arena,g,.5,{p0:pad([1])});
 s.bolts.push({id:g.nextId++,x:480,y:120,vx:0,vy:arena.BOLT.speed,owner:gun.id,reflected:false,by:null,life:9});
 for(let i=0;i<30&&!p.blocks;i++)arena.step(g,{p0:pad([1])},1/30);
 assert.equal(p.blocks,1);assert.equal(p.parries,0);run(arena,g,1);assert.equal(gun.hp,arena.KINDS.gunship.hp-arena.BOLT.hurt);
});

test('Orbit Crew: SHIELD knocks a shot back into its gunship; an unblocked shot costs hull or reactor',()=>{
 const g=playArena(),s=g.public,p=s.ships[0],gun=enemy(g,480,40,'gunship');Object.assign(p,{x:480,y:190});
 s.bolts.push({id:g.nextId++,x:480,y:120,vx:0,vy:arena.BOLT.speed,owner:gun.id,reflected:false,by:null,life:9});
 for(let i=0;i<30&&!p.blocks;i++)arena.step(g,{p0:pad([1])},1/30);
 assert.equal(p.hp,arena.HULL);assert.equal(p.blocks,1);assert.ok(s.bolts.some(b=>b.reflected&&b.by===p.id&&b.vy<0),'the shot flies back');
 // Raised as the shot arrived: a perfect parry, whose gold shot does PARRY.hurt (a gunship breaks).
 assert.equal(p.parries,1);run(arena,g,1);assert.equal(gun.hp,Math.max(0,arena.KINDS.gunship.hp-arena.PARRY.hurt),'the returned shot hurts the gunship');
 assert.ok(arena.feedback(g).some(f=>f.cue==='game.unlock'&&f.playerId===p.id),'a parry has its own cue');
 s.bolts.push({id:g.nextId++,x:480,y:120,vx:0,vy:arena.BOLT.speed,owner:gun.id,reflected:false,by:null,life:9});p.invulnerable=0;
 run(arena,g,.6);assert.equal(p.hp,arena.HULL-1,'an unblocked shot hits the ship');
 p.x=200;s.bolts.push({id:g.nextId++,x:480,y:220,vx:0,vy:arena.BOLT.speed,owner:gun.id,reflected:false,by:null,life:9});
 run(arena,g,1);assert.equal(s.core.hp,s.core.max-1,'a shot that gets through hurts the reactor');
});

test('Orbit Crew: every group is announced at its edge before it arrives, and bigger crews meet bigger waves',()=>{
 const solo=arena.create(players(1),7),crew=arena.create(players(4),7);
 assert.ok(crew.public.waveTotal>solo.public.waveTotal*2);
 run(arena,solo,3.05);
 assert.equal(solo.public.enemies.length,0);assert.ok(solo.public.warnings.length>=1,'a warning shows before the first group');
 const w=solo.public.warnings[0];assert.ok(w.x>=0&&w.x<=960&&w.y>=0&&w.y<=640);
 run(arena,solo,1.2);assert.ok(solo.public.enemies.length>0);
 const first=solo.public.enemies[0],off=Math.atan2(first.y-320,first.x-480)-w.angle;
 assert.ok(Math.abs(Math.atan2(Math.sin(off),Math.cos(off)))<.6,'the group comes from the warned side');
});

test('Orbit Crew: the swarm falls with the mothership, and breaking it on the last wave wins',()=>{
 const g=playArena(2),s=g.public;s.wave=s.maxWaves;s.between=0;
 const mother=enemy(g,480,80,'mother',2),drone=enemy(g,100,100);
 s.bullets.push({id:g.nextId++,x:480,y:160,vx:0,vy:-2000,life:1,owner:'p1',color:'#fff'});arena.step(g,{},1/30);
 s.bullets.push({id:g.nextId++,x:480,y:160,vx:0,vy:-2000,life:1,owner:'p1',color:'#fff'});arena.step(g,{},1/30);
 assert.equal(mother.hp,0);assert.equal(drone.hp,0);assert.equal(s.phase,'end');assert.equal(s.result.won,true);assert.equal(s.result.reason,'waves');
 assert.ok(s.ships[1].score>=arena.KINDS.mother.score);
});

test('Orbit Crew: three waves finish through real collisions, with wave and result feedback',()=>{
 const g=arena.create(players(1),7),heard=new Set();
 for(let i=0;i<200*30&&g.public.phase!=='end';i++){arena.step(g,{p0:orbitPatrol(g,'p0')},1/30);for(const f of arena.feedback(g))heard.add(f.cue);}
 assert.equal(g.public.wave,3);assert.equal(g.public.result.won,true);assert.ok(g.public.ships[0].score>0);
 for(const cue of ['game.ready','game.hit','game.unlock','game.win'])assert.ok(heard.has(cue),cue);
});

test('Orbit Crew: ships answer the stick during the 3-2-1, while the waves and the clock wait',()=>{
 const g=arena.create(players(1),7),s=g.public,p=s.ships[0],x=p.x;
 arena.step(g,{p0:pad([0],[1,0,0,0])},.5);
 assert.equal(s.phase,'countdown');assert.ok(p.x>x+40,'the ship flies');assert.ok(s.bullets.length>0,'FIRE shoots');
 assert.equal(s.time,0);assert.equal(s.waveClock,0);assert.equal(s.enemies.length,0);assert.equal(s.warnings.length,0);
 run(arena,g,2.6);assert.equal(s.phase,'play');assert.ok(arena.feedback(g).some(f=>f.cue==='game.ready'));
});

test('Orbit Crew: a host that composes the scene gets one blit, never a second full drawing',()=>{
 const g=arena.create(players(2),7),calls=[],layers=[];
 const ctx=new Proxy({canvas:{width:1280,height:720}},{get:(target,key)=>key in target?target[key]:(...args)=>{calls.push(key);},set:(target,key,value)=>{calls.push('set '+String(key));target[key]=value;return true;}});
 arena.render(ctx,g,{fx:{draw:(layer,c)=>{layers.push(layer);assert.equal(c,ctx);}}});
 assert.deepEqual(layers,['top']);assert.deepEqual(calls,[]);
});

test('Orbit Crew: phone LCD lines fit, name the keys and follow the game',()=>{
 const g=arena.create(players(2),7);
 const lines=()=>arena.view(g,'p0').instruments.lcd;
 assert.ok(lines().every(l=>l.length<=20&&/^[ -~]*$/.test(l)));assert.equal(lines()[2],'HOLD FIRE TO SHOOT');
 run(arena,g,3.2);assert.match(lines()[0],/^HULL ### +KILLS 0$/);assert.match(lines()[1],/^REACTOR 100% WAVE 1$/);
 g.public.ships[0].hp=0;g.public.ships[0].respawn=2.2;assert.equal(lines()[2],'BACK IN 3');
 assert.match(arena.definition.instructions.keyboard,/Space or E/);assert.match(arena.definition.instructions.keyboard,/Shift or Q/);assert.match(arena.definition.instructions.keyboard,/X dashes/);
 for(const word of ['FIRE','SHIELD','DASH'])assert.match(arena.definition.instructions.gamepad,new RegExp(word));
});

test('both games pause reserved disconnects and keep the same progress after JSON restore',()=>{
 for(const mod of [arena,vault]){
  let g=mod.create(players(2),9);run(mod,g,4);const time=g.public.time,timer=g.public.timer;
  mod.connection(g,'p1',false);run(mod,g,3);assert.equal(g.public.time,time);assert.equal(g.public.timer,timer);
  g=revive(JSON.parse(JSON.stringify(g)));mod.connection(g,'p1',true);run(mod,g,.1);assert.ok(g.public.time>time);assert.deepEqual(g.public.pausedFor,[]);
 }
});

test('Signal Vault: all six phones get clues, all four glyphs are covered, and secrets stay private',()=>{
 const g=vault.create(players(6),9),seen=new Set();
 for(const p of g.public.players){
  const f=vault.view(g,p.id).legacy.fragment;assert.ok(f.type==='sequence'||f.pairs.length>0);
  for(const pair of f.pairs||[])seen.add(pair.glyph);
  assert.equal(vault.view(g,p.id).secret,undefined);
 }
 assert.equal(seen.size,4);assert.equal(g.public.answer,undefined);assert.equal(g.public.fragments,undefined);assert.equal(g.public.order,undefined);
 assert.equal(vault.view(g,'outsider').legacy.fragment,null);
});

test('Signal Vault: dial selection belongs to each player and select alone updates the revision',()=>{
 const g=vault.create(players(2),9),revision=g.revision;
 vault.event(g,'p0','select',{index:3});assert.ok(g.revision>revision);
 vault.event(g,'p1','select',{index:1});assert.equal(g.public.selections.p0,3);assert.equal(g.public.selections.p1,1);
 const keys=vault.view(g,'p0').surface.root.children[1].keys;
 assert.ok(keys.every(k=>k.event==='digit'&&!('index' in k.payload)));
 // The digit key from the previous rendered frame uses the host's current selection, then moves on.
 vault.event(g,'p0','select',{index:2});vault.event(g,'p0','digit',{value:8,lock:0});assert.equal(g.public.dials[2],8);assert.equal(g.public.selections.p0,3);
});

test('Signal Vault: gamepad and keyboard submit on an edge, with no repeated alarms while held',()=>{
 const g=vault.create(players(1),9);const wrong=pad([0]);run(vault,g,.6,{p0:wrong});assert.equal(g.public.alarms,1);
 run(vault,g,.2,{});run(vault,g,.1,{p0:wrong});assert.equal(g.public.alarms,2);
 const good=vault.create(players(1),9);good.public.dials=[...good.secret.answer];run(vault,good,.1,{p0:pad([0])});assert.equal(good.public.phase,'sync');
});

test('Signal Vault: rapid face-button edges are not lost to the stick repeat delay',()=>{
 const g=vault.create(players(1),9);vault.step(g,{p0:pad([1])},1/30);assert.equal(g.public.selections.p0,1);
 vault.step(g,{p0:pad([3])},1/30);assert.equal(g.public.dials[1],1);
 vault.step(g,{p0:pad([2])},1/30);assert.equal(g.public.dials[1],0);
 vault.step(g,{p0:pad([],[1,0,0,0])},1/30);assert.equal(g.public.dials[1],1);
});

test('Signal Vault: the local keyboard seat keeps its visible codebook and Space submits',()=>{
 const g=vault.create([{id:'keyboard',name:'Keyboard'}],9);
 const v=vault.view(g,'keyboard');assert.equal(v.kind,'keypad');assert.equal(v.fragment.pairs.length,4);
 g.public.dials=[...g.secret.answer];vault.step(g,{keyboard:pad([0])},1/30);assert.equal(g.public.phase,'sync');
 run(vault,g,2.2,{keyboard:pad([0])});assert.equal(g.public.phase,'play');assert.equal(g.public.alarms,0);
});

test('Signal Vault: a shared pulse needs every phone; a retained hold cannot submit the next lock',()=>{
 const g=vault.create(players(2),9);solve(g);run(vault,g,2.2,{p0:pad([0])});assert.equal(g.public.phase,'sync');assert.equal(g.public.sync,0);
 run(vault,g,2.2,{p0:pad([0]),p1:pad([0])});assert.equal(g.public.phase,'play');assert.equal(g.public.locks,1);assert.equal(g.public.alarms,0);
 run(vault,g,1,{p0:pad([0]),p1:pad([0])});assert.equal(g.public.alarms,0);
});

test('Signal Vault: fifth wrong code and exhausted clock end immediately; stale lock events fail',()=>{
 const g=vault.create(players(2),9);for(let i=0;i<5;i++)assert.equal(vault.event(g,'p0','submit',{}),true);
 assert.equal(g.public.phase,'end');assert.equal(g.public.result.reason,'alarm');assert.equal(vault.event(g,'p0','dial',{index:0,value:2}),false);
 const timed=vault.create(players(1),9,{limit:4});vault.event(timed,'p0','submit',{});assert.equal(timed.public.result.reason,'time');
 const stale=vault.create(players(1),9);solve(stale);run(vault,stale,2.2,{p0:pad([0])});assert.equal(vault.event(stale,'p0','dial',{index:0,value:2,lock:0}),false);
 assert.equal(vault.event(stale,'p0','select',null),false);assert.equal(vault.event(stale,'outsider','submit',{}),false);
});

test('Signal Vault: removing the sequence holder reassigns the clues and the solo symbol order, without losing dials',()=>{
 const g=vault.create(players(2),9),reader=g.public.players.find(p=>g.secret.fragments[p.id].type==='sequence').id,stays=reader==='p0'?'p1':'p0';
 vault.event(g,stays,'dial',{index:2,value:7});vault.connection(g,reader,false,{removed:true});
 assert.equal(g.public.solo,true);assert.equal(g.public.dials[2],7);assert.equal(vault.view(g,stays).legacy.fragment.pairs.length,4);
 run(vault,g,.6);assert.equal(g.public.signal.glyphs.length,4);assert.equal(g.secret.fragments[reader],undefined);
});

test('Signal Vault: every solo twist is solvable from the public symbol order and the private codebook',()=>{
 const g=vault.create(players(1),9),twists=[];
 for(let lock=0;lock<3;lock++){
  run(vault,g,1.4);const signal=g.public.signal,book=new Map(vault.view(g,'p0').legacy.fragment.pairs.map(x=>[x.glyph,x.digit]));
  const glyphs=[...signal.glyphs];twists.push(signal.twist);
  if(signal.twist==='reverse')glyphs.reverse();
  glyphs.forEach((glyph,index)=>vault.event(g,'p0','dial',{index,value:book.get(glyph)}));vault.event(g,'p0','submit',{});
  if(lock<2){run(vault,g,2.2,{p0:pad([0])});run(vault,g,.1,{});}
 }
 assert.deepEqual(twists,['plain','reverse','memory']);assert.equal(g.public.result.won,true);
});
