import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import {mkdir, writeFile} from 'node:fs/promises';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';
import {browserOrientation, multiplyQuaternion, rotateVector} from '../src/remote.mjs';

const chrome = await findChrome();
const captures = process.env.REMOTE_V2_CAPTURE_DIR;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const settle = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const view = {kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}],instruments:{lcd:['RACKET DEMO','SCORE 15-30']}};
const near = (actual, expected, tolerance = 1e-6) => actual.forEach((v,i)=>assert.ok(Math.abs(v-expected[i])<tolerance,`${actual} != ${expected}`));
async function fixture(t, run) {
  const server = http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(!await serveControllerAssets(req,res))res.writeHead(404).end();
  });
  await new Promise(resolve=>server.listen(49410,'127.0.0.1',resolve));
  const host = new ControllerHost({server,origin:'http://127.0.0.1:49410'}), events=[];
  // CENTER counts must not include mode reports sent on join or Hand changes.
  host.setDefaultView(view);host.on('event',frame=>{if(frame.event==='remote-center')events.push(frame);});
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  if(captures)await mkdir(captures,{recursive:true});
  await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},driver=>run({driver,host,events}));
}
async function motion(phone, angles={alpha:0,beta:0,gamma:0}, gyro=[0,0,0], accel=[0,0,0]) {
  await phone.orientation(angles);
  await phone.deviceMotion({rotationRate:{beta:gyro[0]*180/Math.PI,gamma:gyro[1]*180/Math.PI,alpha:gyro[2]*180/Math.PI},acceleration:{x:accel[0]*9.80665,y:accel[1]*9.80665,z:accel[2]*9.80665}});
  await settle(phone);
}
async function enable(phone) {
  await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=()=>Promise.resolve('granted');DeviceMotionEvent.requestPermission=()=>Promise.resolve('granted');return true;})()");
  const [x,y]=await phone.evaluate("(()=>{const r=document.getElementById('status-motion').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()");
  await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:818,x,y}]});
  await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await waitFor(async()=>(await phone.motion())?.tilt==='on');
}
const drawing = phone => phone.evaluate("JSON.parse(document.querySelector('.remote-pose').dataset.orientation)");
const readings = phone => phone.evaluate("[...document.querySelectorAll('.remote-motion-values span')].map(e=>e.textContent)");

