import test from 'node:test';
import assert from 'node:assert/strict';
import * as orbit from '../examples/games/arena.mjs';
import * as vault from '../examples/games/heist.mjs';
import * as midnight from '../examples/games/vampire.mjs';
import * as racer from '../examples/games/racer.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {privateView} from '../src/instruments.mjs';
import {revive} from '../examples/games/common.mjs';
import {orbitPatrol} from './demo-games-orbit-pilot.mjs';

const pad=(buttons=[],axes=[0,0,0,0])=>{const p=NEUTRAL();p.axes=axes;for(const i of buttons)p.buttons[i]=1;return p;};
const pilot={id:'pilot',name:'Pilot'};
function run(mod,g,seconds,inputs={}){
 for(let left=seconds;left>1e-9&&g.public.phase!=='end';left-=1/30)mod.step(g,typeof inputs==='function'?inputs(g):inputs,Math.min(left,1/30));
 return g.public;
}

test('QA-11: four separate 65 ms direction taps all count on a D-pad, keyboard or stick',()=>{
 for(const [label,input,dial,selected] of [
  ['right button',pad([15]),4,0],['right axis',pad([],[1,0,0,0]),4,0],
  ['left button',pad([14]),6,0],['down button',pad([13]),0,0],
 ]){
  const g=vault.create([pilot],9);
  for(let i=0;i<4;i++){run(vault,g,.065,{pilot:input});run(vault,g,.065);}
  assert.equal(g.public.dials[0],dial,label);assert.equal(g.public.selections.pilot,selected,label);
 }
 const held=vault.create([pilot],9);run(vault,held,.2,{pilot:pad([15])});assert.equal(held.public.dials[0],1);
 run(vault,held,.1,{pilot:pad([15])});assert.equal(held.public.dials[0],2,'a continuous hold still repeats at 250 ms');
 run(vault,held,.02,{pilot:pad([14])});assert.equal(held.public.dials[0],1,'reversing direction acts immediately');
});

test('QA-04: every affected compact result pad exposes START with replay guidance',()=>{
 for(const [mod,view] of [
  [orbit,g=>orbit.view(g,'pilot')],
  [vault,g=>vault.padView(g,'pilot')],
  [midnight,g=>midnight.view(g,'pilot',{mode:'gamepad'})],
 ]){
  const g=mod.create([pilot],7);assert.equal(view(g).start,false);
  g.public.phase='end';g.public.result={won:true,winner:'village'};
  const v=privateView(view(g));assert.equal(v.start,true,mod.definition.name);
  assert.match(v.hint,/START.*play again/i);assert.ok(v.instruments.lcd.some(line=>/START.*PLAY AGAIN/i.test(line)));
 }
});

test('QA-06: a real finish starts one visible window, survives restore, then marks unfinished cars DNF',()=>{
 let g=racer.create([pilot,{id:'first',name:'Nova'}],7),s=g.public;
 s.phase='play';s.time=20;
 Object.assign(s.cars[1],{x:640,y:120,lap:2,nextGate:4,penalty:8});
 racer.step(g,{},.05);
 assert.equal(s.firstFinisher.id,'first');assert.equal(s.firstFinisher.time,20.05);
 assert.equal(s.finishDeadline,50.05,'penalties do not extend the finish window');
 assert.match(racer.view(g,'pilot').instruments.lcd[2],/FINISH IN 30S/);
 assert.ok(g.secret.feedback.some(f=>f.playerId==='pilot'&&f.cue==='game.warning'));
 g=revive(JSON.parse(JSON.stringify(g)));s=g.public;
 s.time=s.finishDeadline-.1;racer.step(g,{},.05);assert.equal(s.phase,'play');
 assert.match(racer.view(g,'pilot').instruments.lcd[2],/FINISH IN 1S/);
 racer.step(g,{},.06);assert.equal(s.phase,'end');assert.equal(s.result.reason,'finish-window');
 assert.equal(s.result.scores.find(p=>p.id==='pilot').dnf,true);
 assert.equal(s.result.scores.find(p=>p.id==='first').dnf,false);
 assert.match(racer.view(g,'pilot').instruments.lcd[2],/DID NOT FINISH/);
 for(const help of Object.values(racer.definition.instructions))assert.match(help,/30-second countdown.*DNF/);
});

