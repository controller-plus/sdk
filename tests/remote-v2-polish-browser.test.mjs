import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir, writeFile, readFile} from 'node:fs/promises';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {browserOrientation} from '../src/remote.mjs';

const chrome = await findChrome(), captures = process.env.REMOTE_V2_CAPTURE_DIR;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const settle = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const view = {kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}],instruments:{lcd:['RACKET DEMO','SCORE 15-30']}};
const near = (actual, expected, tolerance=1e-5) => {
  const sign=actual.length===4&&actual.reduce((n,v,i)=>n+v*expected[i],0)<0?-1:1;
  actual.forEach((n,i)=>assert.ok(Math.abs(n*sign-expected[i])<=tolerance,`${actual} != ${expected}`));
};
const drawing = p => p.evaluate("JSON.parse(document.querySelector('.remote-pose').dataset.orientation)");
async function fixture(t, run) {
  const server = http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(!await serveControllerAssets(req,res))res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(49414,'127.0.0.1',resolve));
  const host = new ControllerHost({server,origin:'http://127.0.0.1:49414'}), events=[];
  // CENTER counts must not include mode reports sent on join or Hand changes.
  host.setDefaultView(view);host.on('event',frame=>{if(frame.event==='remote-center')events.push(frame);});
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  if(captures)await mkdir(captures,{recursive:true});
  await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},driver=>run({driver,host,events}));
}
async function sample(phone, angles={alpha:0,beta:0,gamma:0}, gyro=[0,0,0], accel=[0,0,0]) {
  await phone.orientation(angles);
  await phone.deviceMotion({rotationRate:{beta:gyro[0]*180/Math.PI,gamma:gyro[1]*180/Math.PI,alpha:gyro[2]*180/Math.PI},acceleration:{x:accel[0]*9.80665,y:accel[1]*9.80665,z:accel[2]*9.80665}});
  await settle(phone);
}
async function enable(phone) {
  await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=()=>Promise.resolve('granted');DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');return true;})()");
  await phone.tap('remote.motion');
  await waitFor(async()=>(await phone.motion())?.tilt==='on');
}
async function shot(phone, name) {if(captures)await phone.screenshot(path.join(captures,name+'.png'));}

