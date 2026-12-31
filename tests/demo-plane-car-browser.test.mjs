import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {withControllerTest, findChrome, waitFor} from '../testing/index.mjs';
import {startDemoHost} from '../examples/games/demo-host.mjs';
const artifacts=process.env.DEMO_PLANE_CAR_ARTIFACTS;
const workTmp=new URL('../tmp/',import.meta.url);
const chrome=await findChrome();
const read=(app,id)=>app.binding.inputs[id];
async function sensors(phone,beta,gamma) {
  // Real phones keep sampling while the TV renders. Keep that stream alive for captures too.
  await phone.evaluate(`(() => {window.demoOrientation={alpha:0,beta:${beta},gamma:${gamma}};
    window.demoSensorTimer ||= setInterval(()=>controllerPlusTest.orientation(window.demoOrientation),100);})()`);
  await phone.orientation({alpha:0,beta,gamma});
  await phone.deviceMotion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0},interval:16});
}
async function button(app,phone,id,index,seconds=.1) {
  await phone.press(id);await waitFor(()=>read(app,phone.playerId)?.buttons[index]>.5);app.advance(seconds);
  const held=structuredClone(app.game.public.vehicle);
  await phone.release(id);await waitFor(()=>read(app,phone.playerId)?.buttons[index]<.5);app.advance(1/60);
  return held;
}
// The plane's renderer builds terrain a few chunks per frame; draw frames until it is done.
const settle=page=>page.evaluate('(async()=>{let s;for(let i=0;i<300;i++){s=await demo.frame();if(!s?.pending)break;}return s;})()');
async function capture(page,name) {
  if(artifacts)await page.screenshot(path.join(artifacts,name+'.png'));
}

