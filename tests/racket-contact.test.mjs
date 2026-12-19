import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import * as racket from '../examples/games/racket.mjs';
import {HEAD_HEIGHT, headPosition} from '../examples/games/racket-pose.mjs';
import {multiplyQuaternion,rotateVector} from '../src/remote.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {validateInstruments} from '../src/protocol.mjs';
import {reflectedShot} from '../examples/games/racket-contact.mjs';

const rx = a => [Math.sin(a/2), 0, 0, Math.cos(a/2)];
const ry = a => [0, Math.sin(a/2), 0, Math.cos(a/2)];
const player = {id:'p', name:'Player'};
const input = q => ({...NEUTRAL(), motion:{orientation:multiplyQuaternion(rx(Math.PI/2),q), gyro:[0,0,0], accel:[0,0,0]}});
const make = () => {const g=racket.create([player],17);g.public.nextFeed=99;return g;};
function ball(g, q, arrival=.4) {
  const h=headPosition({...g.public,orientation:q});
  g.public.ball={x:h.x,y:h.y-2.75*arrival**2,z:h.z-10*arrival,vx:0,vy:5.5*arrival,vz:10,age:0,at:g.public.time,phase:'incoming'};
}
function stream(g, pose, seconds=.65, hz=100) {
  for(let i=0;i<Math.round(seconds*hz);i++) racket.step(g,{p:input(pose((i+1)/hz))},1/hz);
  return g.public.lastHit;
}

test('a regular handle forehand and the back of the strings return the ball without keys, gyro thresholds or gesture events', () => {
  for(const [back,shot] of [[false,'Forehand'],[true,'Backhand']]) {
    const g=make();ball(g,[0,0,0,1]);
    const hit=stream(g,t=>multiplyQuaternion(rx(Math.max(-1.2,Math.min(1.2,(.4-t)*7))),ry(back?Math.PI:0)));
    assert.equal(g.public.hitId,1,shot);assert.equal(hit.fault,null);assert.ok(['Drive','Slice','Lob','Cross','Smash'].includes(hit.shot));
    assert.ok(g.public.ball.vz < -10,'swing adds power towards the court');
    assert.ok(Math.hypot(...hit.headVelocity)>1.5,'the retained peak uses metres and a real 0.42 m lever');
    assert.equal(hit.source,'motion');
    assert.equal(g.secret.feedback[0].cue,'game.hit');
    validateInstruments(racket.view(g,'p').instruments);
    assert.match(racket.view(g,'p').instruments.lcd.join(' '),new RegExp(hit.shot.toUpperCase()));
  }
});

test('an open face lobs, a closed face drives low, and an angled face sends the ball cross-court', () => {
  for(const [q,shot,check] of [
    [rx(.4),'Lob',b=>b.vy>4],
    [rx(-.25),'Low drive',b=>b.vy<0],
    [ry(.4),'Cross-court',b=>b.vx < -4],
  ]) {
    const normal=rotateVector(q,[0,0,1]);
    const hit=reflectedShot({normal,headVelocity:[0,0,-3],velocity:[0,0,3]});
    const [vx,vy,vz]=hit.velocity;
    assert.equal(hit.shot,shot);assert.ok(check({vx,vy,vz}),shot+' outgoing direction');assert.ok(vz<0);
  }
});

test('a slow block returns softly, a faster swing adds speed and rumble, and an off-centre whiff misses', () => {
  const block=make();ball(block,[0,0,0,1],.2);stream(block,()=>[0,0,0,1],.5);
  assert.equal(block.public.hitId,1);assert.ok(block.public.lastHit.speed<40);
  const fast=make();ball(fast,[0,0,0,1]);stream(fast,t=>rx(Math.max(-1.2,Math.min(1.2,(.4-t)*7))));
  assert.ok(fast.public.lastHit.speed>block.public.lastHit.speed);
  assert.ok(fast.secret.feedback[0].rumble.low>block.secret.feedback[0].rumble.low);
  const whiff=make();ball(whiff,[0,0,0,1],.2);whiff.public.ball.x=8;
  stream(whiff,()=>[0,0,0,1]);assert.equal(whiff.public.hitId,0);
});

test('an expired off-window gesture cannot manufacture a stroke', () => {
  const g=make();ball(g,[0,0,0,1]);g.public.ball.x=8;
  racket.event(g,'p','swing',{t:1,speed:30,power:1,dir:'overhead',hand:'right'});
  for(let i=0;i<240 && !g.public.outcome;i++)racket.step(g,{p:input([0,0,0,1])},.01);
  assert.equal(g.public.hitId,0);
  assert.equal(g.public.outcome.kind,'MISS');
});

test('swept contact finds a fast rotating face between samples at 30, 60 and 100 Hz', () => {
  for(const hz of [30,60,100]) {
    const g=make();ball(g,[0,0,0,1]);
    stream(g,t=>rx(Math.max(-1.2,Math.min(1.2,(.4-t)*12))),.6,hz);
    assert.equal(g.public.hitId,1,hz+' Hz');assert.ok(g.public.ball.vz<-10);
  }
});

test('live motion accepts smart Swing; touch, gamepad and keyboard keep button contact', () => {
  const g=make(),p=input([0,0,0,1]);p.buttons[0]=1;racket.step(g,{p},1/60);
  assert.equal(g.public.lastSwing.source,'button','SWING queues an assisted shot with motion on');
  for(const mode of ['remote','gamepad','keyboard']) {
    const fallback=racket.create([player],17,{mode});fallback.public.nextFeed=99;
    ball(fallback,[0,0,0,1],.2);
    for(let i=0;i<20;i++){const p=NEUTRAL();p.buttons[0]=i===8?1:0;racket.step(fallback,{p},1/60);}
    assert.equal(fallback.public.hitId,1,mode);assert.equal(fallback.public.lastHit.source,'button');
  }
});

test('timestamped host samples survive several inputs per tick and reconnect/CENTER clear their sweep', () => {
  class Host extends EventEmitter {
    players=new Map([['p',{id:'p',connected:true,input:NEUTRAL()}]]);
    on(...args){super.on(...args);return()=>this.off(...args);}
    view(){} state(){} stopFeedback(){} feedback(){} rumble(){}
  }
  const host=new Host(),g=make(),binding=racket.connect(host,g,{autoStart:false});
  try {
    for(const [time,angle] of [[1000,.4],[1010,.2],[1020,0]]) host.emit('input',{playerId:'p',time,input:input(rx(angle))});
    binding.tick(1/60);
    assert.ok(g.secret.poses.length>=3,'retain every pose, rather than only the latest input');
    const times=g.secret.poses.map(p=>p.t);
    assert.ok(Math.abs(times.at(-1)-times.at(-2)-.01)<1e-8,'use source timestamps');
    const saved=JSON.parse(JSON.stringify(g));
    assert.deepEqual(saved.secret.poses,g.secret.poses,'history is serializable');
    host.emit('event',{playerId:'p',event:'remote-center',payload:{t:1021}});
    assert.equal(g.secret.poses.length,0,'CENTER is not a swing');
    host.emit('leave',{playerId:'p'});assert.equal(g.secret.poses.length,0);
  } finally {binding.close();}
  assert.equal(host.listenerCount('input'),0);
  assert.ok(HEAD_HEIGHT>1.8);
});
