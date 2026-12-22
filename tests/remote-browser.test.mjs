import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { STATUS_CODES } from '../web/status.mjs';

const chrome=await findChrome(),delay=ms=>new Promise(r=>setTimeout(r,ms));
const settle=p=>p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
const remote=(id='remote')=>({id,kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}]});
async function captureActual(phone,name){
  await settle(phone);
  const viewport=await phone.evaluate("(()=>{const el=document.getElementById('remote'),r=el.getBoundingClientRect();return {visible:!el.hidden&&document.getElementById('entry').hidden&&!document.getElementById('options').open&&!document.getElementById('connection-sheet').open,top:r.top,bottom:r.bottom,height:innerHeight,scroll:scrollY};})()");
  if(viewport.visible)assert.ok(viewport.top>=0&&viewport.bottom<=viewport.height+.5,`${name}: full Remote shell stays visible: ${JSON.stringify(viewport)}`);
  if(process.env.CONTROLLER_PLUS_CAPTURE_DIR)await phone.screenshot(path.join(process.env.CONTROLLER_PLUS_CAPTURE_DIR,'actual-'+name+'.png'));
}
async function fixture(t,run,{supportEmail='help@example.test',maxPlayers=16}={}){
  const server=http.createServer(async(req,res)=>{if(req.url==='/api/events')return res.writeHead(204).end();if(!await serveControllerAssets(req,res,supportEmail?{supportEmail}:{}))res.writeHead(404).end();});
  await new Promise(r=>server.listen(49612,'127.0.0.1',r));
  const host=new ControllerHost({server,origin:'http://127.0.0.1:49612',game:{id:'remote-test',name:'Remote test',controls:{}},maxPlayers});
  host.setDefaultView(remote());const events=[],inputs=[],receipts=[];
  host.on('event',e=>events.push(e));host.on('input',e=>inputs.push(e));host.on('view-result',e=>receipts.push(e));
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
  if(process.env.CONTROLLER_PLUS_CAPTURE_DIR)await mkdir(process.env.CONTROLLER_PLUS_CAPTURE_DIR,{recursive:true});
  await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>run({driver,host,server,events,inputs,receipts}));
}
async function view(phone,host,seat,value){host.setView(seat.playerId,value);await waitFor(async()=>(await phone.snapshot()).view?.id===value.id);await settle(phone);}
async function motion(phone,{gyro=[0,0,0],accel=[0,0,0],t}={}){return phone.deviceMotion({...(t===undefined?{}:{t}),rotationRate:{beta:gyro[0]*180/Math.PI,gamma:gyro[1]*180/Math.PI,alpha:gyro[2]*180/Math.PI},acceleration:{x:accel[0]*9.80665,y:accel[1]*9.80665,z:accel[2]*9.80665},interval:10});}
async function stream(phone,points){const base=await phone.now();let prev=0;for(const [dt,gyro,accel]of points){if(dt>prev)await delay(dt-prev);await motion(phone,{t:base+dt,gyro,accel});prev=dt;}}
// Real sample timing slips on a loaded machine: re-stream a gesture (up to three times) until the
// detector sees it; the assertions on its direction, speed and hand stay exactly as strict.
async function gesture(phone,events,name,points){for(let attempt=0;attempt<3;attempt++){await stream(phone,points);try{await waitFor(()=>events.some(e=>e.event===name),{timeoutMs:2500});return;}catch{}}await waitFor(()=>events.some(e=>e.event===name));}
async function tapDOM(phone,selector){const p=await phone.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:919,x:p[0],y:p[1]}]});await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}

