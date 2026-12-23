import test from 'node:test';
import assert from 'node:assert/strict';
import * as racket from '../examples/games/racket.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {browserOrientation,rotateVector} from '../src/remote.mjs';
import {headPosition,wristPosition,RACKET_POINTS} from '../examples/games/racket-pose.mjs';
import {wallAim,wallShot,COURT} from '../examples/games/racket-assist.mjs';
import {playSeason,SEASON_PLAYERS} from '../testing/racket-season.mjs';
const ready=()=>({...NEUTRAL(),motion:{orientation:browserOrientation({alpha:0,beta:90,gamma:0}),gyro:[0,0,0],accel:[0,0,0]}});
test('first feed waits for the universal ready pose; view opts into easing',()=>{
 const g=racket.create([{id:'p'}],4);
 for(let i=0;i<240;i++)racket.step(g,{p:{...ready(),motion:{...ready().motion,orientation:[0,0,0,1]}}},1/120);
 assert.equal(g.public.feedId,0);
 for(let i=0;i<240;i++)racket.step(g,{p:ready()},1/120);
 assert.ok(g.public.feedId>0);assert.equal(racket.view(g,'p').autoCentre,true);assert.equal(racket.view(g,'p').centre,undefined,'start prompt clears during play');
});
test('assisted wall rallies keep keys, held phones and natural swings in play',()=>{
 for(const kind of SEASON_PLAYERS){
  const result=playSeason(kind,{seconds:30});
  assert.ok(result.wallHits>8,JSON.stringify(result));
  assert.deepEqual(result.faults,{NET:0,WIDE:0,LONG:0,MISS:0});
  if(result.targetRate!==null)assert.ok(result.targetRate>.85,kind);
 }
});
test('racket and handle stay above the court, in front of player and away from net',()=>{
 const g=racket.create([{id:'p'}],4);g.public.machine=false;
 for(let beta=-180;beta<=180;beta+=10)for(let gamma=-90;gamma<=90;gamma+=15){
   const input=ready();input.motion.orientation=browserOrientation({alpha:beta,beta,gamma});racket.step(g,{p:input},1/60);
   const h=headPosition(g.public),w=wristPosition(g.public);
   for(const point of RACKET_POINTS){const p=rotateVector(g.public.drawPose?.q||g.public.orientation,point).map((v,i)=>v+w[i]);assert.ok(Math.abs(p[0])<=4.401 && p[1]>=.119 && p[2]>=-1.601 && p[2]<=5.301,JSON.stringify(p));}
   assert.ok(h.z>=-3.6 && h.z<=5.4 && w[2]>=-3.6 && w[2]<=5.4);
 }
});

test('SWING waits when early and connects late with motion on; an expired key cannot manufacture a stroke',()=>{
 for(const timing of [-.6,.18]){
  const g=racket.create([{id:'p'}],3),input=ready();g.public.ready=true;g.public.nextFeed=99;
  g.public.ball={x:1.1,y:1,z:-6.8,vx:0,vy:4.1,vz:10,phase:'incoming',at:0,age:0};
  for(let i=0;i<170;i++){
   input.buttons[0]=Math.abs(i/120-(1+timing))<1/120?1:0;
   racket.step(g,{p:input},1/120);
   if(i/120<.9)assert.equal(g.public.hitId,0,'early key waits for arrival');
  }
  assert.equal(g.public.lastHit.source,'button');assert.equal(g.public.lastHit.power,.55);assert.equal(g.public.lastHit.fault,null);
 }
});

test('ordinary faces and measured speeds clear the net even from low contact points',()=>{
 for(const y of [.12,.3,.6,1.2,2.5,4.8])for(const speed of [1.2,4,8,11])for(const x of [-.7,0,.7]){
  const point=[0,y,3.2],shot=wallShot(point,wallAim(Math.asin(x),0),Math.min(1,speed/8));
  const t=(-2.6-point[2])/shot.velocity[2];
  assert.ok(point[1]+shot.velocity[1]*t-2.75*t*t>=COURT.netTop+.3-1e-8,`low contact ${y}, speed ${speed}`);
 }
});

// Side rule (SIDE in racket-assist.mjs): the help never swaps the racket across the body.
import {feedPose} from '../examples/games/racket-pose.mjs';
import {SIDE} from '../examples/games/racket-assist.mjs';
import {multiplyQuaternion} from '../src/remote.mjs';
function sideRally(holdSide,ballSide,{swing=false}={}){
 const g=racket.create([{id:'p'}],5),s=g.public,hold={...NEUTRAL(),motion:{orientation:multiplyQuaternion([Math.SQRT1_2,0,0,Math.SQRT1_2],feedPose(holdSide).q),gyro:[0,0,0],accel:[0,0,0]}};
 s.ready=true;s.nextFeed=99;s.nextSide=ballSide;
 for(let i=0;i<60;i++)racket.step(g,{p:hold},1/120);
 racket.step(g,{p:{...hold,buttons:hold.buttons.map((v,i)=>i===1?1:v)}},1/120);
 let gap=null,swung=false;
 for(let i=0;i<500 && !s.lastHit && !s.outcome;i++){
  if(s.arrival)gap=s.arrival.gap;
  if(swing && !swung && s.arrival?.remaining<.08){racket.event(g,'p','swing',{t:1000+i,dir:'forehand',speed:12,power:.7,hand:'right'});swung=true;}
  racket.step(g,{p:hold},1/120);
 }
 return {g,gap};
}
test('racket on the right cannot meet a ball on the left; on the left it can',()=>{
 for(const swing of [false,true]){
  const wrong=sideRally('forehand','backhand',{swing});
  assert.ok(wrong.gap>SIDE.miss,`wrong-side gap ${wrong.gap} m`);
  assert.equal(wrong.g.public.lastHit,null,'no hit, no shank');
  assert.equal(wrong.g.public.outcome?.kind,'MISS');assert.equal(wrong.g.public.outcome?.side,'left');
  for(const side of ['backhand','forehand']){
   const right=sideRally(side,side,{swing});
   assert.ok(right.gap<=SIDE.full,`own-side gap ${right.gap} m`);
   assert.ok(right.g.public.lastHit,`${side} ball met on its own side`);assert.equal(right.g.public.lastHit.fault,null);
  }
 }
 const left=sideRally('backhand','forehand');assert.equal(left.g.public.lastHit,null,'and the other way round');
});
