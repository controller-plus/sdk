import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {setTimeout as delay} from 'node:timers/promises';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {startRacketHost} from '../examples/games/racket-host.mjs';
import {feedPose} from '../examples/games/racket-pose.mjs';
import {multiplyQuaternion} from '../src/remote.mjs';
import {rx,browserAngles} from './racket-hand-fixture.mjs';

const captures = process.env.RACKET_CAPTURE_DIR;
const chrome = await findChrome();
const motion = (phone, gyro = [0,0,0]) => phone.deviceMotion({rotationRate:{beta:gyro[0]*180/Math.PI,gamma:gyro[1]*180/Math.PI,alpha:gyro[2]*180/Math.PI},acceleration:{x:0,y:0,z:0}});
const settle = phone => phone.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
async function save(phone, name) {if(captures){await mkdir(captures,{recursive:true});await phone.screenshot(path.join(captures,name+'.png'));}}
async function press(app, phone, id, index) {
  await phone.press(id);await waitFor(()=>app.inputs.get(app.game.public.players[0].id)?.buttons[index]>.5);app.advance(.02);
  await phone.release();await waitFor(()=>app.inputs.get(app.game.public.players[0].id)?.buttons[index]<.5);app.advance(.02);
}

test('Racket: real browser phone, sensor path, every Remote key, fallback, contact, LCD and TV', {skip:!chrome&&'Chrome is not installed',timeout:90000}, async () => {
  const app=await startRacketHost({manual:true,port:Number(process.env.RACKET_TEST_PORT||49221)});
  try {await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
    const phone=await driver.openPhone(app.host.credentials().joinURL,{name:'Player',width:390,height:844,orientation:'portrait'});
    const seat=await phone.ready();
    await phone.evaluate("document.documentElement.classList.remove('welcoming')");
    assert.equal((await phone.snapshot()).mode,'remote');
    app.advance(.04);app.binding.sync(true);
    await waitFor(async()=>/STEP 1 OF 2.*TAP MOTION/.test(await phone.evaluate("document.querySelector('.remote-readout').textContent")));
    await settle(phone);
    assert.deepEqual(await phone.evaluate("[...document.querySelector('.remote-motion-off').children].filter(e=>!e.hidden).map(e=>e.textContent)"),
      ['MOTION OFF','Tap MOTION to turn on.','Drag here to aim.'],'fresh Racket joins show the actual motion state');
    // Cold canvas/font work can delay the first ping and briefly put its network
    // warning above motion help. Check the motion instruction after it settles.
    await waitFor(()=>phone.evaluate("/Tap MOTION/.test(document.getElementById('status-action').textContent)"),
      {timeoutMs:20000,message:'Motion help returns after the initial network check'});
    await save(phone,'phone-390x844-motion-off');
    const page=await driver.openPage(app.origin+'/sdk/examples/games/racket.html');
    await page.waitFor("window.racketFrame?.id==='racket-demo'");
    await save(page,'tv-1280x720-motion-off');
    // Drag the actual aim glass before permission; it must reach the game without sensors.
    const aim = await phone.control('remote.aim');
    await phone.press('remote.aim');phone.touches.get('remote.aim').point[0]+=aim.rect[2]*.3;await phone.touch('touchMove');await phone.release();
    await waitFor(()=>app.inputs.get(seat.playerId)?.axes[2]>.3);app.advance(.02);
    assert.ok(app.game.public.aim[0]>.3);assert.equal(app.game.public.motion.receiving,false);
    await press(app,phone,'face.south',0);assert.equal(app.game.public.lastSwing.source,'button');
    await press(app,phone,'face.east',1);assert.equal(app.game.public.feedId,1);
    await phone.tap('calibrate');await waitFor(()=>app.events.some(e=>e.event==='remote-center'));
    assert.deepEqual(app.game.public.aim,[0,0]);
    // MENU opens real local settings. The physical MOTION key goes through the same tap handler.
    await phone.tap('options');assert.equal(await phone.evaluate("document.getElementById('options').open"),true);
    await phone.evaluate("document.getElementById('close-options').click()");
    await settle(phone);
    await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=>'granted';DeviceMotionEvent.requestPermission=async()=>'granted';})()");
    await waitFor(()=>phone.evaluate("!document.getElementById('status-motion').hidden"));
    const motionKey=await phone.evaluate("(()=>{const r=document.getElementById('status-motion').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
    await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:711,x:motionKey[0],y:motionKey[1]}]});
    await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await waitFor(async()=>(await phone.motion())?.tilt==='on',{message:'The phone MOTION key did not enable sensors'});
    await phone.orientation({alpha:0,beta:90,gamma:0});await motion(phone);
    await phone.evaluate("window.racketSensorLoop=setInterval(()=>controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}}),30)");
    await waitFor(()=>app.inputs.get(seat.playerId)?.motion?.orientation);app.advance(.02);
    await phone.orientation({alpha:325,beta:72,gamma:17});await delay(35);await motion(phone);
    await waitFor(()=>Math.abs(app.inputs.get(seat.playerId)?.motion?.orientation?.[0]-.7071)>.03);app.advance(.04);
    assert.equal(app.game.public.motion.receiving,true);assert.ok(app.game.public.angles.every(a=>Math.abs(a)>5));
    const tilted=[...app.game.public.orientation];
    app.binding.sync(true);await waitFor(async()=>/MOTION ON|BALL COMING/.test(await phone.evaluate("document.querySelector('.remote-readout').textContent")));
    await page.waitFor('window.racketFrame?.motion.receiving');await save(page,'tv-1280x720-tilt');
    await motion(phone);await save(phone,'phone-390x844-motion-on');
    await phone.rotate('landscape');await motion(phone);await settle(phone);
    assert.match(await phone.evaluate("document.querySelector('.remote-readout').textContent"),/MOTION ON|BALL COMING/);
    if(captures)await writeFile(path.join(captures,'landscape-lcd.json'),JSON.stringify(await phone.evaluate("(()=>{const e=document.querySelector('.remote-readout');return {text:e.textContent,hidden:e.hidden,rect:e.getBoundingClientRect().toJSON(),font:getComputedStyle(e).font,display:getComputedStyle(e).display}})()"),null,2));
    await save(phone,'phone-844x390-motion-on');
    for(const c of await phone.controls()) assert.ok(c.center[0]>=0&&c.center[0]<=844&&c.center[1]>=0&&c.center[1]<=390,c.id+' fits landscape');
    // Re-centre while tilted, without changing the phone orientation first.
    const centres=app.events.filter(e=>e.event==='remote-center').length,oldInput=app.inputs.get(seat.playerId);
    await phone.tap('calibrate');await waitFor(()=>app.events.filter(e=>e.event==='remote-center').length>centres);
    // The phone streams motion every 30 ms, so a frame sent just before CENTER can arrive after the tap:
    // wait for the re-centred orientation itself, not just any newer input.
    await waitFor(()=>JSON.stringify(app.inputs.get(seat.playerId)?.motion?.orientation)!==JSON.stringify(oldInput?.motion?.orientation),{message:'CENTER input reaches the host'});app.advance(.02);
    assert.ok(Math.abs(app.game.public.orientation[0])>.05,'CENTER keeps the grip tilt');
    assert.notDeepEqual(tilted,app.game.public.orientation,'the phone recentres heading');
    // Turn the actual handle through the ball. No Swing touch or completed gesture
    // is needed; input timestamps and the orientation sweep decide contact.
    await phone.orientation({alpha:0,beta:90,gamma:0});await motion(phone);await phone.tap('calibrate');await delay(40);app.advance(.04);
    const ready=feedPose('forehand').q;
    await phone.orientation(browserAngles(multiplyQuaternion(rx(Math.PI/2),ready)));await motion(phone);
    // The first ball after CENTER is the slow one; meet it .19 s before it reaches the strings.
    await press(app,phone,'face.east',1);app.advance((3.41+11.5)/app.game.public.ball.vz-.19);
    const before=app.game.public.hitId;
    await phone.evaluate('clearInterval(window.racketSensorLoop)');
    for(let i=0;i<32;i++) {
      const angle=Math.max(-1.2,Math.min(1.2,(.17-i*.01)*12));
      const previous=app.inputs.get(seat.playerId);
      const q=multiplyQuaternion(rx(Math.PI/2),multiplyQuaternion(rx(angle),ready));
      await phone.orientation(browserAngles(q));await motion(phone,[-12,0,0]);
      await waitFor(()=>app.inputs.get(seat.playerId)!==previous,{message:'orientation sample reaches the host'});
      app.advance(.01);await delay(10);
    }
    assert.equal(app.game.public.hitId,before+1);assert.equal(app.game.public.lastHit.source,'motion');
    assert.ok(Math.hypot(...app.game.public.lastHit.headVelocity)>.5,'measured real-scale head movement: '+JSON.stringify(app.game.public.lastHit));
    const motionShot=structuredClone(app.game.public.lastHit);
    await phone.evaluate("window.racketSensorLoop=setInterval(()=>controllerPlusTest.motion({rotationRate:{alpha:0,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}}),30)");
    app.binding.sync(true);
    await waitFor(async()=>(await phone.feedback()).some(e=>e.frame.cue==='game.hit'));
    const feedback=await phone.feedback();assert.ok(feedback.some(e=>e.frame.mode==='rumble'));assert.ok(feedback.every(e=>e.output.physicalVibration===false));
    await waitFor(async()=>{
      const text=await phone.evaluate("document.querySelector('.remote-readout').textContent");
      return text.includes(motionShot.shot.toUpperCase()) && text.includes(`POWER ${Math.round(motionShot.power*100)}`) && text.includes('RALLY');
    },{message:'the current shot, power and tally reach the LCD'});
    await page.waitFor(`window.racketFrame?.hitId===${app.game.public.hitId}`);await settle(page);await save(page,'tv-1280x720-contact');
    await save(phone,'phone-844x390-contact');
    await phone.rotate('portrait');await settle(phone);await save(phone,'phone-390x844-contact');
    await phone.rotate('landscape');
    if(captures){
      const data=await page.evaluate("(async()=>{const {render}=await import('/sdk/examples/games/racket.mjs');const c=document.createElement('canvas');c.width=1280;c.height=720;render(c.getContext('2d'),window.racketFrame,{gameplayOnly:true});return c.toDataURL('image/png').split(',')[1];})()");
      await writeFile(path.join(captures,'racket-demo-card.png'),Buffer.from(data,'base64'));
      await page.send('Emulation.setDeviceMetricsOverride',{width:1920,height:1080,deviceScaleFactor:1,mobile:false});await settle(page);await save(page,'tv-1920x1080-contact');
    }
    // Loss of samples removes motion at the browser, host and game; drag + Swing remain usable.
    await phone.evaluate('clearInterval(window.racketSensorLoop)');
    await waitFor(()=>!app.host.players.get(seat.playerId).input.motion,{timeoutMs:3000});app.advance(.02);
    assert.equal(app.game.public.motion.receiving,false);
    await phone.setSetting('tilt',false);app.advance(.02);app.binding.sync(true);
    await save(phone,'phone-844x390-motion-off');
    await phone.evaluate("(()=>{DeviceMotionEvent.requestPermission=async()=>'denied';document.getElementById('motion-button').click();})()");
    await waitFor(()=>app.host.players.get(seat.playerId).motion.tilt==='denied');app.advance(.02);app.binding.sync(true);
    await waitFor(async()=>/ALLOW IN BROWSER/.test(await phone.evaluate("document.querySelector('.remote-readout').textContent")));
    await phone.evaluate("(()=>{window.savedMotionAPI=DeviceMotionEvent;window.DeviceMotionEvent=undefined;document.getElementById('motion-button').click();})()");
    await waitFor(()=>app.host.players.get(seat.playerId).motion.tilt==='unavailable');app.advance(.02);app.binding.sync(true);
    await waitFor(async()=>/DRAG GLASS OR STICK/.test(await phone.evaluate("document.querySelector('.remote-readout').textContent")));
    await save(phone,'phone-844x390-no-sensors');
    await page.waitFor("window.racketFrame?.motion.tilt==='unavailable'");await save(page,'tv-1920x1080-no-sensors');
    await phone.evaluate('window.DeviceMotionEvent=window.savedMotionAPI');
    await phone.setSetting('mode','gamepad');app.binding.setMode(seat.playerId,'gamepad');
    await waitFor(async()=>(await phone.controls()).some(c=>c.id==='stick.left'));
    await phone.stick(.65,-.35,'stick.left');await waitFor(()=>app.inputs.get(seat.playerId).axes[0]>.5);app.advance(.04);
    assert.ok(app.game.public.aim[0]>.5);await phone.release();await press(app,phone,'face.south',0);
    assert.equal(app.game.public.lastSwing.source,'button');
    // A browser reload gets a fresh gesture clock and keeps its reserved seat.
    await phone.reload();app.advance(.02);assert.equal((await phone.snapshot()).playerId,seat.playerId);
    assert.deepEqual(phone.errors(),[]);assert.deepEqual(page.errors(),[]);assert.deepEqual(app.errors,[]);
    if(captures)await writeFile(path.join(captures,'evidence.json'),JSON.stringify({motion:app.game.public.motion,motionShot,lastSwing:app.game.public.lastSwing,lastHit:app.game.public.lastHit,sensorEvents:app.events.filter(e=>['swing','remote-center'].includes(e.event)).map(({event,payload})=>({event,payload})),feedback:feedback.map(e=>({cue:e.frame.cue,mode:e.frame.mode,physicalVibration:e.output.physicalVibration})),errors:[...phone.errors(),...page.errors(),...app.errors]},null,2));
  });}finally{await app.close();}
});