test('Remote v2 uses the full recentred pose, three real traces per graph, and one CENTER event per tap or hold', {skip:!chrome&&'Chrome unavailable',timeout:45000}, async t=>{
  await fixture(t,async({driver,host,events})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,name:'Ada'}),seat=await phone.ready();
    assert.match(await phone.evaluate("document.querySelector('.remote-motion-off').textContent"),/Tap MOTION to turn on/);
    await phone.tap('calibrate');await waitFor(()=>events.length===1);
    assert.equal(events[0].event,'remote-center');
    assert.equal(host.players.get(seat.playerId).input.motion,undefined);
    await enable(phone);await motion(phone);
    near(await drawing(phone),[0,0,0,1]);
    const initial=await phone.evaluate("document.querySelector('.remote-phone path').getAttribute('d')");
    for(const angles of [{alpha:0,beta:35,gamma:0},{alpha:0,beta:0,gamma:40},{alpha:65,beta:0,gamma:0}]) {
      await motion(phone,angles,[1.2,-.8,.4],[.2,-.3,.5]);
      near(await drawing(phone),browserOrientation(angles));
      assert.notEqual(await phone.evaluate("document.querySelector('.remote-phone path').getAttribute('d')"),initial);
    }
    assert.deepEqual(await phone.evaluate("[...document.querySelectorAll('.remote-axes text')].map(e=>e.textContent)"),['X','Y','Z']);
    await phone.tap('remote.view');await settle(phone);
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"),'gyro');
    assert.deepEqual(await readings(phone),['X +68.8','Y -45.8','Z +22.9']);
    const before=await phone.evaluate("[...document.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'))");
    for(let n=0;n<12;n++)await motion(phone,{alpha:65,beta:25,gamma:-20},[Math.sin(n)*2,Math.cos(n)*1.3,n/10],[n/10,-n/20,.7]);
    const after=await phone.evaluate("[...document.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'))");
    after.forEach((p,i)=>{assert.notEqual(p,before[i]);assert.ok(p.includes('L'));});
    await phone.tap('remote.view');await settle(phone);
    assert.deepEqual(await readings(phone),['X +1.10','Y -0.55','Z +0.70']);
    assert.equal(await phone.evaluate("document.querySelector('.remote-aim').dataset.page"),'accel');
    await phone.tap('remote.view');await settle(phone);
    // Recenter an orientation event newer than the last motion event, immediately.
    const current={alpha:110,beta:25,gamma:-20},raw=browserOrientation(current);
    await phone.orientation(current);const count=events.length;
    await phone.tap('calibrate');await waitFor(()=>events.length===count+1);await settle(phone);
    const forward=rotateVector(raw,[0,1,0]),heading=Math.atan2(forward[0],forward[1]);
    const expected=multiplyQuaternion([0,0,Math.sin(heading/2),Math.cos(heading/2)],raw);
    near(await drawing(phone),expected);
    await waitFor(()=>Math.abs(host.players.get(seat.playerId).input.axes[2])<1e-6);
    near(host.players.get(seat.playerId).input.motion.orientation,expected,1e-4);
    const centeredForward=rotateVector(await drawing(phone),[0,1,0]);assert.ok(Math.abs(centeredForward[0])<1e-6);
    near(rotateVector(await drawing(phone),[0,0,1]).slice(2),rotateVector(raw,[0,0,1]).slice(2));
    await motion(phone,current);
    const holdCount=events.length;await phone.press('calibrate');
    await pause(610);await waitFor(()=>events.length===holdCount+1);await phone.release();await pause(80);
    assert.equal(events.length,holdCount+1,'long hold fires once before release');
    // A game can disappear while its phone and sensors remain usable (its page was closed or
    // reloaded). CENTER stays CENTER: a Remote has its reset key in every state.
    const state={v:1,...host.state()};state.room.host=false;
    [...host.sockets].find(ws=>ws.playerId===seat.playerId).send(JSON.stringify(state));
    await waitFor(async()=>(await phone.snapshot()).status?.code==='G2');
    assert.equal((await phone.control('calibrate')).label,'CENTER');
    await motion(phone,{alpha:150,beta:25,gamma:-20});await phone.tap('calibrate');await settle(phone);
    assert.equal((await phone.snapshot()).connected,true);
    assert.ok(Math.abs(rotateVector(await drawing(phone),[0,1,0])[0])<1e-6);
    assert.equal(await phone.evaluate("document.getElementById('status-motion').hidden"),false);
    // The Remote has no SELECT key to turn into DISCONNECT, so VIEW becomes the way out while
    // the game is gone: it reads DISCONNECT, leaves the room, and sends the game nothing.
    assert.equal((await phone.control('remote.view')).label,'Disconnect','as a screen reader hears it');
    assert.equal(await phone.evaluate("document.querySelector('[data-remote-control=\"remote.view\"]').textContent"),'DISCONNECT','as the key reads');
    const ink=await phone.evaluate("(()=>{const e=document.querySelector('[data-remote-control=\"remote.view\"]'),c=document.createElement('canvas').getContext('2d'),s=getComputedStyle(e);c.font=s.font;return {width:c.measureText(e.textContent).width,available:e.clientWidth-6,font:s.font,spacing:s.letterSpacing}})()");
    assert.ok(ink.width<=ink.available,'the word fits its key: '+JSON.stringify(ink));
    const sentBefore=events.length;
    await phone.tap('remote.view');
    await waitFor(()=>phone.evaluate("!document.getElementById('entry').hidden"),{message:'DISCONNECT leaves the room and shows the pairing screen'});
    assert.equal(events.length,sentBefore,'and sends no event to a game that is gone');
    assert.deepEqual(phone.errors(),[]);
  });
});

