import test from 'node:test';
import assert from 'node:assert/strict';
import * as racket from '../examples/games/racket.mjs';
import {restoreGame} from '../examples/games/index.mjs';
import {poseAt, sweptContact, reflectedShot} from '../examples/games/racket-contact.mjs';
import {HEAD_HEIGHT, HEAD_LEVER, SCENE_SCALE, wristPosition, sceneHand, feedPose} from '../examples/games/racket-pose.mjs';
import {Host,input,rx,naturalSwing,physicalSwing,modelSample} from './racket-hand-fixture.mjs';
import {multiplyQuaternion,rotateVector} from '../src/remote.mjs';

// Contact fixtures start after the centre handshake, tested in racket-assist.test.mjs.
const createReady=(...args)=>{const g=racket.create(...args);g.public.ready=true;return g;};
const norm=v=>Math.hypot(...v);
test('timestamped natural forehand/backhand swings hit their named feeds at 60 and 100 Hz with either hand', () => {
  for(const hand of ['right','left'])for(const hz of [60,100])for(const side of ['forehand','backhand']){
    const {game}=naturalSwing({side,hz,hand});
    assert.equal(game.public.hitId,1,`${hand} ${hz} ${side}`);
    assert.equal(game.public.lastHit.source,'motion');assert.equal(game.public.lastHit.fault,null);assert.ok(['Drive','Slice','Lob','Cross','Smash'].includes(game.public.lastHit.shot));
    assert.ok(game.public.ball.vz<0);assert.ok(norm(game.public.lastHit.headVelocity)>3);
    const hit=game.public.lastHit;assert.ok(Math.hypot(...hit.assistedHead.map((v,i)=>v-[hit.x,hit.y,hit.z][i]))<.6,'assisted strings meet the ball');
    assert.ok(racket.view(game,'p').instruments.lcd.includes(side.toUpperCase()));
  }
});

test('host controller-mode selects the mirrored arm and view before left-handed feeds at both rates', () => {
  for(const hz of [60,100])for(const side of ['forehand','backhand']) {
    const host=new Host(),game=createReady([{id:'p',name:'Player'}],117),binding=racket.connect(host,game,{autoStart:false});
    host.emit('event',{playerId:'p',event:'controller-mode',payload:{mode:'remote',hand:'left'}});
    assert.equal(game.public.hand.hand,'left');assert.equal(racket.view(game,'p').hand,'left');
    game.public.nextFeed=99;game.public.nextSide=side;
    const path=physicalSwing({side,hand:'left'});
    for(let i=0;i<hz*2;i++) {
      const t=i/hz,p=path(t);p.buttons[1]=i===0?1:0;
      host.emit('input',{playerId:'p',input:p,time:1000+t*1000});binding.tick(1/hz);
      if(game.public.lastHit)break;
    }
    assert.equal(game.public.hitId,1,`${hz} Hz ${side}`);
    host.emit('event',{playerId:'p',event:'controller-mode',payload:{mode:'remote'}});
    assert.equal(game.public.hand.hand,'right');assert.equal(game.secret.poses.length,0);
    binding.close();
  }
});

test('holding either feed pose still reports Block with a soft wall return at both rates', () => {
  for(const hz of [60,100])for(const side of ['forehand','backhand']) {
    const g=createReady([{id:'p',name:'Player'}],117);g.public.nextSide=side;
    for(let i=0;i<hz*3;i++) {
      racket.step(g,{p:input(feedPose(side).q)},1/hz);
      if(g.public.lastHit)break;
    }
    assert.equal(g.public.hitId,1);assert.equal(g.public.lastHit.shot,'Block');
    assert.equal(norm(g.public.lastHit.headVelocity),0);
    assert.ok(g.public.lastHit.speed>0&&g.public.lastHit.speed<30);
    assert.equal(racket.view(g,'p').instruments.lcd[0],'BLOCK - POWER 12');
  }
});

