import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';
import {startRacketHost} from '../examples/games/racket-host.mjs';
import {naturalSwing,input,physicalSwing,browserAngles} from './racket-hand-fixture.mjs';
import * as racket from '../examples/games/racket.mjs';
import {feedPose,headPosition,wristPosition} from '../examples/games/racket-pose.mjs';
import {rotateVector} from '../src/remote.mjs';

test('racket alone, retained hand model, named feeds and contact match the TV at both sizes and the phone in both orientations', {timeout:90000}, async t=>{
  const chrome=await findChrome();if(!chrome)return t.skip('Chrome is not installed.');
  const app=await startRacketHost({manual:true,port:49224});
  const captures=process.env.HAND_CAPTURE_DIR;
  const forehand=naturalSwing({capture:true}),backhand=racket.create([{id:'p',name:'Player'}],117),block=racket.create([{id:'p',name:'Player'}],117);
  backhand.public.ready=true;backhand.public.nextSide='backhand';racket.step(backhand,{p:input(feedPose('backhand').q)},.01);
  racket.step(block,{p:input([0,0,0,1])},.01);
  for(let i=0;i<300&&!block.public.lastHit;i++)racket.step(block,{p:input(feedPose('forehand').q)},.01);
  assert.equal(block.public.lastHit.shot,'Block');
  const high=racket.create([{id:'p',name:'Player'}],117),q=feedPose('forehand').q;
  for(let i=0;i<=40;i++){
    const p=input(q),a=.3*2*Math.PI/.4**2*Math.sin(2*Math.PI*i/40);
    const orientation=p.motion.orientation;
    p.motion.accel=rotateVector(orientation.map((v,i)=>i<3?-v:v),[0,0,a/9.80665]);
    racket.step(high,{p},.01);
  }
  const target=headPosition(high.public);
  high.public.ball={x:target.x,y:target.y+.15,z:target.z-.6,vx:0,vy:0,vz:10,age:1.5,at:high.public.time,phase:'incoming'};
  const states={forehand:forehand.initial,backhand:backhand.public,high:high.public,contact:forehand.game.public,'still-block':block.public};
  try{await withControllerTest({chromePath:chrome},async driver=>{
    const page=await driver.openPage(app.origin+'/frame',{width:1280,height:720});
    await page.evaluate(`(async()=>{
      const {createRacketRenderer}=await import('/sdk/examples/games/racket-scene.mjs');
      document.body.innerHTML='';document.body.style='margin:0;overflow:hidden';
      const canvas=document.createElement('canvas');document.body.append(canvas);const ctx=canvas.getContext('2d'),renderer=createRacketRenderer();
      window.draw=(state,w,h)=>{canvas.width=w;canvas.height=h;renderer.render(ctx,state,{time:state.time});return renderer.stats();};
      window.dispose=()=>renderer.dispose();
    })()`);
    const proof=[];
    if(captures)await mkdir(captures,{recursive:true});
    for(const [width,height] of [[1280,720],[1920,1080]]){
      await page.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:false});
      for(const [name,state] of Object.entries(states)){
        const stats=await page.evaluate(`window.draw(${JSON.stringify(state)},${width},${height})`);
        proof.push({name,width,height,...stats});
        assert.equal(stats.hand.visible,false);assert.equal(stats.hand.forearm,false);
        assert.ok(Math.hypot(...stats.racket.worldHand.map((v,i)=>v-wristPosition(state)[i]))<1e-8,'drawn hand uses the contact pose');
        const h=headPosition(state);assert.ok(Math.hypot(...stats.racket.worldHead.map((v,i)=>v-[h.x,h.y,h.z][i]))<1e-8,'drawn strings match collision geometry');
        assert.ok(Math.abs(stats.racket.head[0]-width/2)<width*.25,`${name}: racket stays in the middle`);
        assert.ok(stats.camera[1]>stats.racket.worldHead[1],`${name}: camera sits above the racket`);
        for(const [x,y] of stats.racket.outline){assert.ok(x>stats.viewport.x&&x<stats.viewport.x+stats.viewport.width,`${name}: strings clear panels`);assert.ok(y>0&&y<height,`${name}: strings stay in view`);}
        if(name==='contact')assert.equal(stats.contactFlash,true);
        if(captures) {
          await page.evaluate("(()=>{const c=document.querySelector('canvas');c.getContext('2d').getImageData(0,0,c.width,c.height);})()");
          await page.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
          await page.screenshot(path.join(captures,`tv-${width}x${height}-${name}.png`));
        }
      }
    }
    // A real local browser phone receives the game's Remote view and CENTER hint.
    const phone=await driver.openPhone(app.host.credentials().joinURL,{name:'Player',width:390,height:844,orientation:'portrait'});
    const seat=await phone.ready();await phone.evaluate("document.documentElement.classList.remove('welcoming')");
    app.advance(.04);app.binding.sync(true);
    await waitFor(()=>phone.evaluate("document.querySelector('.remote-readout')?.textContent.includes('FACE TV, TAP CENTER')"));
    await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=>'granted';DeviceMotionEvent.requestPermission=async()=>'granted';document.getElementById('motion-button').click();})()");
    await waitFor(async()=>(await phone.motion())?.tilt==='on');
    await phone.orientation({alpha:0,beta:90,gamma:0});
    await phone.evaluate("window.handSensorLoop=setInterval(()=>controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}}),30)");
    await waitFor(()=>app.inputs.get(seat.playerId)?.motion?.orientation);
    app.advance(.04);await phone.tap('calibrate');app.advance(.04);app.binding.sync(true);
    await waitFor(()=>phone.evaluate("document.querySelector('.remote-readout')?.textContent.includes('FOREHAND')"));
    for(const [width,height,orientation] of [[390,844,'portrait'],[844,390,'landscape']]){
      await phone.rotate(orientation);await phone.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      if(orientation==='landscape'){
        for(let i=0;i<2;i++){
          await phone.press('face.east');await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[1]>.5);app.advance(.02);
          await phone.release();await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[1]<.5);app.advance(.02);
        }
        app.binding.sync(true);await waitFor(()=>phone.evaluate("document.querySelector('.remote-readout')?.textContent.includes('BACKHAND')"));
      }
      for(const c of await phone.controls())assert.ok(c.center[0]>=0&&c.center[0]<=width&&c.center[1]>=0&&c.center[1]<=height,c.id);
      const text=await phone.evaluate("document.getElementById('status-action').textContent");
      assert.match(racket.view(app.game,app.game.public.players[0].id).hint,/racket moves to the ball/);
      if(captures)await phone.screenshot(path.join(captures,`phone-${width}x${height}.png`));
      proof.push({phone:[width,height],text});
    }
    // Deliver the actual stationary-contact fixture through the host's normal LCD view.
    app.game.public.lastHit={...block.public.lastHit,at:app.game.public.time};app.game.public.feedSide=block.public.feedSide;app.binding.sync(true);
    await waitFor(()=>phone.evaluate("document.querySelector('.remote-readout')?.textContent.includes('BLOCK')"));
    await phone.rotate('portrait');await phone.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
    if(captures)await phone.screenshot(path.join(captures,'phone-390x844-still-block.png'));
    await phone.evaluate('clearInterval(window.handSensorLoop)');
    assert.deepEqual(page.errors(),[]);assert.deepEqual(phone.errors(),[]);assert.deepEqual(app.errors,[]);
    if(captures)await writeFile(path.join(captures,'render-proof.json'),JSON.stringify(proof,null,2));
    await page.evaluate('window.dispose()');
  });}finally{await app.close();}
});