test('Remote v2 clears stale graphs, names permission fallbacks and preserves drag aim', {skip:!chrome&&'Chrome unavailable',timeout:30000}, async t=>{
  await fixture(t,async({driver,host})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:320,height:568,name:'Ada'}),seat=await phone.ready();
    await settle(phone);if(captures)await phone.screenshot(path.join(captures,'320x568-motion-off.png'));
    await enable(phone);await motion(phone,undefined,[.5,1,-.5],[.3,.1,-.2]);
    await phone.tap('remote.view');await settle(phone);
    await waitFor(()=>host.players.get(seat.playerId).input.motion===undefined,{timeoutMs:2200});await settle(phone);
    assert.deepEqual(await readings(phone),['X --','Y --','Z --']);
    assert.deepEqual(await phone.evaluate("[...document.querySelectorAll('.remote-motion-trace')].map(e=>e.getAttribute('d'))"),['','','']);
    assert.match(await phone.evaluate("document.querySelector('.remote-motion-off').textContent"),/MOTION STOPPED/);
    await phone.setSetting('tilt',false);
    await phone.evaluate("(()=>{DeviceMotionEvent.requestPermission=()=>Promise.resolve('denied');document.getElementById('status-motion').click();return true;})()");
    await waitFor(async()=>(await phone.diagnostics()).current?.code==='M2');await settle(phone);
    assert.match(await phone.evaluate("document.querySelector('.remote-motion-off').textContent"),/Tap MOTION for settings/);
    if(captures)await phone.screenshot(path.join(captures,'320x568-motion-denied.png'));
    await phone.press('remote.aim');phone.touches.get('remote.aim').point[0]+=40;await phone.touch('touchMove');await phone.release();
    await waitFor(()=>host.players.get(seat.playerId).input.axes[2]>.3);assert.equal(host.players.get(seat.playerId).input.motion,undefined);
    await phone.tap('calibrate');await waitFor(()=>host.players.get(seat.playerId).input.axes[2]===0);
    await phone.evaluate("(()=>{window.DeviceMotionEvent=undefined;document.getElementById('status-motion').click();return true;})()");await settle(phone);
    assert.match(await phone.evaluate("document.querySelector('.remote-motion-off').textContent"),/NO MOTION SENSOR/);
    if(captures)await phone.screenshot(path.join(captures,'320x568-no-sensor.png'));
    assert.deepEqual(await readings(phone),['X --','Y --','Z --']);assert.deepEqual(phone.errors(),[]);
  });
});

