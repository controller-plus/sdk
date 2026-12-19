import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';
import {startDemoHost} from '../examples/games/demo-host.mjs';
import {attitudeAngles,rotate} from '../examples/games/demo-flight.mjs';
import {terrainHeight,chunkObjects,rockShape} from '../examples/games/demo-world.mjs';
import {Session} from '../src/client.mjs';
import {validateFeedback} from '../src/feedback.mjs';
import WebSocket from 'ws';

const directory=process.env.DEMO_PLANE_CAR_ARTIFACTS||fileURLToPath(new URL('../tmp/plane/',import.meta.url));
const chrome=await findChrome(),options={skip:!chrome&&'Chrome is required',timeout:180000};
async function driverOptions() {
  await mkdir(directory,{recursive:true});
  const wrapper=fileURLToPath(new URL('../tmp/plane/headless-vehicle-chrome',import.meta.url));
  await mkdir(path.dirname(wrapper),{recursive:true});
  await writeFile(wrapper,`#!/bin/sh\nexec '${chrome.replaceAll("'","'\\''")}' --use-angle=swiftshader --enable-unsafe-swiftshader "$@"\n`,{mode:0o700});
  return {chromePath:wrapper,tmpRoot:path.join(directory,'chrome'),timeoutMs:30000};
}
const frame=async(page,name)=>{await page.evaluate('demo.frame()');await page.screenshot(path.join(directory,name+'.png'));return page.evaluate('demo.stats()');};