test('shared CENTER poses, 500ms hold, raw history, motion retry and permission help work through the browser', {skip:!chrome&&'Chrome unavailable',timeout:45000}, async t=>{
  await fixture(t,async({driver,host,events})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,name:'Ada'}),seat=await phone.ready();
    await enable(phone);await sample(phone);
    // A permission grant while MENU is open must leave only the resumed
    // watchdog. Its old deadline cannot clear a newer, still-fresh sample.
    await phone.setSetting('tilt',false);await phone.setSetting('tilt',true);await sample(phone);
    await pause(900);await sample(phone);await pause(400);await settle(phone);
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.live"),'true','MENU enable has one freshness timer');
    assert.ok(host.players.get(seat.playerId).input.motion,'fresh samples survive the original start deadline');
    const fixtures=JSON.parse(await readFile(new URL('../testing/motion-vectors/vectors.json',import.meta.url),'utf8')).cases.slice(-6);
    const angles=[{alpha:0,beta:90,gamma:0},{alpha:90,beta:90,gamma:0},{alpha:90,beta:0,gamma:0},{alpha:0,beta:100,gamma:0},{alpha:90,beta:100,gamma:0},{alpha:320,beta:30,gamma:0}];
    const results=[];
    for(const hand of ['right','left']){
      await phone.setSetting('hand',hand);
      for(const [i,c] of fixtures.entries()){
        await sample(phone);await phone.tap('calibrate');
        await sample(phone,angles[i]);
        if(hand==='right'&&i===1)await shot(phone,'upright-before-center');
        const count=events.length;
        await phone.press('calibrate');assert.equal(events.length,count,'tap waits for release');await phone.release();
        await waitFor(()=>events.length===count+1);await settle(phone);
        near(await drawing(phone),c.orientationChecks[0].orientation);
        await waitFor(()=>host.players.get(seat.playerId).input.motion?.orientation);
        near(host.players.get(seat.playerId).input.motion.orientation,c.orientationChecks[0].orientation,1e-4);
        near(host.players.get(seat.playerId).input.axes.slice(2,4),[0,0]);
        results.push({id:c.id,hand,orientation:await drawing(phone),wire:host.players.get(seat.playerId).input.motion.orientation});
        if(hand==='right'&&i===1)await shot(phone,'upright-after-center');
      }
    }
    await sample(phone,angles[1],[Math.PI/2,-Math.PI/2,0],[.25,-.5,.1]);
    await phone.tap('remote.view');await settle(phone);
    assert.equal(await phone.evaluate("document.querySelector('.remote-motion-title').textContent"),'TURN SPEED °/s');
    assert.deepEqual(await phone.evaluate("[...document.querySelectorAll('.remote-motion-values span')].map(e=>e.textContent)"),['X +90.0','Y -90.0','Z +0.0']);
    near(host.players.get(seat.playerId).input.motion.gyro,[Math.PI/2,-Math.PI/2,0],.002);
    const traces=await phone.evaluate("[...document.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'))");
    await phone.tap('calibrate');await settle(phone);
    assert.deepEqual(await phone.evaluate("[...document.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'))"),traces);
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"),'gyro');
    const count=events.length;await phone.press('calibrate');await pause(400);assert.equal(events.length,count);
    await waitFor(()=>events.length===count+1,{timeoutMs:250});await pause(550);await phone.release();await pause(40);
    assert.equal(events.length,count+1,'500ms hold fires once, without repeating or release tap');
    await phone.evaluate("document.querySelector('[data-remote-control=calibrate]').focus()");
    const keyboardCount=events.length;
    await phone.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
    for(let i=0;i<3;i++)await phone.send('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13,autoRepeat:true});
    assert.equal(events.length,keyboardCount,'keyboard press also waits for release or hold');
    await waitFor(()=>events.length===keyboardCount+1,{timeoutMs:750});
    await phone.send('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});await pause(30);
    assert.equal(events.length,keyboardCount+1,'keyboard auto-repeat and release do not repeat CENTER');
    await waitFor(async()=>(await phone.diagnostics()).current?.code==='M4',{timeoutMs:1600});
    await phone.tap('remote.motion');await settle(phone);
    assert.match(await phone.evaluate("document.querySelector('.remote-motion-off').textContent"),/STARTING MOTION/);
    await sample(phone);assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.live"),'true');
    await phone.tap('remote.motion');await settle(phone);
    await phone.evaluate("DeviceMotionEvent.requestPermission=()=>Promise.resolve('denied')");await phone.tap('remote.motion');
    await waitFor(async()=>(await phone.diagnostics()).current?.code==='M2');await phone.tap('remote.motion');await settle(phone);
    assert.equal(await phone.evaluate("document.getElementById('connection-sheet').dataset.screen"),'motion');
    assert.match(await phone.evaluate("document.getElementById('help-screen').textContent"),/settings for this site/);
    assert.match(await phone.evaluate("document.getElementById('help-screen').textContent"),/Return to this controller, then press RETRY/);
    await shot(phone,'motion-permission-help');
    await phone.evaluate("(()=>{DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');document.getElementById('motion-retry').click();return true;})()");
    await waitFor(async()=>(await phone.motion())?.tilt==='on');await sample(phone);
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"),'gyro');
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.live"),'true');
    await phone.setSetting('mode','gamepad');
    assert.equal(await phone.evaluate("document.getElementById('status-motion').parentElement.id"),'status-card');
    await phone.evaluate("(()=>{window.unlockCalls=0;window.oldUnlock=screen.orientation.unlock;screen.orientation.unlock=()=>{unlockCalls++;};Object.defineProperty(document,'fullscreenElement',{configurable:true,value:document.documentElement});return true;})()");
    await phone.setSetting('mode','remote');await sample(phone);
    assert.ok(await phone.evaluate('unlockCalls>0'),'Remote releases an inherited fullscreen orientation lock');
    await phone.evaluate("(()=>{delete document.fullscreenElement;screen.orientation.unlock=oldUnlock;return true;})()");
    assert.equal(await phone.evaluate("document.getElementById('status-motion').parentElement.className"),'remote-keys');
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"),'gyro');
    assert.deepEqual(phone.errors(),[]);
    if(captures)await writeFile(path.join(captures,'center-poses.json'),JSON.stringify(results,null,2)+'\n');
    const localURL=new URL(host.credentials().joinURL);localURL.hash='';
    const local=await driver.openPhone(localURL.href,{width:320,height:568,name:'Ada'});
    await waitFor(()=>local.evaluate("typeof controllerPlusTest==='object'"));
    await local.evaluate("document.getElementById('entry-remote').click()");await settle(local);
    assert.equal((await local.snapshot()).connected,false);
    assert.equal(await local.evaluate("document.querySelector('.remote-route').textContent"),'NO GAME CONNECTED');
    assert.equal(await local.evaluate("document.querySelector('.remote-notice').textContent"),'MENU → SCAN QR');
    for(const title of ['PHONE 3D','TURN SPEED °/s','ACCELERATION g']){
      assert.equal(await local.evaluate("document.querySelector('.remote-motion-title').textContent"),title);
      await local.tap('remote.view');await settle(local);
    }
    await local.evaluate("(()=>{DeviceOrientationEvent.requestPermission=()=>Promise.resolve('granted');DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');return true;})()");
    assert.ok(await local.evaluate("controllerPlusTest.controls().some(c=>c.id==='practice')"));
    await local.setSetting('tilt',true);await settle(local);await sample(local);await sample(local,{alpha:90,beta:90,gamma:0});
    await local.tap('calibrate');await settle(local);near(await drawing(local),[Math.SQRT1_2,0,0,Math.SQRT1_2]);
    await shot(local,'unpaired-center');assert.deepEqual(local.errors(),[]);
  });
});