test('Remote v2 motion glass and physical keys fit the requested portrait and landscape sizes', {skip:!chrome&&'Chrome unavailable',timeout:120000}, async t=>{
  await fixture(t,async({driver,host})=>{
    const measurements=[];
    for(const [width,height] of [[320,568],[390,844],[430,932]])for(const orientation of ['portrait','landscape']) {
      const phone=await driver.openPhone(host.credentials().joinURL,{width,height,orientation,name:'Ada'}),seat=await phone.ready();
      for(const buttons of ['one','two'])for(const stick of ['off','on'])for(const hand of ['right','left']) {
        await phone.setSetting('buttons',buttons);
        await phone.setSetting('stick',stick);await phone.setSetting('hand',hand);
        await phone.setSetting('tilt',false);
        const elapsed=await phone.now();if(elapsed<4200)await pause(4200-elapsed);
        await enable(phone);
        // Four seconds of explicitly injected event samples, ending on the real
        // page clock. Screenshots show motion history, never invented UI values.
        await phone.evaluate(`(()=>{
          const base=performance.now()-4000;
          for(let n=0;n<=1000;n++){
            const phase=n/1000*Math.PI*4;
            controllerPlusTest.orientation({alpha:n/1000*38,beta:28,gamma:-18});
            controllerPlusTest.motion({t:base+n*4,rotationRate:{beta:Math.sin(phase)*120,gamma:Math.cos(phase)*90,alpha:Math.sin(phase+.8)*60},acceleration:{x:Math.sin(phase)*4,y:Math.cos(phase)*3,z:Math.sin(phase+.8)*5}});
          }
          return true;
        })()`);
        // Continue rotating between pages. The live sensor check correctly
        // drops history when the gyro turns but the orientation stays frozen.
        const turnStart=await phone.now();
        for(const page of ['pose','gyro','accel']) {
          const degrees=Math.min(1,(await phone.now()-turnStart)/1000)*180/Math.PI;
          await motion(phone,{alpha:38+.5*degrees,beta:28+1.4*degrees,gamma:-18-.8*degrees},[1.4,-.8,.5],[.2,-.4,.7]);
          await settle(phone);
          const g=await phone.evaluate(`(()=>{
            const root=document.querySelector('.remote'),glass=root.querySelector('.remote-aim'),r=glass.getBoundingClientRect();
            const keys=[...root.querySelectorAll('[data-remote-control]:not([hidden])')].filter(e=>!e.hidden).map(e=>{const b=e.getBoundingClientRect();return {id:e.dataset.remoteControl||e.id,x:b.x,y:b.y,w:b.width,h:b.height,hit:e.contains(document.elementFromPoint(b.x+b.width/2,b.y+b.height/2))};});
            const values=[...root.querySelectorAll('.remote-motion-values span')].map(e=>({w:e.clientWidth,sw:e.scrollWidth,font:parseFloat(getComputedStyle(e).fontSize)}));
            const essential=[...root.querySelectorAll('.remote-motion-title,.remote-motion-page,.remote-motion-range,.remote-motion-duration,.remote-motion-footer')].map(e=>parseFloat(getComputedStyle(e).fontSize));
            const tracePoints=[...root.querySelectorAll('.remote-motion-trace')].map(e=>(e.getAttribute('d')?.match(/[ML]/g)||[]).length);
            return {width:innerWidth,height:innerHeight,scroll:scrollY,page:glass.dataset.page,glass:{x:r.x,y:r.y,w:r.width,h:r.height},keys,values,essential,tracePoints};
          })()`);
          const label=`${width}x${height}-${orientation}-${hand}-stick-${stick}-${buttons}-${page}`;
          assert.equal(g.page,page);assert.equal(g.scroll,0);assert.ok(g.glass.h>=104);
          for(const k of g.keys){assert.ok(k.w>=44&&k.h>=44,`${label}: ${k.id} >=44px`);assert.ok(k.hit,`${label}: ${k.id} uncovered`);assert.ok(k.x>=0&&k.y>=0&&k.x+k.w<=g.width+.5&&k.y+k.h<=g.height+.5,`${label}: ${k.id} fits screen`);}
          if(page!=='pose'){
            for(const value of g.values){assert.ok(value.sw<=value.w,`${label}: XYZ values fit`);assert.ok(value.font>=12,`${label}: current readings >=12px`);}
            assert.ok(g.essential.every(size=>size>=10),`${label}: essential text >=10px`);
            for(const count of g.tracePoints)assert.ok(count>=100&&count<=500,`${label}: fast samples retain bounded rolling history`);
          }
          measurements.push({label,...g});
          if(captures)await phone.screenshot(path.join(captures,label+'.png'));
          await phone.tap('remote.view');
        }
      }
      assert.deepEqual(phone.errors(),[]);await phone.close();host.remove(seat.playerId);
    }
    if(captures)await writeFile(path.join(captures,'motion-layout.json'),JSON.stringify(measurements,null,2)+'\n');
  });
});

test('a page that was hidden points straight ahead again, at the tilt the player centred', {skip:!chrome&&'Chrome unavailable',timeout:45000}, async t=>{
  await fixture(t,async({driver,host,events})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:390,height:844,name:'Ada'}),seat=await phone.ready();
    const aim=()=>host.players.get(seat.playerId).input.axes.slice(2);
    // A gap of more than 250 ms makes the pointer follow at once.
    const hold=async angles=>{await new Promise(resolve=>setTimeout(resolve,300));await motion(phone,angles);};
    const page=async away=>{await phone.evaluate(`(()=>{window.away=${away};Object.defineProperty(document,'hidden',{configurable:true,get:()=>window.away});document.dispatchEvent(new Event('visibilitychange'));return true})()`);await settle(phone);};
    await enable(phone);await hold({alpha:30,beta:10,gamma:0});await hold({alpha:30,beta:19,gamma:0});
    await waitFor(()=>Math.abs(aim()[1]+.5)<.02,{message:'nine degrees up'});assert.ok(Math.abs(aim()[0])<.02);
    // The browser stopped its sensors meanwhile, so its heading starts from another zero.
    await page(true);await page(false);await hold({alpha:220,beta:19,gamma:0});
    await waitFor(()=>Math.abs(aim()[1]+.5)<.02,{message:'the tilt centre stays'});assert.ok(Math.abs(aim()[0])<.02,'straight ahead, not at the edge');
    await hold({alpha:232.5,beta:19,gamma:0});await waitFor(()=>Math.abs(aim()[0]-.5)<.02||Math.abs(aim()[0]+.5)<.02,{message:'and it follows from there'});
    assert.equal(events.length,0,'no CENTER was pressed');
  });
});