test('slow contacts remain Block for lob, low and cross-court directions without changing reflection', () => {
  for(const normal of [[0,0,1],[0,.5,Math.sqrt(.75)],[0,-.5,Math.sqrt(.75)],[.5,0,Math.sqrt(.75)]])for(const speed of [0,1.19]) {
    const contact={normal,headVelocity:[0,0,-speed],velocity:[0,0,3]},shot=reflectedShot(contact);
    assert.equal(shot.shot,'Block');
    const relative=contact.velocity.map((v,i)=>v-contact.headVelocity[i]),dot=relative.reduce((n,v,i)=>n+v*normal[i],0);
    const outgoing=relative.map((v,i)=>v-1.75*dot*normal[i]+contact.headVelocity[i]);
    assert.ok(Math.abs(shot.speed-norm(outgoing)*3.6)<1e-10);
  }
});

test('relaxed and hard timestamped strokes have honest speeds with the same drawn racket', () => {
  for(const hz of [60,100]) {
    const slow=naturalSwing({hz,speed:12}).game, fast=naturalSwing({hz,speed:36}).game;
    for(const g of [slow,fast]){
      const hit=g.public.lastHit,b=g.public.ball;
      assert.equal(hit.speed,Math.round(Math.hypot(b.vx,b.vy+5.5*(g.public.time-hit.at),b.vz)/SCENE_SCALE*3.6));
      assert.equal(hit.fault,null);
    }
    assert.ok(fast.public.lastHit.power>=slow.public.lastHit.power,'power saturates at one');
  }
  // At 12 rad/s a 0.42 m lever adds 5.04 m/s, regardless of the scene's 1.855 lever.
  const p=poseAt([{t:0,q:rx(.12),hand:[0,0,0],velocity:[0,0,-2]}, {t:.02,q:rx(-.12),hand:[0,0,-.04],velocity:[0,0,-2]}],.01);
  const ball={x:0,y:HEAD_HEIGHT,z:-.1,vx:0,vy:0,vz:3*SCENE_SCALE};
  const c=sweptContact(ball,.035,.01,[{t:0,q:rx(.12),hand:[0,0,0],velocity:[0,0,-2]}, {t:.02,q:rx(-.12),hand:[0,0,-.04],velocity:[0,0,-2]}],[0,0,0]);
  assert.ok(c);assert.ok(Math.abs(c.headVelocity[2]+(12*HEAD_LEVER+2))<.1);
  assert.ok(Math.abs(reflectedShot(c).speed-52.452)<1);
  assert.ok(p.hand[2]<0,'contact interpolates translation');
});

test('every pose owns its hand position and contact includes translation without any rotation', () => {
  const samples=[{t:0,q:[0,0,0,1],hand:[-2,0,0],velocity:[1,0,-3]}, {t:.1,q:[0,0,0,1],hand:[2,0,-1],velocity:[1,0,-3]}];
  const ball={x:0,y:HEAD_HEIGHT,z:-.5,vx:0,vy:0,vz:0};
  const contact=sweptContact(ball,.065,.02,samples,[99,99,99]);
  assert.ok(contact,'the per-sample hand sweep reaches the ball');
  assert.deepEqual(contact.headVelocity,[1,0,-3]);
  const away=samples.map(s=>({...s,hand:[8,0,s.hand[2]]}));
  assert.equal(sweptContact(ball,.065,.02,away,[0,0,0]),null,'the latest wrist cannot grant a historical hit');
});

test('high and low strings, an open-face lob and an angled return work with a natural stroke and no keys', () => {
  const cases=[['high',-.12,rx(.3),'Lob'],['low',1.1,rx(-.2),null],['angled',-.3,[0,Math.sin(.2),0,Math.cos(.2)],'Cross-court']];
  const heights=[];
  for(const [name,lean,face,expected] of cases){
    const rz=a=>[0,0,Math.sin(a/2),Math.cos(a/2)];
    const q=multiplyQuaternion(face,rz(lean)),g=createReady([{id:'p',name:'Player'}],3);
    racket.step(g,{p:input(q)},.01);g.public.nextFeed=99;
    const target=racket.racketPosition(g.public);heights.push(target.y);
    const arrival=.3;
    g.public.ball={x:target.x,y:target.y-2.75*arrival**2,z:target.z-10*arrival,vx:0,vy:5.5*arrival,vz:10,age:0,at:g.public.time,phase:'incoming'};
    for(let i=1;i<=55;i++){
      const t=i/100;
      racket.step(g,{p:modelSample(time=>input(multiplyQuaternion(rx(Math.max(-.9,Math.min(.9,(arrival-time)*9))),q)).motion.orientation,t)},.01);
    }
    assert.equal(g.public.hitId,1,name);if(expected)assert.ok(g.public.lastHit.normal.every(Number.isFinite),name+' retains the face');
  }
  assert.ok(heights[0]-heights[1]>.8,'high and low balls differ by over 0.8 scene metres');
});