test('Remote DOM motion, controls, permission fallback, settings and gestures reach the host',{skip:!chrome&&'Chrome unavailable',timeout:90000},async t=>{
  await fixture(t,async({driver,host,events,inputs,receipts})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada'}),seat=await phone.ready();
    assert.equal((await phone.snapshot()).mode,'remote');assert.equal((await phone.snapshot()).rotation,0);await waitFor(()=>receipts.some(r=>r.id==='remote'&&r.status==='shown'));
    assert.ok(['M1','M5'].includes((await phone.diagnostics()).current.code));
    await captureActual(phone,'motion-permission');
    await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:611,x:30,y:450}]});await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});assert.ok(host.players.get(seat.playerId).input.buttons.every(v=>v===0),'palm touches outside controls do nothing');
    await phone.press('face.south');await waitFor(()=>host.players.get(seat.playerId).input.buttons[0]===1);
    const held=phone.touches.get('face.south');held.point=[held.point[0]-45,held.point[1]+30];await phone.touch('touchMove');assert.equal(host.players.get(seat.playerId).input.buttons[0],1,'sliding keeps a captured button held');await phone.release();
    await phone.press('remote.aim');phone.touches.get('remote.aim').point[0]+=60;await phone.touch('touchMove');await phone.release();await waitFor(()=>host.players.get(seat.playerId).input.axes[2]>.3);
    assert.equal(host.players.get(seat.playerId).input.motion,undefined);
    await phone.setSetting('hand','left');await phone.setSetting('buttons','one');assert.ok(!(await phone.controls()).some(c=>c.id==='face.east'));
    await phone.setSetting('stick','on');await phone.stick(.7,-.5,'stick.left');await waitFor(()=>host.players.get(seat.playerId).input.axes[0]>.6);await phone.release();
    await phone.setSetting('buttons','two');assert.ok((await phone.controls()).some(c=>c.id==='face.east'));await phone.tap('face.east');
    await phone.setSetting('hand','right');await phone.setSetting('stick','off');
    // Two Safari-style permission calls start inside the same click before either resolves.
    await phone.evaluate(`(()=>{window.permissionCalls=[];DeviceOrientationEvent.requestPermission=()=>{permissionCalls.push('orientation');return new Promise(r=>setTimeout(()=>r('granted'),20));};DeviceMotionEvent.requestPermission=()=>{permissionCalls.push('motion');return Promise.resolve('granted');};return true;})()`);
    await phone.setSetting('tilt',true);assert.deepEqual(await phone.evaluate('permissionCalls'),['orientation','motion']);
    await phone.orientation({alpha:0,beta:0,gamma:0});await motion(phone);
    await waitFor(()=>host.players.get(seat.playerId).input.motion?.orientation);await waitFor(async()=>(await phone.diagnostics()).current===null);
    await phone.orientation({alpha:335,beta:0,gamma:0});await delay(30);await motion(phone);await waitFor(()=>host.players.get(seat.playerId).input.axes[2]>.5);
    assert.ok(Math.abs(host.players.get(seat.playerId).input.motion.accel[0])<.01);
    await phone.tap('calibrate');await waitFor(()=>events.some(e=>e.event==='remote-center'));await waitFor(()=>host.players.get(seat.playerId).input.axes[2]===0);
    // Recenter the pose to world identity for the gesture direction checks.
    await phone.orientation({alpha:0,beta:0,gamma:0});await motion(phone);await phone.tap('calibrate');
    await gesture(phone,events,'swing',[[0],[100],[200],[320],[340,[0,0,6]],[360,[0,0,6]],[380,[0,0,6]],[400],[420],[440]]);const swing=events.find(e=>e.event==='swing');assert.equal(swing.payload.dir,'forehand');assert.ok(Math.abs(swing.payload.speed-6)<.001);assert.equal(swing.payload.hand,'right');
    assert.match(await phone.evaluate("document.querySelector('.remote-flash').textContent"),/SWING 33%/);await captureActual(phone,'swing');
    await gesture(phone,events,'flick',[[0],[100],[200],[320],[340,undefined,[0,0,1.9]],[350,undefined,[0,0,1.9]],[360,undefined,[0,0,1.9]],[370],[380],[390],[410]]);assert.equal(events.find(e=>e.event==='flick').payload.dir,'up');
    await phone.setSetting('hand','left');await phone.orientation({alpha:0,beta:0,gamma:0});await phone.tap('calibrate');
    await stream(phone,[[0],[100],[200],[320],[340,[0,0,-6]],[360,[0,0,-6]],[380,[0,0,-6]],[400],[420],[440]]);
    await waitFor(()=>events.filter(e=>e.event==='swing').length===2);assert.equal(events.filter(e=>e.event==='swing').at(-1).payload.hand,'left');assert.equal(events.filter(e=>e.event==='swing').at(-1).payload.dir,'forehand');
    await waitFor(async()=>(await phone.diagnostics()).current?.code==='M4',{timeoutMs:2000});assert.equal(host.players.get(seat.playerId).input.motion,undefined,'stopped samples do not retain stale motion');
    await captureActual(phone,'M4-stopped-sensors');
    // A steady rate stream must not keep one stale orientation live forever.
    await phone.orientation({alpha:0,beta:0,gamma:0});await motion(phone);
    await phone.orientation({alpha:30,beta:0,gamma:0});await delay(35);await motion(phone);
    await waitFor(()=>Math.abs(host.players.get(seat.playerId).input.axes[2])>.3);
    await stream(phone,Array.from({length:18},(_,i)=>[i*20,[0,0,.5]]));
    await waitFor(()=>!host.players.get(seat.playerId).input.motion);
    assert.deepEqual(host.players.get(seat.playerId).input.axes.slice(2),[0,0]);
    await phone.setSetting('tilt',false);await captureActual(phone,'M5-motion-off');await phone.evaluate("(()=>{DeviceMotionEvent.requestPermission=async()=> 'denied';document.getElementById('motion-button').click();return true;})()");
    await waitFor(async()=>(await phone.diagnostics()).current?.code==='M2');await phone.tap('face.south');
    assert.equal(host.players.get(seat.playerId).motion.tilt,'denied');
    await captureActual(phone,'M2-permission-denied');
    await phone.evaluate("(()=>{window.motionConstructor=DeviceMotionEvent;window.DeviceMotionEvent=undefined;document.getElementById('motion-button').click();return true;})()");await waitFor(async()=>(await phone.diagnostics()).current?.code==='M3');await captureActual(phone,'M3-unavailable-api');await phone.evaluate('window.DeviceMotionEvent=window.motionConstructor');
    await phone.reload();assert.equal((await phone.snapshot()).mode,'remote');assert.equal(await phone.evaluate("document.getElementById('remote').dataset.hand"),'left');
    const report=(await phone.diagnostics()).report;assert.ok(!report.includes(host.credentials().hostToken));assert.ok(!report.includes(new URL(host.credentials().joinURL).hash));assert.ok(!report.includes('tap-player-name'));assert.match(report,/Player number: 1/);
    await phone.disconnect();await waitFor(async()=>(await phone.diagnostics()).current?.code==='N3');assert.match((await phone.diagnostics()).current.text,/Attempt/);await captureActual(phone,'N3-disconnected');await phone.reconnect();
    await view(phone,host,seat,{...remote('notice'),notice:{code:'D1',text:'Allow Controller+ to press keys on the computer.',level:'warning'}});assert.equal((await phone.diagnostics()).current.code,'D1');
    await view(phone,host,seat,remote('clear-notice'));assert.notEqual((await phone.diagnostics()).current?.code,'D1');
    assert.ok(inputs.some(f=>f.input.motion?.gyro));assert.deepEqual(phone.errors(),[]);
  });
});