test('QA-06: the race clock can shorten the window, and completed racers can finish early',()=>{
 for(const everyone of [false,true]){
  const g=racer.create([pilot,{id:'other',name:'Other'}],7),s=g.public;s.phase='play';s.time=110;
  for(const c of s.cars.slice(everyone?0:1))Object.assign(c,{x:640,y:120,lap:2,nextGate:4});
  racer.step(g,{},.05);assert.equal(s.finishDeadline,120);
  if(everyone){assert.equal(s.phase,'end');assert.equal(s.result.reason,'finish');assert.ok(s.result.scores.every(p=>!p.dnf));}
  else{assert.equal(s.phase,'play');assert.match(racer.view(g,'pilot').instruments.lcd[2],/FINISH IN 10S/);}
 }
});

test('QA-05: holding FIRE without flying loses; the default CPU partner rarely carries it',()=>{
 for(const seed of [1,7,11,42,123])for(const buttons of [[0],[0,1]]){
  const g=orbit.create([pilot],seed);run(orbit,g,200,{pilot:pad(buttons)});
  assert.equal(g.public.result?.won,false,`seed ${seed}, buttons ${buttons}`);
 }
 let wins=0;
 for(let seed=1;seed<=20;seed++){
  const g=orbit.create([pilot,{id:'cpu',name:'Wing',bot:true}],seed);run(orbit,g,200,{pilot:pad([0])});
  if(g.public.result?.won)wins++;
  const idle=orbit.create([pilot,{id:'cpu',name:'Wing',bot:true}],seed);run(orbit,idle,200,{});
  assert.equal(idle.public.result?.won,false,`an idle player with a CPU loses, seed ${seed}`);
 }
 // The CPU guards the far side, so it can sometimes carry a player who only holds FIRE; most of
 // the time the reactor still falls.
 assert.ok(wins<=5,`FIRE alone with a CPU won ${wins} of 20`);
});

test('QA-05: flying at the danger and shooting clears all three waves with or without a CPU',()=>{
 for(const seed of [1,7,11,42,123])for(const cpus of [0,1]){
  const g=orbit.create([pilot,...(cpus?[{id:'cpu',name:'Wing',bot:true}]:[])],seed),heard=new Set();
  for(let i=0;i<200*30&&g.public.phase!=='end';i++){
   orbit.step(g,{pilot:orbitPatrol(g,'pilot')},1/30);for(const f of orbit.feedback(g))heard.add(f.cue);
  }
  assert.equal(g.public.result?.won,true,`seed ${seed}, CPUs ${cpus}`);assert.equal(g.public.wave,3);
  assert.ok(g.public.ships[0].score>0);assert.ok(g.public.core.hp>0);
  for(const cue of ['game.warning','game.ready','game.hit','game.win'])assert.ok(heard.has(cue),cue);
 }
});

test('QA-05: an enemy shot is dodged, shielded back or dashed through; a hit costs one hull',()=>{
 for(const action of ['stay','move','shield','dash']){
  const g=orbit.create([pilot],7),s=g.public,p=s.ships[0];s.phase='play';s.between=1e6;g.queue=[];
  Object.assign(p,{x:480,y:200,heading:0,aim:0});
  const gun={id:g.nextId++,kind:'gunship',x:480,y:-60,vx:0,vy:0,hp:5,max:5,state:'approach',timer:99,orbit:0,dir:1,aim:0,charging:0,target:null,spawnAt:0,seed:0};
  s.enemies.push(gun);s.bolts.push({id:g.nextId++,x:480,y:80,vx:0,vy:orbit.BOLT.speed,owner:gun.id,reflected:false,by:null,life:9});
  if(action==='dash')orbit.step(g,{pilot:pad([2],[1,0,0,0])},1/30);
  run(orbit,g,.9,{pilot:action==='move'?pad([],[1,0,0,0]):action==='shield'?pad([1]):pad()});
  assert.equal(p.hp,action==='stay'?orbit.HULL-1:orbit.HULL,action);
  if(action==='shield')assert.equal(p.blocks,1);
 }
});

test('QA-05: large crews have room to fly, and four or six active players can finish',()=>{
 for(const count of [4,6]){
  const roster=Array.from({length:count},(_,i)=>({id:'p'+i,name:'Pilot '+i})),g=orbit.create(roster,7);
  let most=0;
  run(orbit,g,200,()=>{most=Math.max(most,g.public.enemies.length);return Object.fromEntries(roster.map((p,i)=>[p.id,orbitPatrol(g,p.id,{angle:i*2*Math.PI/count})]));});
  assert.equal(g.public.result?.won,true,`${count} active players`);assert.ok(most>=count*3,'a big crew meets a big swarm');
 }
});

test('QA-14: Orbit keyboard instructions include the actual fire, shield and dash keys',()=>{
 assert.match(orbit.definition.instructions.keyboard,/X dashes/i);
 assert.match(orbit.definition.instructions.keyboard,/Space or E/);
 assert.match(orbit.definition.instructions.keyboard,/Shift or Q/);
});