test('CENTER restarts the inertial window and feeds an easy forehand first, then alternates; fallbacks remain live', () => {
  const g=createReady([{id:'p',name:'Player'}],3);
  racket.step(g,{p:input(feedPose('backhand').q)},.01);
  racket.event(g,'p','remote-center',{t:10});
  assert.equal(g.public.nextSide,'forehand');assert.equal(g.public.hand.time,null);assert.deepEqual(g.public.hand.deviation,[0,0,0]);
  const seen=[];
  for(let i=0;i<4;i++){
    const p=input([0,0,0,1]);p.buttons[1]=1;racket.step(g,{p},.02);seen.push(g.public.feedSide);
    p.buttons[1]=0;racket.step(g,{p},.02);
  }
  assert.deepEqual(seen,['forehand','backhand','forehand','backhand']);
  assert.match(racket.view(g,'p').hint,/racket moves to the ball/);
  for(const mode of ['remote','gamepad','keyboard']){
    const fallback=createReady([{id:'p',name:'Player'}],3,{mode});
    racket.step(fallback,{p:{axes:[1,-1,0,0],buttons:[1]}},.02);
    assert.deepEqual(wristPosition(fallback.public),[2,1.8699999999999999,3.45]);assert.equal(fallback.public.lastSwing.source,'button');
    racket.event(fallback,'p','remote-center',{t:20});assert.equal(fallback.public.nextSide,'forehand');
    if(mode==='remote')assert.equal(fallback.public.ready,false,'motion must find the ready pose again');
  }
});

test('input-time hand state and swept history replay exactly after JSON restoration', () => {
  const host=new Host(),g=createReady([{id:'p',name:'Player'}],9),binding=racket.connect(host,g,{autoStart:false});
  for(let t=0;t<=200;t+=10){host.emit('input',{playerId:'p',input:input(rx(t/400),[1,0,0],[0,0,-.5]),time:1000+t});binding.tick(.01);}
  binding.close();const clone=restoreGame('racket-demo',JSON.parse(JSON.stringify(g))).state;
  for(let i=0;i<50;i++){const p=input(rx(.5-i*.01),[1,0,0]);racket.step(g,{p},.01);racket.step(clone,{p},.01);}
  assert.equal(JSON.stringify(g),JSON.stringify(clone));
  assert.ok(g.secret.poses.every(p=>Array.isArray(p.hand)&&Array.isArray(p.velocity)));
  assert.ok(sceneHand(g.public.hand.phone).every(Number.isFinite));
});
test('a host clock that runs 1% ahead of the phone never turns a moving stroke into a still Block (60/100 Hz, either hand)', () => {
  // /play steps 1/30 s on a 33 ms timer. The pose clock must follow that drift, and a contact
  // just past the newest pose keeps the measured motion instead of a zero-velocity racket.
  for(const hand of ['right','left'])for(const hz of [60,100]){
    const phase=hz===60?0:.007,path=physicalSwing({hand,side:'forehand',speed:12,kind:'lob',arrival:1.52+phase-1/30});
    const host=new Host(),game=createReady([{id:'p',name:'Player'}],117,{hand}),binding=racket.connect(host,game,{autoStart:false});
    game.public.nextFeed=99;
    let sensor=0,tick=0;
    while(Math.min(sensor/hz,phase+tick*.033)<2.3){
      if(sensor/hz<=phase+tick*.033){const sample=path(sensor/hz);sample.buttons[1]=sensor/hz<.1?1:0;host.emit('input',{playerId:'p',input:sample,time:1000+sensor*1000/hz});sensor++;}
      else{binding.tick(1/30);tick++;if(game.public.lastHit)break;}
    }
    const hit=game.public.lastHit;
    assert.ok(hit,`${hand} ${hz} Hz hits`);
    assert.ok(norm(hit.headVelocity)>3,`${hand} ${hz} Hz keeps the racket's motion: ${norm(hit.headVelocity).toFixed(2)} m/s`);
    assert.notEqual(hit.shot,'Block',`${hand} ${hz} Hz is a real stroke`);
    binding.close();
  }
});