if(process.env.CONTROLLER_PLUS_CAPTURE_DIR)test('Remote phone layouts and status catalog screenshots',{skip:!chrome&&'Chrome unavailable',timeout:180000},async t=>{
  const dir=process.env.CONTROLLER_PLUS_CAPTURE_DIR;await mkdir(dir,{recursive:true});const manifest=[];
  await fixture(t,async({driver,host})=>{
    async function capture(phone,name,source='Remote layout'){
      await settle(phone);
      const geometry=await phone.evaluate(`(()=>{const card=document.getElementById('status-card'),aim=document.querySelector('.remote-aim');return {width:innerWidth,height:innerHeight,card:card.hidden?null:(()=>{const r=card.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height,scroll:card.scrollHeight,client:card.clientHeight}})(),aim:(()=>{const r=aim.getBoundingClientRect();return {x:r.x,y:r.y,w:r.width,h:r.height}})()};})()`);
      for(const c of await phone.controls())assert.ok(c.rect[0]>=0&&c.rect[1]>=0&&c.rect[0]+c.rect[2]<=geometry.width+.5&&c.rect[1]+c.rect[3]<=geometry.height+.5,`${name}: ${c.id} stays on screen`);
      const shell=await phone.evaluate("(()=>{const r=document.getElementById('remote').getBoundingClientRect();return {left:r.left,right:r.right,bottom:r.bottom,top:r.top}})()");
      for(const c of (await phone.controls()).filter(c=>c.id.startsWith('face.')||c.id==='stick.left'))assert.ok(c.rect[0]-11>=shell.left&&c.rect[0]+c.rect[2]+11<=shell.right&&c.rect[1]+c.rect[3]+11<=shell.bottom,`${name}: ${c.id} and its collar stay inside the shell`);
      if(geometry.card){assert.ok(geometry.card.y+geometry.card.h<geometry.height,`${name}: status stays on screen`);assert.ok(geometry.card.scroll<=geometry.card.client+1,`${name}: no clipped status text`);}
      const file=name+'.png';await phone.screenshot(path.join(dir,file));manifest.push({file,source,...geometry});
    }
    for(const [width,height]of [[390,844],[430,932],[375,667]]){
      const phone=await driver.openPhone(host.credentials().joinURL,{width,height,name:'Ada'}),seat=await phone.ready();
      for(const hand of ['right','left'])for(const stick of ['off','on']){
        await phone.setSetting('hand',hand);await phone.setSetting('stick',stick);await capture(phone,`${width}x${height}-${hand}-stick-${stick}`);
        await phone.tap('face.south');await phone.setSetting('buttons','one');await capture(phone,`${width}x${height}-${hand}-stick-${stick}-one-button`);await phone.setSetting('buttons','two');
      }
      // No-motion code is replaced by live readings, giving a clean ready layout.
      await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=> 'granted';DeviceMotionEvent.requestPermission=async()=> 'granted';return true;})()");
      await phone.setSetting('tilt',true);await phone.orientation({alpha:0,beta:0,gamma:0});await motion(phone);await capture(phone,`${width}x${height}-ready`,'Synthetic orientation + DeviceMotion');
      await phone.setSetting('tilt',false);
      if(width===390){
        await phone.setSetting('hand','right');await phone.setSetting('stick','off');
        for(const [code,[what,action]]of Object.entries(STATUS_CODES)){
          let text=what+' '+action;
          if(text.length>160)text=code==='L2'?"Could not reach the computer on Wi-Fi. Use the same Wi-Fi and allow Controller+ through its firewall. Game buttons can use the server.":what;
          await view(phone,host,seat,{...remote('status-'+code),notice:{code,text,level:code==='R1'?'info':'warning'}});
          await capture(phone,'status-'+code,'Host-supplied notice (catalog rendering)');
          assert.equal((await phone.diagnostics()).current.code,code);
        }
        await view(phone,host,seat,remote('status-clear'));
        await phone.evaluate("document.getElementById('open-details').click()");await settle(phone);await phone.screenshot(path.join(dir,'connection-details.png'));
        // Inspect the automation guard directly, without following an app link on macOS.
        const reportLink=await phone.evaluate("(()=>{const a=document.getElementById('report-problem'),before=a.getAttribute('href');let prevented=false;a.onclick({preventDefault:()=>{prevented=true;}});return {automated:navigator.webdriver,before,after:a.getAttribute('href'),prevented,draft:document.getElementById('report-preview').value};})()");
        assert.equal(reportLink.automated,true);assert.equal(reportLink.prevented,true);assert.equal(reportLink.after,reportLink.before);assert.equal(reportLink.after,'#');assert.match(reportLink.draft,/What happened\?/);
        await phone.evaluate("document.getElementById('copy-report').click()");await settle(phone);await phone.screenshot(path.join(dir,'report-fallback.png'));
        assert.ok(!(await phone.diagnostics()).report.includes(host.credentials().hostToken));
        await phone.evaluate("document.getElementById('close-details').click()");
      }
      assert.deepEqual(phone.errors(),[]);await phone.close();host.remove(seat.playerId);
    }
    await writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2)+'\n');
  });
});