test('all range steps, display precision, missing-sample gaps and four-second expiry use real samples', {skip:!chrome&&'Chrome unavailable',timeout:15000}, async t=>{
  await fixture(t,async({driver,host})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:320,height:568,name:'Ada'});await phone.ready();
    const result=await phone.evaluate(`(async()=>{
      const {createMotionGlass}=await import('/sdk/web/remote-motion-glass.mjs');
      const root=document.createElement('div');root.className='remote-aim';document.body.append(root);
      const glass=createMotionGlass(root);glass.resize(228,144);glass.next();
      const frame=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      const samples=[],motion=(gyro,accel=[0,0,0])=>({orientation:[0,0,0,1],gyro,accel});
      for(const [key,steps] of [['gyro',[90,180,360,720,1440,2880,5760]],['accel',[.5,1,2,5,10,20,50,100]]]){
        if(key==='accel')glass.next();
        let previous=0;
        for(const limit of steps){
          const value=previous?previous+.01:0,vector=[value,-value,0].map(v=>key==='gyro'?v*Math.PI/180:v);
          glass.setState('off');glass.sample(100,motion(key==='gyro'?vector:[0,0,0],key==='accel'?vector:[0,0,0]));await frame();
          samples.push({key,limit,range:root.querySelector('.remote-motion-range').textContent});previous=limit;
        }
      }
      glass.next();glass.next();glass.setState('off');
      glass.sample(0,motion([1,-1,0]));glass.sample(100,motion([1,-1,0]));glass.sample(400,motion([1,-1,0]));await frame();
      const gaps=[...root.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'));
      glass.sample(4401,motion([0,0,0]));await frame();
      const expired=root.querySelector('.remote-motion-range').textContent;
      const paths=[...root.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'));
      const {browserOrientation}=await import('/sdk/src/remote.mjs');
      glass.next();glass.next();glass.resize(222,102);
      const bounds=[];let t=5000;
      for(const axis of ['alpha','beta','gamma'])for(let angle=0;angle<360;angle+=5){
        const angles={alpha:0,beta:0,gamma:0};angles[axis]=angle;
        glass.sample(t++,{...motion([0,0,0]),orientation:browserOrientation(angles)});await frame();
        bounds.push({axis,angle,parts:[...root.querySelectorAll('.remote-axes text,.remote-phone')].map(e=>{const b=e.getBBox();return {x:b.x,y:b.y,w:b.width,h:b.height};})});
      }
      glass.destroy();root.remove();return {samples,gaps,expired,paths,bounds};
    })()`);
    for(const c of result.samples)assert.equal(c.range,`±${c.limit} ${c.key==='gyro'?'°/s':'g'}`);
    for(const p of result.gaps){assert.equal((p.match(/M/g)||[]).length,2);assert.equal((p.match(/L/g)||[]).length,1);}
    assert.equal(result.expired,'±90 °/s');for(const p of result.paths)assert.equal((p.match(/[ML]/g)||[]).length,1);
    for(const pose of result.bounds)for(const b of pose.parts)assert.ok(b.x>=4&&b.x+b.w<=218&&b.y>=19&&b.y+b.h<=85,`${pose.axis} ${pose.angle}: phone and labels clear the smallest glass edges/header/footer: ${JSON.stringify(b)}`);
    assert.deepEqual(phone.errors(),[]);
  });
});