test('Plane/Car: drawn attitude, solid impacts, real phone feedback and manual gear LCD',options,async()=>{
  const proof=[];
  await withControllerTest(await driverOptions(),async driver=>{
    // Car Demo has its own drive, keys and gearbox since its redo: car-demo-browser.test.mjs.
    for(const gameId of ['plane-demo']) {
      const app=await startDemoHost({gameId,manual:true}),plane=gameId==='plane-demo';
      let page,phone;
      try {
        page=await driver.openPage(app.origin,{width:1280,height:720});await page.waitFor('demo.stats()?.triangles>0');
        phone=await driver.openPhone(app.joinURL,{name:'Player',width:390,height:844,orientation:'landscape'});
        const seat=await phone.ready(),id=seat.playerId,p=app.game.public.vehicle;
        await page.evaluate(`(()=>{const c=document.querySelector('#game').getContext('2d'),fill=c.fillText.bind(c);window.vehicleText=[];c.fillText=(value,...args)=>{vehicleText.push({text:String(value),font:c.font});if(vehicleText.length>100)vehicleText.shift();return fill(value,...args);};return true;})()`);
        await phone.setSetting('game-rumble',true);await phone.setSetting('game-sounds',true);await phone.setSetting('tilt',false);
        await waitFor(async()=>(await phone.snapshot()).mode===(plane?'flight':'wheel'));
        if(plane) {
          // Full tilt held rolls the plane; catch it upside down while the stick is still held.
          await phone.stick(.99,0);await waitFor(()=>app.binding.inputs[id]?.axes[0]>.95);
          for(let i=0;i<200&&rotate(p.attitude,[0,1,0])[1]>-.97;i++)app.advance(1/60);
          assert.ok(rotate(p.attitude,[0,1,0])[1]<-.9,'phone input rolls the actual plane upside down');
          app.binding.sync();
          await waitFor(async()=>Math.abs((await phone.snapshot()).view.instruments.attitude.roll)>160);
          const stats=await frame(page,'plane-inverted-tv-1280x720');assert.ok(stats.cameraUp[1]<-.9);await phone.release();
          const dot=stats.attitude.reduce((sum,v,i)=>sum+v*p.attitude[i],0);assert.ok(Math.abs(dot)>.999);
          await phone.rotate('portrait');await phone.screenshot(path.join(directory,'plane-inverted-phone-390x844.png'));await phone.rotate('landscape');
          await phone.press('face.south');await waitFor(()=>app.binding.inputs[id]?.buttons[0]>.5);app.advance(.2);await phone.release();app.advance(.2);
          await waitFor(async()=>(await phone.feedback()).some(f=>f.frame.mode==='rumble'&&f.frame.low>=.7&&f.frame.durationMs>=150));
          const flare=await frame(page,'plane-flare-tv-1280x720');assert.equal(flare.flares,1);assert.ok(flare.smoke>2);
          // A hard ground strike exercises the same host delivery path as a real landing.
          p.x=100;p.z=0;p.y=terrainHeight(p.x,p.z,app.game.public.seed,'plane')+1.1;p.speed=60;
          p.attitude=[Math.sin(.55),0,0,Math.cos(.55)];Object.assign(p,attitudeAngles(p.attitude));p.angularVelocity=[0,0,0];
          app.advance(.05);assert.ok(p.impact.id>0&&p.recovery>0);app.binding.sync();
          await waitFor(async()=>(await phone.feedback()).some(f=>f.frame.mode==='rumble'&&f.frame.durationMs>160&&f.frame.low>.5));
          const landed=await frame(page,'plane-hard-landing-tv-1280x720');
          assert.ok(Math.hypot(...landed.camera.map((v,i)=>v-landed.vehicle[i]))<45,'camera reacquires the plane after a position reset');
        } else {
          for(const [control,index,gear] of [['face.north',3,3],['face.west',2,2],['shoulder.right',5,3],['shoulder.left',4,2]]) {
            await phone.press(control);await waitFor(()=>app.binding.inputs[id]?.buttons[index]>.5);app.advance(.15);
            assert.equal(p.gear,gear);await phone.release();await waitFor(()=>app.binding.inputs[id]?.buttons[index]===0);app.advance(.02);
          }
          p.speed=29;p.rpm=.97;
          await phone.press('face.north');await waitFor(()=>app.binding.inputs[id]?.buttons[3]>.5);app.advance(.02);await phone.release();app.advance(.02);
          app.binding.sync();await waitFor(async()=>(await phone.snapshot()).view.instruments.lcd[0].includes('G3'));
          await waitFor(async()=>(await phone.feedback()).some(f=>f.frame.mode==='rumble'&&f.frame.high>=.4));
          await page.evaluate('(vehicleText=[],true)');await frame(page,'car-gears-tv-1280x720');
          const text=await page.evaluate('vehicleText');
          assert.ok(text.some(t=>t.text==='GEAR')&&text.some(t=>t.text==='RPM'));
          assert.ok(text.some(t=>t.text==='3'&&/58px/.test(t.font)),'TV shows a large gear number');
          for(const orientation of ['portrait','landscape']){await phone.rotate(orientation);await phone.screenshot(path.join(directory,`car-gears-phone-${orientation==='portrait'?'390x844':'844x390'}.png`));}
          const o=chunkObjects(-1,-1,app.game.public.seed,'car').find(o=>o.type==='plant');
          Object.assign(p,{x:o.x,z:o.z-3,y:o.y,yaw:0,speed:55});
          app.advance(.05);assert.equal(p.impact.kind,'cactus');
          await waitFor(async()=>(await phone.feedback()).some(f=>f.frame.mode==='rumble'&&f.frame.low>.6&&f.frame.durationMs>180));
          const hit=await frame(page,'car-cactus-impact-tv-1280x720');
          assert.ok(Math.hypot(...hit.camera.map((v,i)=>v-hit.vehicle[i]))<25,'camera reacquires the car after a position reset');
        }
        await page.send('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});
        await frame(page,`${gameId}-impact-tv-1920x1080`);
        proof.push({gameId,impact:p.impact,stats:await page.evaluate('demo.stats()'),feedback:await phone.feedback()});
        assert.deepEqual(page.errors(),[]);assert.deepEqual(phone.errors(),[]);assert.deepEqual(app.errors,[]);
      }finally{await phone?.close();await page?.close();await app.close();}
    }
  });
  await writeFile(path.join(directory,'flight-gear-feedback-proof.json'),JSON.stringify(proof,null,2));
});

test('Vehicle TV sound: real Web Audio samples, engine response, effects and host mute',options,async()=>{
  const app=await startDemoHost({manual:true});
  try {
    await withControllerTest(await driverOptions(),async driver=>{
      const page=await driver.openPage(app.origin,{width:1280,height:720});
      try {
        await page.waitFor('!!window.demo');
        const proof=await page.evaluate(`(async()=>{
          const {createVehicleSound}=await import('/sdk/examples/games/demo-sound.mjs');
          async function sample(kind,muted,power,fx=false){
            const ac=new OfflineAudioContext(1,22050,22050),host={enabled:true,muted};
            const sound=createVehicleSound({sound:host,contextFactory:()=>ac});
            const p={connected:true,throttle:power,gas:power,rpm:power,steer:1,speed:35,slip:.8,offroad:fx,boost:false,shiftCut:0,shiftId:0,flareId:0,impact:{id:0}};
            const s={id:kind+'-demo',vehicle:p};sound.update(s);
            if(fx){p.flareId=1;p.shiftId=1;p.impact={id:1,strength:1};p.boost=true;sound.update(s);}
            const stats=sound.stats(),buffer=await ac.startRendering(),samples=buffer.getChannelData(0);
            const rms=Math.sqrt(samples.reduce((sum,v)=>sum+v*v,0)/samples.length);sound.dispose();return {kind,muted,power,fx,rms,stats};
          }
          const samples=[];for(const kind of ['plane','car'])for(const power of [.1,.95])samples.push(await sample(kind,false,power));
          for(const kind of ['plane','car']){samples.push(await sample(kind,false,.9,true));samples.push(await sample(kind,true,.9,true));}
          return samples;
        })()`);
        for(const row of proof)assert.ok(row.muted?row.rms<1e-8:row.rms>.001,JSON.stringify(row));
        for(const kind of ['plane','car']) {
          const rows=proof.filter(r=>r.kind===kind);assert.ok(rows[1].stats.engineHz>rows[0].stats.engineHz*1.8);
          assert.ok(rows[2].stats.events.flare&&rows[2].stats.events.impact&&rows[2].stats.events.gear&&rows[2].stats.events.boost);
          if(kind==='car')assert.ok(rows[2].stats.gravel>.1&&rows[2].stats.tyres>0);
        }
        // The normal scene, used by hosts, passes its enable/mute state into this renderer.
        await page.evaluate(`(()=>{window.vehicleAudioContexts=[];const AC=window.AudioContext;window.AudioContext=class extends AC{constructor(...args){super(...args);vehicleAudioContexts.push(this);}};return true;})()`);
        await page.send('Input.dispatchKeyEvent',{type:'keyDown',code:'KeyE',key:'e'});
        await page.send('Input.dispatchKeyEvent',{type:'keyUp',code:'KeyE',key:'e'});
        await page.evaluate('(demo.play(),true)');await page.waitFor('demo.stats()?.sound.enabled');
        await page.waitFor('vehicleAudioContexts.length>=2&&vehicleAudioContexts.every(ac=>ac.state==="running")');
        await page.evaluate('demo.setMuted(true)');await page.waitFor('demo.stats()?.sound.muted');
        await page.evaluate('demo.setMuted(false)');await page.waitFor('demo.stats()?.sound.enabled&&!demo.stats()?.sound.muted');
        await writeFile(path.join(directory,'tv-audio-host-proof.json'),JSON.stringify(await page.evaluate('({contexts:vehicleAudioContexts.map(ac=>ac.state),stats:demo.stats().sound})'),null,2));
        assert.deepEqual(page.errors(),[]);await writeFile(path.join(directory,'tv-audio-proof.json'),JSON.stringify(proof,null,2));
      }finally{await page.close();}
    });
  }finally{await app.close();}
});

for(const platform of ['ios','android'])test(`Vehicle feedback uses the native ${platform} negotiated output path`,{timeout:10000},async()=>{
  const app=await startDemoHost({manual:true});let phone;
  try {
    phone=Session.fromQR(app.joinURL,{WebSocketImpl:WebSocket,reconnect:false,app:{platform,version:'1.0.0'},capabilities:['output.feedback.v1','output.haptics','output.audio']});
    const frames=[];phone.on('feedback',frame=>frames.push(validateFeedback(frame)));await phone.connect();
    await waitFor(()=>app.binding.inputs[phone.playerId]);
    const p=app.game.public.vehicle,i={axes:[0,0,0,0],buttons:Array(16).fill(0)};i.buttons[0]=1;
    phone.input(i,true);await waitFor(()=>app.binding.inputs[phone.playerId]?.buttons[0]>.5);app.advance(.02);
    await waitFor(()=>frames.some(f=>f.mode==='rumble'&&f.low>.7&&f.durationMs>=150));
    p.x=100;p.z=0;p.y=terrainHeight(p.x,p.z,app.game.public.seed,'plane')+1.1;p.speed=60;p.attitude=[Math.sin(.55),0,0,Math.cos(.55)];
    app.advance(.05);await waitFor(()=>frames.some(f=>f.mode==='rumble'&&f.durationMs>160&&f.low>.5));
    assert.ok(frames.some(f=>f.mode==='cue'&&f.cue==='game.hit'));assert.deepEqual(app.errors,[]);
  }finally{phone?.close();await app.close();}
});

test('Plane and Car renderers keep the host lobby before a player joins',options,async()=>{
  const app=await startDemoHost({manual:true});
  try {
    await withControllerTest(await driverOptions(),async driver=>{
      const page=await driver.openPage(app.origin,{width:1280,height:720});
      try {
        await page.waitFor('!!window.demo');
        const words=await page.evaluate(`(async()=>{
          const c=document.createElement('canvas');c.width=1280;c.height=720;
          const ctx=c.getContext('2d'),words=[],fill=ctx.fillText.bind(ctx);
          ctx.fillText=(value,...args)=>{words.push(String(value));return fill(value,...args);};
          for(const [file,title] of [['plane-scene','Plane Demo'],['car-scene','Car Demo']]){
            const {createRenderer}=await import('/sdk/examples/games/'+file+'.mjs'),renderer=createRenderer();
            try{renderer.draw(ctx,null,{lobby:{title,players:[],minPlayers:1}});}finally{renderer.dispose();}
          }
          return words;
        })()`);
        assert.ok(words.includes('Plane Demo')&&words.includes('Car Demo'),'registering the 3D renderers must keep the waiting room visible');
      }finally{await page.close();}
    });
  }finally{await app.close();}
});