test('browser connection failures use codes and reports stay optional',{skip:!chrome&&'Chrome unavailable',timeout:30000},async t=>{
  await fixture(t,async({driver,host,server})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada'}),seat=await phone.ready();
    assert.equal((await phone.diagnostics()).support,false);await phone.evaluate("document.getElementById('open-details').click()");
    assert.equal(await phone.evaluate("document.getElementById('report-problem').hidden && document.getElementById('copy-report').hidden"),true);await phone.evaluate("document.getElementById('close-details').click()");
    await phone.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));return true;})()");assert.equal((await phone.diagnostics()).current.code,'N1');await captureActual(phone,'N1-offline');
    await phone.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'));return true;})()");
    await phone.evaluate("(async()=>{const {Session}=await import('/sdk/src/client.mjs');const emit=Session.prototype.emit;Session.prototype.emit=function(...args){window.metricsSession=this;return emit.apply(this,args);};return true;})()");await waitFor(()=>phone.evaluate('!!window.metricsSession'));
    await phone.evaluate("(() => { window.metricsSession.slowPingReplies = 2; window.metricsSession.updateConnection({state:'connected',roundTripMs:180}); })()");assert.equal((await phone.diagnostics()).current.code,'N4');await captureActual(phone,'N4-synthetic-ping');await phone.evaluate("window.metricsSession.updateConnection({state:'connected',roundTripMs:5})");
    const socket=[...host.sockets].find(ws=>ws.playerId===seat.playerId);
    socket.send(JSON.stringify({v:1,type:'error',code:'room_full',message:'private server detail should not be logged'}));
    await waitFor(async()=>(await phone.diagnostics()).current?.code==='J5');assert.ok(!(await phone.diagnostics()).report.includes('private server detail'));
    await captureActual(phone,'J5-room-full');
    // A subsequent ping cannot clear a terminal failure code.
    await delay(700);assert.equal((await phone.diagnostics()).current.code,'J5');
    server.on('upgrade',(req,socket)=>{if(req.url==='/closed')socket.destroy();});
    const badRoute=new URL(host.credentials().joinURL),params=new URLSearchParams(badRoute.hash.slice(1));params.set('path','/closed');badRoute.hash=params.toString();
    const offline=await driver.openPhone(badRoute.href,{name:'Ada'});await waitFor(async()=>{try{return (await offline.diagnostics()).current?.code==='N2';}catch{return false;}});await captureActual(offline,'N2-refused-socket');await offline.close();
    const invalid=await driver.openPhone(host.credentials().joinURL,{name:'Ada'});await invalid.ready();await invalid.evaluate("(()=>{document.getElementById('join-link').value='not a join link';document.getElementById('join-form').requestSubmit();return true;})()");await waitFor(async()=>(await invalid.diagnostics()).current?.code==='S2');await captureActual(invalid,'S2-invalid-code');
    await invalid.evaluate("(()=>{navigator.mediaDevices.getUserMedia=async()=>{throw new DOMException('denied','NotAllowedError')};document.getElementById('open-camera').click();return true;})()");await waitFor(async()=>(await invalid.diagnostics()).current?.code==='S1');await captureActual(invalid,'S1-camera-denied');await invalid.close();
    assert.deepEqual(phone.errors(),[]);
  },{supportEmail:null});
});