test('the browser Hand setting drives mirrored physical forehand/backhand trials at 60 and 100 Hz', {timeout:90000}, async t=>{
  const chrome=await findChrome();if(!chrome)return t.skip('Chrome is not installed.');
  const app=await startRacketHost({manual:true,port:49227}),results=[];
  let running=false,last=performance.now();
  const timer=setInterval(()=>{const now=performance.now(),dt=(now-last)/1000;last=now;if(running)app.advance(Math.min(.1,dt));},8);
  try{await withControllerTest({chromePath:chrome},async driver=>{
    const phone=await driver.openPhone(app.host.credentials().joinURL,{name:'Player',width:390,height:844,orientation:'portrait'});
    const seat=await phone.ready();
    await phone.setSetting('hand','left');
    await waitFor(()=>app.game.public.hand.hand==='left');
    assert.equal(racket.view(app.game,seat.playerId).hand,'left');
    await phone.evaluate("(()=>{document.documentElement.classList.remove('welcoming');DeviceOrientationEvent.requestPermission=async()=>'granted';DeviceMotionEvent.requestPermission=async()=>'granted';document.getElementById('motion-button').click();})()");
    await waitFor(async()=>(await phone.motion())?.tilt==='on');
    await phone.orientation({alpha:0,beta:90,gamma:0});
    await phone.deviceMotion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}});
    await waitFor(()=>app.inputs.get(seat.playerId)?.motion?.orientation);
    await phone.tap('calibrate');app.advance(.04);
    for(const hz of [60,100])for(const side of ['forehand','backhand']) {
      running=false;app.game.public.ball=null;app.game.public.lastHit=null;app.game.public.nextFeed=99;app.game.public.nextSide=side;
      const first=physicalSwing({side,hand:'left'})(0).motion;
      await phone.orientation(browserAngles(first.orientation));
      await phone.deviceMotion({rotationRate:{beta:0,gamma:0,alpha:0},acceleration:{x:0,y:0,z:0}});
      await waitFor(()=>app.inputs.get(seat.playerId)?.motion?.orientation);
      app.advance(.02);
      await phone.press('face.east');await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[1]>.5);app.advance(.01);
      await phone.release();await waitFor(()=>app.inputs.get(seat.playerId)?.buttons[1]<.5);app.advance(.01);
      assert.equal(app.game.public.feedSide,side);
      const path=physicalSwing({side,hand:'left',arrival:1.52-app.game.public.ball.age}),rows=[];
      for(let i=0;i<=hz*2.1;i++) {
        const motion=path(i/hz).motion;
        rows.push({t:i*1000/hz,o:browserAngles(motion.orientation),r:{beta:motion.gyro[0]*180/Math.PI,gamma:motion.gyro[1]*180/Math.PI,alpha:motion.gyro[2]*180/Math.PI},a:{x:motion.accel[0]*9.80665,y:motion.accel[1]*9.80665,z:motion.accel[2]*9.80665}});
      }
      last=performance.now();running=true;
      await phone.evaluate(`(async()=>{const rows=${JSON.stringify(rows)},base=performance.now();for(const row of rows){const wait=base+row.t-performance.now();if(wait>0)await new Promise(r=>setTimeout(r,wait));const o=new DeviceOrientationEvent('deviceorientation',row.o),m=new DeviceMotionEvent('devicemotion',{rotationRate:row.r,acceleration:row.a});Object.defineProperty(o,'timeStamp',{value:base+row.t});Object.defineProperty(m,'timeStamp',{value:base+row.t});dispatchEvent(o);dispatchEvent(m);}})()`);
      running=false;
      const hit=app.game.public.lastHit;results.push({hz,side,hand:app.game.public.hand.hand,hit});
      assert.ok(hit,`${hz} Hz left ${side}`);assert.equal(hit.source,'motion');assert.equal(hit.fault,null);assert.notEqual(hit.shot,'Block');assert.equal(app.game.public.hand.hand,'left');
    }
    if(process.env.HAND_CAPTURE_DIR)await writeFile(path.join(process.env.HAND_CAPTURE_DIR,'browser-left-trials.json'),JSON.stringify(results,null,2));
    assert.deepEqual(phone.errors(),[]);assert.deepEqual(app.errors,[]);
  });}finally{clearInterval(timer);await app.close();}
});
