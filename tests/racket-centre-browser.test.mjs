import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {withControllerTest,waitFor} from '../testing/index.mjs';
import {startRacketHost} from '../examples/games/racket-host.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {browserOrientation} from '../src/remote.mjs';
import * as racket from '../examples/games/racket.mjs';
import {naturalSwing} from './racket-hand-fixture.mjs';
const dir=process.env.RACKET_CAPTURE_DIR;
const save=async(page,name)=>{if(dir){await mkdir(dir,{recursive:true});await page.screenshot(path.join(dir,name+'.png'));}};
const pause=ms=>new Promise(r=>setTimeout(r,ms));
test('universal CENTER lamp and assisted court through a real local browser controller',{timeout:120000},async()=>{
 const app=await startRacketHost({manual:true,port:49221});
 try {await withControllerTest({tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const phone=await driver.openPhone(app.host.credentials().joinURL,{name:'Player',width:390,height:844,orientation:'portrait'});const seat=await phone.ready();
  await phone.evaluate("document.documentElement.classList.remove('welcoming')");app.advance(.02);app.binding.sync(true);
  await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=>'granted';DeviceMotionEvent.requestPermission=async()=>'granted';})()");
  await phone.tap('remote.motion');await phone.orientation({alpha:0,beta:90,gamma:0});
  await phone.deviceMotion({rotationRate:{beta:0,gamma:0,alpha:0},acceleration:{x:0,y:0,z:0}});
  await waitFor(()=>app.inputs.get(seat.playerId)?.motion?.orientation);await phone.tap('calibrate');
  await phone.evaluate("window.centreCaptureTimer=setInterval(()=>controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}}),60)");
  await waitFor(()=>phone.evaluate("!/^N[1-7]/.test(document.querySelector('.remote-notice').textContent)"),{timeoutMs:20000});
  const measure=()=>phone.evaluate("(()=>{const e=document.querySelector('.remote-centre'),r=e.getBoundingClientRect();return {state:e.dataset.state,text:e.textContent,rect:[r.x,r.y,r.width,r.height],other:[...document.querySelectorAll('.remote-status-heading,.remote-route,.remote-readout,.remote-notice,.remote-keys')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]})}})()");
  const proof=[];
  for(const orientation of ['portrait','landscape']) {
   await phone.rotate(orientation);
   for(const hand of ['right','left']){
    await phone.setSetting('hand',hand);
    assert.equal(await phone.evaluate("document.querySelector('.remote').dataset.hand"),hand);
    let stable;
    for(const [name,alpha,beta] of [['lit',0,90],['arrow',25,90],['dark',25,45]]){
     await phone.orientation({alpha,beta,gamma:0});await pause(18);await phone.deviceMotion({rotationRate:{beta:0,gamma:0,alpha:0},acceleration:{x:0,y:0,z:0}});await pause(40);
     app.advance(.02);app.binding.sync(true);await pause(40);const data=await measure();assert.equal(data.state,name==='arrow'?'prompt':name);
     const geometry=data.other.map(r=>r.slice(0,2));if(stable)assert.deepEqual(geometry,stable,'lamp never moves other LCD content or keys');stable=geometry;
     proof.push({orientation,hand,name,...data});await save(phone,`browser-${orientation==='portrait'?'390x844':'844x390'}-${hand}-${name}`);
    }
   }
  }
  await phone.evaluate('clearInterval(window.centreCaptureTimer)');
  app.binding.close(); // Freeze host status while rendering the independent synthetic game snapshots.
  if(dir)await writeFile(path.join(dir,'lcd-geometry.json'),JSON.stringify(proof,null,2));
  const page=await driver.openPage(app.origin+'/sdk/examples/games/racket.html');await page.waitFor("window.racketFrame?.id==='racket-demo'");
  const show=async(name,change)=>{change(app.game.public);app.game.public.time+=.01;const time=app.game.public.time;await page.waitFor(`window.racketFrame?.time===${time}`);await pause(160);await save(page,'tv-'+name);};
  const roster=app.game.public.players;
  const display=(s,frame)=>{Object.assign(s,structuredClone(frame));s.players=roster;};
  const cold=racket.create(roster,117);
  racket.step(cold,{[seat.playerId]:{...NEUTRAL(),motion:{orientation:browserOrientation({alpha:25,beta:90,gamma:0}),gyro:[0,0,0],accel:[0,0,0]}}},.02);
  await show('ready',s=>display(s,cold.public));
  const natural=naturalSwing({capture:true});
  const incoming=natural.frames.find(f=>f.arrival?.remaining<.35 && f.arrival?.remaining>.3);
  assert.ok(incoming);await show('incoming',s=>display(s,incoming));
  assert.ok(natural.game.public.lastHit);await show('contact',s=>display(s,natural.game.public));
  const block=racket.create([{id:'p',name:'Player'}],117),held={...NEUTRAL(),motion:{orientation:browserOrientation({alpha:0,beta:90,gamma:0}),gyro:[0,0,0],accel:[0,0,0]}};
  for(let i=0;i<600 && !block.public.lastHit;i++)racket.step(block,{p:held},1/120);
  assert.equal(block.public.lastHit?.shot,'Block');await show('block',s=>display(s,block.public));
  const wild=naturalSwing({speed:36}).game;
  for(let i=0;i<420 && !wild.public.wallHit;i++)racket.step(wild,{p:held},1/120);
  assert.equal(wild.public.outcome,null);assert.ok(wild.public.wallHit);await show('power-wall-hit',s=>display(s,wild.public));
  const keyState=structuredClone(block.public);
  keyState.lastHit=null;keyState.ball={phase:'incoming'};keyState.arrival={at:10,point:[0,2.5,3.2],remaining:.5};keyState.lastSwing={source:'button',at:9.5};
  const stroke=await page.evaluate(`(async()=>{
    const {createRacketRenderer}=await import('/sdk/examples/games/racket-scene.mjs');
    const renderer=createRacketRenderer(),canvas=document.createElement('canvas');canvas.width=640;canvas.height=360;
    const state=${JSON.stringify(keyState)},positions=[];
    for(const phase of [-.3,-.08,0,.09,.3]){state.time=10+phase;renderer.render(canvas.getContext('2d'),state,{gameplayOnly:true,time:10+phase});positions.push(renderer.stats().racket);}
    renderer.dispose();return positions;
  })()`);
  assert.ok(stroke[1].worldHand[2]>stroke[2].worldHand[2]+.3,'key prepares just before arrival');
  assert.ok(stroke[3].worldHand[2]<stroke[2].worldHand[2]-.3,'key follows through after arrival');
  assert.deepEqual(stroke[0].worldHand,stroke[4].worldHand,'early key waits and then returns to the handle position');
  for(const pose of stroke)assert.deepEqual(pose.orientation,stroke[0].orientation,'key animation keeps the phone face');
  assert.deepEqual(page.errors(),[]);
  const small=await driver.openPage(app.origin+'/sdk/examples/games/racket.html',{width:390,height:844});await small.waitFor("window.racketFrame?.id==='racket-demo'");await pause(200);await save(small,'host-390x844');
 });}finally{await app.close();}
});