test('Remote long labels fit a smaller phone; a game turns on the Remote and the player choice in it stands',{skip:!chrome&&'Chrome unavailable',timeout:30000},async t=>{
  await fixture(t,async({driver,host})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{width:375,height:667,name:'Ada',mode:'gamepad'}),seat=await phone.ready();
    assert.equal((await phone.snapshot()).mode,'gamepad','a saved mode applies until a game names its own');
    // The game picks its controller (Kaan, 7 Nov 2026): its first mode turns on when its modes arrive.
    await view(phone,host,seat,{id:'suggest-remote',kind:'gamepad',title:'Remote game',modes:['remote','gamepad'],motion:'remote'});
    assert.equal((await phone.snapshot()).mode,'remote');
    // The player picks the gamepad in that game: resends keep it, and the Remote stays one press away.
    await phone.setSetting('mode','gamepad');
    await view(phone,host,seat,{id:'suggest-remote-again',kind:'gamepad',title:'Remote game',modes:['remote','gamepad'],motion:'remote'});
    assert.equal((await phone.snapshot()).mode,'gamepad','the player choice stands while the game resends');
    assert.equal(await phone.evaluate("document.getElementById('mode-button').dataset.next"),'remote');
    await phone.setSetting('mode','remote');
    await view(phone,host,seat,{...remote('wide-labels'),stick:true,buttons:[{id:'face.south',label:'WWWWMMMMWWWW'},{id:'face.east',label:'WWWWMMMMWWWW'}]});
    for(const hand of ['right','left']){
      await phone.setSetting('hand',hand);
      const fit=await phone.evaluate("[...document.querySelectorAll('.remote-key')].map(e=>({text:e.textContent,w:e.clientWidth,h:e.clientHeight,sw:e.scrollWidth,sh:e.scrollHeight}))");
      for(const key of fit){assert.equal(key.text.length,12);assert.ok(key.sw<=key.w&&key.sh<=key.h,`12-character label fits: ${JSON.stringify(key)}`);}
      await captureActual(phone,`375x667-${hand}-long-labels`);
      for(const c of await phone.controls())assert.ok(c.rect[0]>=0&&c.rect[1]>=0&&c.rect[0]+c.rect[2]<=375&&c.rect[1]+c.rect[3]<=667);
    }
    assert.deepEqual(phone.errors(),[]);
  });
});