test('Plane and Car: real browser phones tilt, centre, drive, brake and receive live instruments',
  {skip:!chrome&&'Install Chrome or set CHROME_PATH.',timeout:180000},async()=>{
  if(artifacts)await mkdir(artifacts,{recursive:true});await mkdir(new URL('plane/',workTmp),{recursive:true});
  let chromePath=chrome;
  if(process.env.DEMO_SOFTWARE_WEBGL==='1') {
    chromePath=fileURLToPath(new URL('plane/headless-vehicle-chrome',workTmp));
    await writeFile(chromePath,`#!/bin/sh\nexec '${chrome.replaceAll("'","'\\''")}' --use-angle=swiftshader --enable-unsafe-swiftshader "$@"\n`,{mode:0o700});
  }
  const results=[];
  await withControllerTest({chromePath,timeoutMs:25000},async driver=>{
    // Car Demo has its own drive and controls since its redo: car-demo-browser.test.mjs.
    for(const gameId of ['plane-demo']) {
      const app=await startDemoHost({gameId,manual:true}),plane=gameId==='plane-demo';
      let phone,page;
      try {
        page=await driver.openPage(app.origin,{width:1280,height:720});
        await page.waitFor('demo.stats()?.triangles > 0');
        const keyboardStart=structuredClone(app.game.public.vehicle);
        for(const code of ['KeyE','ArrowRight'])await page.send('Input.dispatchKeyEvent',{type:'keyDown',code,key:code==='KeyE'?'e':'ArrowRight'});
        await waitFor(()=>app.binding.inputs.keyboard?.buttons[7]>.5&&app.binding.inputs.keyboard?.buttons[15]>.5);app.advance(1);
        const keyboardMove=structuredClone(app.game.public.vehicle);
        assert.ok(keyboardMove.speed>keyboardStart.speed+5);assert.ok(keyboardMove.yaw<keyboardStart.yaw);
        for(const code of ['KeyE','ArrowRight'])await page.send('Input.dispatchKeyEvent',{type:'keyUp',code,key:code==='KeyE'?'e':'ArrowRight'});
        await waitFor(()=>app.binding.inputs.keyboard?.buttons[7]===0&&app.binding.inputs.keyboard?.buttons[15]===0);app.advance(.1);
        for(const [code,key,index]of [['KeyR','r',8],['Enter','Enter',9],['Enter','Enter',9]]) {
          await page.send('Input.dispatchKeyEvent',{type:'keyDown',code,key});await waitFor(()=>app.binding.inputs.keyboard?.buttons[index]>.5);app.advance(.1);
          await page.send('Input.dispatchKeyEvent',{type:'keyUp',code,key});await waitFor(()=>app.binding.inputs.keyboard?.buttons[index]===0);app.advance(.1);
        }
        assert.equal(app.game.public.vehicle.camera,1);assert.equal(app.game.public.vehicle.paused,false);
        phone=await driver.openPhone(app.joinURL,{name:'Pilot',orientation:'landscape',width:844,height:390,mode:'gamepad'});
        const seat=await phone.ready();phone.playerId=seat.playerId;
        await waitFor(async()=>(await phone.snapshot()).mode===(plane?'flight':'wheel'));
        const p=app.game.public.vehicle;
        await page.evaluate('demo.frame()');await capture(page,`${gameId}-waiting-tv-1280`);
        await waitFor(async()=>(await phone.snapshot()).view.instruments.lcd.at(-1)==='MOVE YOUR PHONE');
        const first=await phone.snapshot();assert.equal((await phone.motion()).tilt,'on');
        assert.equal(first.view.faceLabels['face.east'],'BRAKE');
        if(artifacts)await phone.screenshot(path.join(artifacts,`${gameId}-waiting-phone.png`));
        await sensors(phone,0,plane?-60:-90);
        await waitFor(()=>p.motion.tilt==='on'&&p.motion.receiving);
        await phone.tap('calibrate');await sensors(phone,0,plane?-60:-90);
        await waitFor(()=>Math.abs(read(app,seat.playerId)?.axes[0]||0)<.02);
        const start={x:p.x,y:p.y,z:p.z,yaw:p.yaw,speed:p.speed};
        await sensors(phone,25,plane?-80:-90);
        await waitFor(()=>read(app,seat.playerId)?.axes[0]>.4);
        if(plane) {
          assert.ok(read(app,seat.playerId).axes[1]>.3);
          await phone.slide('throttle',.82);await waitFor(()=>read(app,seat.playerId)?.axes[3]<-.75);
          await phone.release('throttle');app.advance(2);
          // The plane starts at cruise speed, so the lever adds less than it did from a crawl.
          assert.ok(p.roll>.3&&p.y>start.y&&p.speed>start.speed+8);
          assert.ok(p.yaw<start.yaw-.3,'right tilt turns toward screen right');
          await button(app,phone,'face.south',0);assert.equal(p.flareId,1);
          const level=await button(app,phone,'face.west',2,.7);assert.ok(Math.abs(level.roll)<.03,'STEADY levels wings despite tilted phone');
          await button(app,phone,'face.north',3);assert.ok(Math.abs(p.throttle-.82)<.01,'lever resumes after POWER release');
          const speed=p.speed;await phone.slide('trigger.left',1);await waitFor(()=>read(app,seat.playerId)?.buttons[6]>.5);app.advance(1);assert.ok(p.speed<speed,'the lever below zero brakes');await phone.release('trigger.left');await waitFor(()=>read(app,seat.playerId)?.buttons[6]===0);
          assert.deepEqual((await phone.controls()).map(c=>c.id).filter(id=>/^(face|dpad|shoulder)/.test(id)).sort(),['face.north','face.south','face.west'],'BOOST, FIRE and STEADY: no arrows, no second brake');
        } else {
          await phone.slide('trigger.right',.9);await waitFor(()=>read(app,seat.playerId)?.buttons[7]>.8);app.advance(3);
          assert.ok(p.speed>20&&p.yaw<start.yaw-.4);
          // The gas stays where the thumb leaves it: sliding it down slows the car.
          await phone.release('trigger.right');await new Promise(r=>setTimeout(r,150));assert.ok(read(app,seat.playerId).buttons[7]>.8,'the gas stays');
          await phone.slide('trigger.right',0);await phone.release('trigger.right');await waitFor(()=>read(app,seat.playerId)?.buttons[7]===0);
          await phone.slide('trigger.left',1);await waitFor(()=>read(app,seat.playerId)?.buttons[6]>.9);app.advance(1);assert.ok(p.speed<.2);
          await phone.release('trigger.left');await waitFor(()=>read(app,seat.playerId)?.buttons[6]===0);app.advance(.1);
          await button(app,phone,'shoulder.right',5);assert.equal(p.gear,3);
          await button(app,phone,'shoulder.left',4);assert.equal(p.gear,2);
          await button(app,phone,'face.north',3,.3);assert.equal(p.gear,3);assert.ok(p.speed<1);
          await button(app,phone,'face.east',1,1);assert.equal(p.speed,0);
          await button(app,phone,'face.south',0,1);assert.ok(p.speed>15);
          await phone.press('face.west');await waitFor(()=>read(app,seat.playerId)?.buttons[2]>.5);app.advance(.1);assert.equal(p.gear,2);await phone.release();
        }
        // Calibration uses the actual mode's key at the current (tilted) hold.
        await phone.tap('calibrate');await sensors(phone,25,plane?-80:-90);
        await waitFor(()=>Math.abs(read(app,seat.playerId)?.axes[0]||0)<.02);
        if(plane)assert.ok(Math.abs(read(app,seat.playerId).axes[1])<.02);
        await sensors(phone,5,plane?-70:-90);await waitFor(()=>read(app,seat.playerId)?.axes[0]<-.3);app.advance(.5);
        // CHANGE VIEW is in the menu that START opens.
        await button(app,phone,'menu.start',9);await waitFor(async()=>(await phone.controls()).some(c=>c.id==='dpad.down'));await button(app,phone,'dpad.down',13);
        await button(app,phone,'face.south',0);assert.equal(p.camera,1);await button(app,phone,'face.south',0);assert.equal(p.camera,0);await button(app,phone,'face.east',1);assert.equal(p.paused,false);
        await waitFor(async()=>!(await phone.controls()).some(c=>c.id==='dpad.down'));
        await button(app,phone,'menu.start',9);assert.equal(p.paused,true);const before=p.z;app.advance(1);assert.equal(p.z,before);await button(app,phone,'menu.start',9);assert.equal(p.paused,false);

        // Touch fallback and Gamepad mode remain usable with tilt off.
        await phone.setSetting('tilt',false);await phone.tap(plane?'stick.left':'wheel');
        await waitFor(()=>p.motion.tilt==='off');
        await phone.setSetting('tilt',true);await sensors(phone,0,plane?-60:-90);
        await waitFor(()=>p.motion.tilt==='on'&&p.motion.receiving);
        await phone.setSetting('tilt',false);await phone.stick(.35,plane?.3:0,plane?'stick.left':'wheel');
        await waitFor(()=>read(app,seat.playerId)?.axes[0]>.25);app.advance(.2);await phone.release();
        await phone.setSetting('mode','gamepad');await phone.stick(-.6,.3);await waitFor(()=>read(app,seat.playerId)?.axes[0]<-.4);app.advance(.2);await phone.release();
        await phone.setSetting('mode',plane?'flight':'wheel');
        await phone.setSetting('tilt',true);await sensors(phone,0,plane?-60:-90);await phone.tap('calibrate');await sensors(phone,0,plane?-60:-90);
        if(!plane) {
          // Drive into sand using real sensor steering and the real pedal; no position injection.
          await phone.slide('trigger.right',1);await waitFor(()=>read(app,seat.playerId)?.buttons[7]>.9);
          await sensors(phone,28,-90);app.advance(2);await sensors(phone,0,plane?-60:-90);app.advance(10);
          await waitFor(async()=>(await phone.feedback()).some(f=>f.frame.mode==='rumble'));
          assert.ok(app.rumble.some(r=>r.durationMs===70),'dunes generate rumble');
        } else {await phone.slide('throttle',.8);await phone.release('throttle');}
        await sensors(phone,plane?13:0,plane?-69:-90);app.advance(1);
        await settle(page);const stats=await page.evaluate('demo.stats()');
        assert.equal(stats.chunks,49);assert.ok(stats.triangles>30000);assert.ok(stats.drawCalls<130);
        if(plane)assert.notEqual(stats.controlSurfaces.left,0);else assert.ok(stats.frontWheels.every(Number.isFinite));
        await capture(page,`${gameId}-tv-1280`);
        await page.send('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
        await delay(100);await page.evaluate('demo.frame()');await capture(page,`${gameId}-tv-1920`);
        await page.send('Emulation.setDeviceMetricsOverride',{width:1280,height:720,deviceScaleFactor:1,mobile:false});await delay(100);
        await page.evaluate('demo.frame({gameplayOnly:true})');
        await page.screenshot(fileURLToPath(new URL(`../tmp/plane/${gameId}-card.png`,import.meta.url)));
        for(const orientation of ['portrait','landscape']) {
          await phone.rotate(orientation);await sensors(phone,0,plane?-60:-90);app.advance(.2);
          await waitFor(async()=>(await phone.snapshot()).view.instruments.lcd[0].includes('KM/H'));
          if(artifacts)await phone.screenshot(path.join(artifacts,`${gameId}-phone-${orientation}.png`));
          const bounds=await phone.evaluate('({width:innerWidth,height:innerHeight,scrollWidth:document.documentElement.scrollWidth,scrollHeight:document.documentElement.scrollHeight})');
          assert.ok(bounds.scrollWidth<=bounds.width&&bounds.scrollHeight<=bounds.height,'phone does not scroll');
        }
        const expectedInstrument=plane?Math.round(p.roll*180/Math.PI*10)/10:Math.round(p.rpm*1000)/1000;
        // Instrument updates are coalesced and delivered asynchronously after advance().
        await waitFor(async()=>{
          const view=(await phone.snapshot()).view;
          return (view.instruments.attitude?.roll??view.instruments.rpm)===expectedInstrument;
        },{message:'The phone receives the latest attitude or RPM readout'});
        const current=await phone.snapshot();
        assert.equal(current.view.instruments.attitude?.roll??current.view.instruments.rpm,expectedInstrument);
        await phone.disconnect();await waitFor(()=>!p.connected);const position=[p.x,p.y,p.z];app.advance(1);assert.deepEqual([p.x,p.y,p.z],position);
        const restored=await phone.reconnect();assert.equal(restored.playerId,seat.playerId);await waitFor(()=>p.connected);app.advance(.1);
        // Traverse many chunks with the existing live input. The cache must not grow.
        const chunkBefore=await page.evaluate('demo.stats().chunk');
        if(plane){await phone.slide('throttle',.8);await phone.release('throttle');}
        else {await phone.slide('trigger.right',1);await waitFor(()=>read(app,seat.playerId)?.buttons[7]>.9);}
        await phone.tap('calibrate');await sensors(phone,0,plane?-60:-90);
        app.advance(plane?80:100);await settle(page);
        // River strips come and go with the land, so the plane's geometry count varies a little.
        const after=await page.evaluate('demo.stats()');assert.equal(after.chunks,49);assert.ok(after.geometries<=stats.geometries+(plane?24:4));assert.notEqual(after.chunk,chunkBefore);
        const performance=await page.evaluate(`(async()=>{
          const module=await import('/sdk/examples/games/${gameId}.mjs'),ctx=document.querySelector('#game').getContext('2d');
          let renderMs=0;const start=performance.now(),frames=30;
          for(let i=0;i<frames;i++){await new Promise(requestAnimationFrame);const before=performance.now();module.render(ctx,demo.state,{time:before/1000});renderMs+=performance.now()-before;}
          return {frames,elapsedMs:performance.now()-start,averageRenderMs:renderMs/frames};
        })()`);
        assert.deepEqual(phone.errors(),[]);assert.deepEqual(page.errors(),[]);assert.deepEqual(app.errors,[]);
        results.push({gameId,state:app.game.public,stats,after,performance,keyboard:{start:keyboardStart,moved:keyboardMove},phoneView:current.view,rumble:app.rumble,phoneErrors:phone.errors(),pageErrors:page.errors()});
      }finally{await phone?.close();await page?.close();await app.close();}
    }
  });
  if(artifacts)await writeFile(path.join(artifacts,'browser-proof.json'),JSON.stringify(results,null,2));
});