test('safe-area layouts keep full signed ranges readable, all controls usable and the 90-degree pose unchanged in both hands', {skip:!chrome&&'Chrome unavailable',timeout:90000}, async t=>{
  await fixture(t,async({driver,host})=>{
    const results=[];
    for(const [width,height] of [[320,568],[390,844],[430,932],[568,320],[844,390],[932,430]]){
      const phone=await driver.openPhone(host.credentials().joinURL,{width,height,orientation:width>height?'landscape':'portrait',name:'Ada'}),seat=await phone.ready();
      const insets=width<height?{top:width===320?20:47,bottom:width===320?0:34,left:0,right:0}:{top:0,bottom:21,left:47,right:0};
      await phone.send('Emulation.setSafeAreaInsetsOverride',{insets});await enable(phone);
      for(const hand of ['right','left'])for(const stick of ['off','on'])for(const buttons of ['one','two']){
        await phone.setSetting('hand',hand);await phone.setSetting('stick',stick);await phone.setSetting('buttons',buttons);
        await sample(phone);await phone.tap('calibrate');
        for(const [axis,angles] of [['X',{alpha:0,beta:90,gamma:0}],['Y',{alpha:0,beta:0,gamma:90}],['Z',{alpha:90,beta:0,gamma:0}]]){
          await sample(phone,angles);
          near(await drawing(phone),browserOrientation(angles),1e-6);
          near(host.players.get(seat.playerId).input.motion.orientation,browserOrientation(angles),1e-4);
          const labels=await phone.evaluate("[...document.querySelectorAll('.remote-axes text')].map(e=>({axis:e.textContent,fill:e.getAttribute('fill'),r:e.getBoundingClientRect().toJSON()}))");
          assert.deepEqual(labels.map(e=>e.fill),['#8e201c','#125127','#20448b']);
          results.push({width,height,hand,stick,buttons,axis,orientation:await drawing(phone)});
        }
        for(const page of ['pose','gyro','accel']){
          await sample(phone,{alpha:38,beta:28,gamma:-18},[100,-100,100],[100,-100,100]);
          const geometry=await phone.evaluate(`(()=>{
            const root=document.querySelector('.remote'),lcd=root.querySelector('.remote-aim');
            return {page:lcd.dataset.page,glass:lcd.getBoundingClientRect().toJSON(),scroll:[scrollX,scrollY],
              keys:controllerPlusTest.controls().map(c=>({id:c.id,rect:c.rect,hit:document.elementFromPoint(...c.center)?.closest('[data-remote-control]')?.dataset.remoteControl===c.id})),
              values:[...root.querySelectorAll('.remote-motion-values span')].map(e=>({text:e.textContent,w:e.clientWidth,sw:e.scrollWidth,font:parseFloat(getComputedStyle(e).fontSize)})),
              row:[...root.querySelectorAll('.remote-keys button')].map(e=>({text:e.textContent,x:e.getBoundingClientRect().x,y:e.offsetTop})),
              statusHidden:getComputedStyle(document.getElementById('status-card')).display==='none'};
          })()`);
          const label=`${width}x${height}-${hand}-${stick}-${buttons}-${page}`;
          assert.equal(geometry.page,page,label);assert.ok(geometry.statusHidden);assert.deepEqual(geometry.scroll,[0,0]);
          assert.deepEqual([...geometry.row].sort((a,b)=>a.x-b.x).map(e=>e.text),hand==='left'?['MENU','MOTION','VIEW','CENTER']:['CENTER','VIEW','MOTION','MENU']);
          assert.equal(new Set(geometry.row.map(e=>e.y)).size,1,'four keys share one row');
          for(const k of geometry.keys){const [x,y,w,h]=k.rect;assert.ok(w>=44&&h>=44,`${label}: ${k.id} >=44px`);assert.ok(k.hit,`${label}: ${k.id} uncovered`);assert.ok(x>=insets.left&&x+w<=width-insets.right+.5&&y>=insets.top&&y+h<=height-insets.bottom+.5,`${label}: ${k.id} clears safe areas`);}
          if(page!=='pose')for(const v of geometry.values){assert.ok(v.font>=12);assert.ok(v.sw<=v.w,`${label}: full signed ${v.text} fits ${v.sw}/${v.w}`);}
          if(buttons==='two'&&stick==='on')await shot(phone,'safe-'+label);
          await phone.tap('remote.view');
        }
      }
      // MENU preserves the page and current orientation in portrait and landscape.
      await sample(phone);await phone.tap('remote.view');await phone.tap('options');await settle(phone);
      const menu=await phone.evaluate("(()=>{const e=document.getElementById('console-pad'),r=e.getBoundingClientRect();return {turn:document.documentElement.dataset.turn||'0',w:r.width,h:r.height,transform:e.style.transform}})()");
      assert.equal(menu.turn,'0');assert.equal(menu.transform,'none');assert.equal(menu.w, width);assert.equal(menu.h,height);
      const parts=await phone.evaluate("(()=>{const root=document.querySelector('.remote-menu');return {rows:[...root.querySelectorAll('.remote-menu-row')].map(e=>e.textContent),keys:[...root.querySelectorAll('.remote-menu-deck button')].map(e=>{const r=e.getBoundingClientRect();return {w:r.width,h:r.height}}),font:parseFloat(getComputedStyle(root.querySelector('.remote-menu-row')).fontSize)}})()");
      assert.ok(parts.rows.some(row=>/^\d+ SCAN QR CODE/.test(row)));assert.ok(parts.rows.some(row=>/^\d+ DISCONNECT FROM /.test(row)));assert.ok(parts.font>=10);assert.ok(parts.keys.every(e=>e.w>=44&&e.h>=44));
      await shot(phone,`menu-${width}x${height}`);
      await phone.evaluate("document.getElementById('close-options').click()");await sample(phone);
      assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"),'gyro');
      assert.deepEqual(phone.errors(),[]);await phone.close();host.remove(seat.playerId);
    }
    if(captures)await writeFile(path.join(captures,'safe-area-poses.json'),JSON.stringify(results,null,2)+'\n');
  });
});
