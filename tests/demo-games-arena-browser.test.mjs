import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdir,writeFile} from 'node:fs/promises';
import path from 'node:path';
import {setTimeout as delay,setImmediate as turn} from 'node:timers/promises';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';
import * as arena from '../examples/games/arena.mjs';
import * as vault from '../examples/games/heist.mjs';
import {orbitPatrol} from './demo-games-orbit-pilot.mjs';
import {touchStickVector} from '../web/gamepad-layout.mjs';

const captures=process.env.DEMO_GAMES_ARENA_CAPTURES;
const pageHTML=`<!doctype html><html><meta charset="utf-8"><title>Controller+ demo games</title>
<style>html,body{margin:0;background:#000;color:#eee;font:15px system-ui}canvas{display:block;width:100vw;height:calc(100vh - 32px);object-fit:contain}footer{text-align:center;height:32px;line-height:32px}</style>
<canvas width="1280" height="720"></canvas><footer></footer><script type="module">
import * as arena from '/sdk/examples/games/arena.mjs';import * as vault from '/sdk/examples/games/heist.mjs';
const ctx=document.querySelector('canvas').getContext('2d');
async function paint(){const frame=await fetch('/frame').then(r=>r.json());window.demoFrame=frame;if(frame){const mod=frame.id==='orbit-crew'?arena:vault;mod.render(ctx,frame,{time:frame.time});document.querySelector('footer').textContent=mod.definition.name+' · '+mod.definition.modes.join(' / ')+' · '+mod.definition.features.join(' · ');}setTimeout(paint,60)}paint();
</script></html>`;
async function local(){
 let state=null,controller=null,module=null;
 const input=new Map(),errors=[],receipts=[];
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/game'){res.writeHead(200,{'Content-Type':'text/html'});res.end(pageHTML);return;}
  if(req.url==='/frame'){res.writeHead(200,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(state?.public||null));return;}
  if(await serveControllerAssets(req,res))return;res.writeHead(404);res.end();
 });
 let port;
 for(port=49660;port<49670;port++){
  try{await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(port,'127.0.0.1',resolve);});break;}catch(e){if(e.code!=='EADDRINUSE')throw e;}
 }
 if(!server.listening)throw new Error('No test port available');
 const origin=`http://127.0.0.1:${server.address().port}`,host=new ControllerHost({server,origin,game:{id:'demo-games-arena',name:'Demo games'},maxPlayers:6});
 host.on('input',e=>input.set(e.playerId,e.input));host.on('error',e=>errors.push(e));host.on('feedback-result',e=>receipts.push(e));
 return {host,input,errors,receipts,origin,get state(){return state;},get controller(){return controller;},
  start(mod,roster,options={}){controller?.close();module=mod;state=mod.create(roster,7,options);controller=mod.connect(host,state,{autoStart:false});host.publish(state.public);return state;},
  async advance(seconds){for(let t=0;t<seconds&&state.public.phase!=='end';t+=1/30){controller.tick(1/30);if(Math.round(t*30)%30===0)await turn();}controller.sync();host.publish(state.public);await delay(25);},
  async close(){controller?.close();await host.close();server.closeAllConnections();if(server.listening)await new Promise(resolve=>server.close(resolve));},
 };
}
async function capture(name,page,phones){
 if(!captures)return;await mkdir(captures,{recursive:true});
 await delay(160);await page.screenshot(path.join(captures,name+'-game.png'));
 for(let i=0;i<phones.length;i++)await phones[i].screenshot(path.join(captures,name+'-phone-'+(i+1)+'.png'));
}
async function key(app,phone,id,index,playerId){
 await phone.press(id);await waitFor(()=>app.input.get(playerId)?.buttons[index]>.5);await app.advance(.04);
 await phone.release(id);await waitFor(()=>app.input.get(playerId)?.buttons[index]<.5);await app.advance(.04);
}
async function viewport(phone,width,height){
 await phone.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});
 await phone.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
 for(const c of await phone.controls()){
  assert.ok(c.rect.every(Number.isFinite),c.id);
  assert.ok(c.center[0]>=0&&c.center[0]<=width&&c.center[1]>=0&&c.center[1]<=height,c.id+' stays on screen');
 }
}
const chrome=await findChrome();
// After a reconnect the controller's geometry must settle before normalized stick gestures (a welcome
// notice that moved the pad made this flaky under load; playtest round 2).
test('Orbit Crew and Signal Vault: full matches, real phone touches, feedback, fallback pads and resume',{skip:chrome?false:'Chrome is not installed',timeout:180000},async()=>{
 const app=await local();
 try{await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const first=await driver.openPhone(app.host.credentials().joinURL,{name:'Pilot',orientation:'landscape',width:844,height:390});
  const second=await driver.openPhone(app.host.credentials().joinURL,{name:'Wing',orientation:'portrait',width:390,height:844});
  const a=await first.ready(),b=await second.ready(),roster=[{id:a.playerId,name:'Pilot'},{id:b.playerId,name:'Wing'}];
  const page=await driver.openPage(app.origin+'/game',{width:1280,height:752});
  let g=app.start(arena,roster);
  await waitFor(async()=>(await first.snapshot()).view?.layout==='compact');
  await second.setSetting('layout','full');
  assert.ok((await first.controls()).some(c=>c.id==='face.west'&&c.label==='DASH'));
  assert.ok(!(await first.controls()).some(c=>c.id==='face.north'),'three named buttons: FIRE, SHIELD and DASH');
  assert.ok(!(await first.controls()).some(c=>c.id==='trigger.right'));
  assert.ok((await second.controls()).some(c=>c.id==='stick.right'));
  await page.waitFor("window.demoFrame?.id==='orbit-crew'");await capture('orbit-onboarding',page,[first,second]);
  // The ship answers the real stick during the 3-2-1, before any enemy arrives.
  const x=g.public.ships[0].x;await first.stick(-.5,.3);await waitFor(()=>app.input.get(a.playerId)?.axes[0]<-.2);await app.advance(.2);
  assert.equal(g.public.phase,'countdown');assert.ok(g.public.ships[0].x<x);await first.release();
  await app.advance(3);
  await first.press('face.east');await waitFor(()=>app.input.get(a.playerId)?.buttons[1]===1);await app.advance(.2);assert.equal(g.public.ships[0].shield,true);await first.release();
  await key(app,first,'face.west',2,a.playerId);assert.ok(g.public.ships[0].dashCooldown>0);
  await second.stick(0,-1,'stick.right');await waitFor(()=>app.input.get(b.playerId)?.axes[3]<-.8);await app.advance(.04);assert.ok(g.public.ships[1].aim< -1);await second.release();
  await first.press('face.south');await second.press('trigger.right');await waitFor(()=>app.input.get(a.playerId)?.buttons[0]===1&&app.input.get(b.playerId)?.buttons[7]===1);
  let waveCapture=false;
  for(let i=0;i<450&&g.public.phase!=='end';i++){
   for(const [phone,seat,angle] of [[first,a,0],[second,b,Math.PI]]){
    const input=orbitPatrol(g,seat.playerId,{ahead:.35,angle,shield:false}),length=Math.max(1,Math.hypot(...input.axes.slice(0,2)));
    const [x,y]=input.axes.slice(0,2).map(value=>value/length);await phone.stick(x,y,'stick.left');
    // phone.stick moves the finger by a fraction of the well. The ship gets the
    // curved axis value, independently checked at fixed points in touch-stick.test.
    const [axisX,axisY]=touchStickVector([x,y],[0,0],1);
    await waitFor(()=>Math.abs(app.controller.inputs[seat.playerId]?.axes[0]-axisX)<.04&&Math.abs(app.controller.inputs[seat.playerId]?.axes[1]-axisY)<.04,
      {message:'Stick did not reach the game for '+seat.playerId+' at step '+i});
   }
   await app.advance(.4);
   if(g.public.wave===2&&!waveCapture){
    waveCapture=true;await capture('orbit-wave-two',page,[first,second]);
    await first.disconnect();await waitFor(()=>g.public.pausedFor.length===1);const time=g.public.time;await app.advance(1);assert.equal(g.public.time,time);
    await capture('orbit-reconnecting',page,[second]);assert.equal((await first.reconnect()).playerId,a.playerId);await waitFor(()=>first.evaluate("!document.documentElement.classList.contains('welcoming')"));await first.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
    await waitFor(()=>app.controller.inputs[a.playerId]?.buttons[0]===1);assert.equal(g.public.pausedFor.length,0);
   }
  }
  assert.equal(g.public.result?.won,true);assert.equal(g.public.wave,3);await capture('orbit-win',page,[first,second]);await first.release();await second.release();
  const orbitFeedback=await first.feedback();assert.ok(orbitFeedback.some(f=>f.frame.mode==='rumble'));assert.ok(orbitFeedback.some(f=>f.frame.cue==='game.hit'));assert.ok(orbitFeedback.some(f=>f.frame.cue==='game.win'));
  assert.equal(orbitFeedback[0].output.headless,true);assert.equal(orbitFeedback[0].output.physicalVibration,false);

  // A combat fixture places one real enemy on a one-hull ship. The ordinary collision and
  // return paths produce the damage and recovery frames, with no fake output API.
  const feedbackStart=(await first.feedback()).length;
  g=app.start(arena,roster);g.public.phase='play';g.public.between=1e6;g.queue=[];g.public.ships[0].hp=1;
  g.public.enemies.push({id:g.nextId++,x:g.public.ships[0].x,y:g.public.ships[0].y,hp:2,speed:0,kind:'drone'});
  await app.advance(.04);assert.equal(g.public.ships[0].hp,0);assert.ok(g.public.ships[0].respawn>0);await capture('orbit-damage',page,[first]);
  await app.advance(arena.RESPAWN+.1);assert.equal(g.public.ships[0].hp,arena.HULL);await capture('orbit-revive',page,[first]);
  // Flying through a green cross repairs the reactor.
  g.public.core.hp=17;const ship=g.public.ships[0];g.public.kits.push({id:g.nextId++,x:ship.x,y:ship.y,life:5});await app.advance(.1);
  assert.equal(g.public.core.hp,19);assert.equal(g.public.kits.length,0);await capture('orbit-repair',page,[first]);
  const combat=(await first.feedback()).slice(feedbackStart);assert.ok(combat.some(f=>f.frame.mode==='rumble'&&f.frame.durationMs===360));assert.ok(combat.some(f=>f.frame.cue==='game.ready'));assert.ok(combat.some(f=>f.frame.cue==='game.pickup'));

  g=app.start(vault,roster);await waitFor(async()=>(await first.snapshot()).view?.surface?.id==='signal-vault/play/0');
  const original=vault.view(g,a.playerId).legacy.fragment;
  await first.disconnect();await waitFor(()=>g.public.pausedFor.length===1);const timer=g.public.timer;await app.advance(3);assert.equal(g.public.timer,timer);await capture('vault-reconnecting',page,[second]);
  assert.equal((await first.reconnect()).playerId,a.playerId);await waitFor(()=>first.evaluate("!document.documentElement.classList.contains('welcoming')"));await first.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');await waitFor(()=>g.public.pausedFor.length===0);assert.deepEqual(vault.view(g,a.playerId).legacy.fragment,original);
  for(let lock=0;lock<3;lock++){
   await waitFor(async()=>(await first.snapshot()).view?.surface?.id===`signal-vault/play/${lock}`);
   await waitFor(async()=>(await second.snapshot()).view?.surface?.id===`signal-vault/play/${lock}`);
   // The reader changes every lock; on the last lock the reader's order reads right to left.
   const v1=(await first.snapshot()).view.legacy.fragment,v2=(await second.snapshot()).view.legacy.fragment;
   const codebook=v1.type==='codebook'?v1:v2,sequence=v1.type==='sequence'?v1:v2;assert.equal(sequence.type,'sequence');
   const book=new Map(codebook.pairs.map(p=>[p.glyph,p.digit])),order=sequence.backwards?[...sequence.order].reverse():sequence.order;
   for(let index=0;index<4;index++){
    await first.tap('dial-'+index);await waitFor(()=>g.public.selections[a.playerId]===index);
    const value=book.get(order[index]);await first.tap('d'+value);await waitFor(()=>g.public.dials[index]===value);
   }
   if(!lock){
    await capture('vault-private-clues',page,[first,second]);
    await viewport(first,568,320);await capture('vault-small-landscape',page,[first]);
    await viewport(first,320,568);await capture('vault-small-portrait',page,[first]);await viewport(first,844,390);
   }
   await first.tap('open');await waitFor(()=>g.public.locks===lock+1);
   if(lock<2){
    assert.equal(g.public.phase,'sync');await waitFor(async()=>(await first.controls()).some(c=>c.id==='hold'));await waitFor(async()=>(await second.controls()).some(c=>c.id==='hold'));
    await first.press('hold');await waitFor(()=>app.input.get(a.playerId)?.buttons[0]===1);await app.advance(.6);assert.equal(g.public.sync,0);
    await second.press('hold');await waitFor(()=>app.input.get(b.playerId)?.buttons[0]===1);await app.advance(.8);await capture('vault-pulse-'+(lock+1),page,[first,second]);await app.advance(1.3);
    await first.release();await second.release();await waitFor(async()=>(await first.snapshot()).view?.surface?.id===`signal-vault/play/${lock+1}`);
   }
  }
  assert.equal(g.public.result.won,true);assert.equal(g.public.alarms,0);await app.advance(.04);await capture('vault-win',page,[first,second]);
  assert.ok((await first.feedback()).some(f=>f.frame.cue==='game.unlock'));assert.ok((await second.feedback()).some(f=>f.frame.mode==='rumble'));

  // The plain pad path has no event keypad. Decode each solo twist from the public signal
  // and the phone's own LCD, then operate the real D-pad and face buttons.
  g=app.start(vault,[roster[0]],{controller:'gamepad'});await first.setSetting('layout','full');
  await waitFor(async()=>(await first.snapshot()).view?.kind==='gamepad');
  for(let lock=0;lock<3;lock++){
   await app.advance(1.4);const signal=g.public.signal,lines=(await first.snapshot()).view.instruments.lcd;
   const book=new Map([...lines.slice(0,2).join(' ').matchAll(/(MOON|STAR|BOLT|WAVE) (\d)/g)].map(m=>[m[1],Number(m[2])]));assert.equal(book.size,4);
   const order=[...signal.glyphs];if(signal.twist==='reverse')order.reverse();
   for(let index=0;index<4;index++){
    const target=book.get(order[index]);for(let n=0;n<target;n++)await key(app,first,'face.north',3,a.playerId);
    assert.equal(g.public.dials[index],target);if(index<3)await key(app,first,'face.east',1,a.playerId);
   }
   if(!lock)await capture('vault-gamepad',page,[first]);
   await key(app,first,'face.south',0,a.playerId);assert.equal(g.public.locks,lock+1);
   if(lock<2){await first.press('face.south');await waitFor(()=>app.input.get(a.playerId)?.buttons[0]===1);await app.advance(2.2);await first.release();await waitFor(()=>app.input.get(a.playerId)?.buttons[0]===0);await app.advance(.04);assert.equal(g.public.alarms,0);}
  }
  assert.equal(g.public.result.won,true);await capture('vault-gamepad-win',page,[first]);

  // A reserved seat may be removed during a lock. Its clue is reassigned immediately.
  g=app.start(vault,roster);await waitFor(async()=>(await second.snapshot()).view?.surface?.id==='signal-vault/play/0');
  app.host.remove(b.playerId);await waitFor(()=>g.public.players.length===1);assert.equal(g.public.solo,true);assert.equal(vault.view(g,a.playerId).legacy.fragment.pairs.length,4);
  assert.deepEqual(app.errors,[]);assert.deepEqual(await page.errors(),[]);assert.deepEqual(await first.errors(),[]);assert.deepEqual(await second.errors(),[]);
  if(captures){await mkdir(captures,{recursive:true});await writeFile(path.join(captures,'feedback.json'),JSON.stringify({orbit:orbitFeedback,vault:await first.feedback(),receipts:app.receipts,hostErrors:app.errors},null,2));}
  await page.close();await first.close();await second.close();
 });}finally{await app.close();}
});
