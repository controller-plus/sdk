import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import { serveControllerAssets } from '../adapters/node-host.mjs';
import { joinURL } from '../src/protocol.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';

const chrome = await findChrome();
const browser = { skip: !chrome && 'Chrome unavailable', timeout: 180000 };
const capture = process.env.CONTROLLER_PLUS_FIXES_CAPTURE_DIR;
const beforeRoot = process.env.CONTROLLER_PLUS_FIXES_BEFORE_ROOT;
const sizes = [[320,568], [390,844], [430,932], [768,1024]];
const shapes = sizes.flatMap(([width,height]) => ['portrait','landscape'].map(orientation => ({width,height,orientation})));
const idOf = ({width,height,orientation}) => `${width}x${height}-${orientation}`;
const settle = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const delay = (p,ms) => p.evaluate(`new Promise(r=>setTimeout(r,${ms}))`);
const privateView = { id:'private', kind:'surface', surface:{v:1,id:'private',root:{type:'column',children:[
  {type:'lcd',id:'private',size:240,title:'Midnight Table',text:'POINTED',sub:'Choose a player',timer:{left:120,total:120}},
  {type:'keys',columns:2,keys:[{id:'point',label:'POINT',event:'point'},{id:'hold',label:'HOLD',button:0}]},
]}} };
const remoteView = {id:'remote',kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}]};

async function fixture(t,run) {
  const server = http.createServer(async (req,res) => {
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(beforeRoot) {
      const u=new URL(req.url,'http://localhost'),file=u.pathname==='/join'?'web/controller.html':u.pathname.startsWith('/sdk/')?u.pathname.slice(5):'';
      if(/^(web|src)\/[a-z0-9.-]+$/.test(file))try {
        let body=await readFile(path.resolve(beforeRoot,file));
        if(file.endsWith('.html'))body=body.toString().replace('</head>','<meta name="controller-plus-support" content="help@example.test"></head>');
        return res.writeHead(200,{'Content-Type':file.endsWith('.html')?'text/html':file.endsWith('.css')?'text/css':'text/javascript'}).end(body);
      }catch{}
    }
    if(!await serveControllerAssets(req,res,{supportEmail:'help@example.test'}))res.writeHead(404).end();
  });
  await new Promise(r=>server.listen(49637,'127.0.0.1',r));
  const wss=new WebSocketServer({server,path:'/ws'}),frames=[];
  let socket,view=privateView,auto=true,helloCount=0;
  const send=f=>socket?.readyState===1&&socket.send(JSON.stringify({v:1,...f}));
  const state=(host=true,players=[{id:'p1',name:'Ada',connected:true}])=>send({type:'state',room:{id:'FIXES',name:'Local game',host,players},game:{}});
  const accept=(withView=true)=>{send({type:'welcome',room:'FIXES',playerId:'p1',resume:'test-seat-placeholder'});state();if(withView)send({type:'view',view});};
  wss.on('connection',s=>{socket=s;s.on('message',(raw,binary)=>{
    if(binary)return;const f=JSON.parse(raw);frames.push(f);
    if(f.type==='hello'){helloCount++;if(auto)accept();}
    if(f.type==='ping')send({type:'pong',at:f.at});
  });});
  t.after(async()=>{for(const s of wss.clients)s.terminate();await new Promise(r=>wss.close(r));server.closeAllConnections();await new Promise(r=>server.close(r));});
  if(capture)await mkdir(capture,{recursive:true});
  await withControllerTest({chromePath:chrome},driver=>run({driver,frames,send,state,accept,
    view(v){view=v;send({type:'view',view});},auto(v){auto=v;},get socket(){return socket;},get joins(){return helloCount;},
    url:joinURL('http://127.0.0.1:49637','FIXES','test-invitation-placeholder')}));
}
async function shot(p,id) { await settle(p);if(capture)await p.screenshot(path.join(capture,id+'.png')); }
async function record(id,value) { if(capture)await writeFile(path.join(capture,id+'.json'),JSON.stringify(value,null,2)); }
function check(condition,message) { if(!beforeRoot)assert.ok(condition,message); }
async function touchAt(p,point) {
  await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:991,x:point[0],y:point[1]}]});
  await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settle(p);
}
async function key(p,key) { for(const type of ['keyDown','keyUp'])await p.send('Input.dispatchKeyEvent',{type,key,code:key});await settle(p); }
const geometry = `(()=>({turn:document.documentElement.dataset.turn||'0',nodes:[...document.querySelectorAll('#drawn canvas,.remote-shell,.remote-lcd,.remote-top,.remote-deck,.remote-aim,.remote-small')].map(e=>[e.className?.baseVal||e.className.split(' ')[0],e.getBoundingClientRect().toJSON()]),controls:controllerPlusTest.controls().map(({id,rect})=>({id,rect}))}))()`;
async function watch(p) {
  await p.evaluate(`(()=>{window.painted=[];window.firstPaints=new Map();const original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(s,...args){const record={text:String(s),at:performance.now()};painted.push(record);if(!firstPaints.has(record.text))firstPaints.set(record.text,record);if(painted.length>30000)painted.splice(0,10000);return original.call(this,s,...args)}})()`);
}
async function access(p) { return p.evaluate(`[...document.querySelectorAll('#drawn [aria-label],#drawn .surface-readout')].map(e=>({label:e.getAttribute('aria-label')||e.textContent,role:e.getAttribute('role'),disabled:!!e.disabled}))`); }

test('F1: a private LCD suspends input and stale text until a fresh playable view, without moving',browser,async t=>{
  await fixture(t,async f=>{
    const results=[];
    for(const size of shapes) {
      f.auto(true);f.view(privateView);
      const p=await f.driver.openPhone(f.url,{...size,name:'Ada'});await p.ready();await settle(p);await watch(p);
      const id=idOf(size),g=await p.evaluate(geometry),point=(await p.control('point')).center;
      await shot(p,id+'-private-live');await p.tap('point');await p.press('hold');
      await waitFor(()=>f.frames.at(-1)?.type==='input'&&f.frames.at(-1).buttons[0]===1);
      await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'));painted=[]})()");
      await waitFor(async()=>(await p.snapshot()).status?.code==='N1');await shot(p,id+'-private-offline');
      const offline={controls:await p.controls(),access:await access(p),geometry:await p.evaluate(geometry),paint:await p.evaluate('painted')};
      check(offline.controls.filter(c=>['point','hold'].includes(c.id)).every(c=>c.disabled),'private keys are disabled offline');
      check(!offline.access.some(a=>a.role==='timer'||a.label.includes('POINTED')),'no stale timer or private readout is exposed');
      check(offline.paint.some(a=>a.text.startsWith('N1')),'N1 is painted inside the existing LCD');
      check(await p.evaluate("getComputedStyle(document.getElementById('status-card')).display==='none'"),'no floating notice covers private controls');
      check(JSON.stringify(g)===JSON.stringify(offline.geometry),'offline preserves every LCD and key rectangle');
      const count=f.frames.filter(x=>x.type==='event'&&x.event==='point').length;
      await p.release();await touchAt(p,point);await p.evaluate("document.querySelector('[data-control$=\"/point\"]').click()");await delay(p,100);
      check(f.frames.filter(x=>x.type==='event'&&x.event==='point').length===count,'touch and accessible POINT cannot send offline');
      check(f.frames.filter(x=>x.type==='input').at(-1).buttons.every(v=>v===0),'offline releases HOLD even when the socket is still open');
      await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))})()");await settle(p);
      check((await p.controls()).find(c=>c.id==='point').disabled,'online alone cannot revive an old controller');
      f.view(privateView);await settle(p);check(!(await p.controls()).find(c=>c.id==='point').disabled,'a fresh playable view restores input');
      f.auto(false);const joins=f.joins;f.socket.terminate();await waitFor(async()=>(await p.snapshot()).status?.code==='N3');
      await shot(p,id+'-private-reconnecting');const dropped={controls:await p.controls(),access:await access(p)};
      check(dropped.controls.find(c=>c.id==='point').disabled,'socket loss suspends POINT');
      check(!dropped.access.some(a=>a.role==='timer'||a.label.includes('POINTED')),'socket loss hides stale live data');
      await waitFor(()=>f.joins>joins);f.accept(false);await settle(p);await shot(p,id+'-private-waiting-view');
      check((await p.controls()).find(c=>c.id==='point').disabled,'welcome and pings cannot revive the old surface');
      f.view(privateView);await p.ready();await settle(p);await shot(p,id+'-private-recovered');
      check(JSON.stringify(g)===JSON.stringify(await p.evaluate(geometry)),'recovery preserves geometry');
      await p.tap('point');await waitFor(()=>f.frames.filter(x=>x.type==='event'&&x.event==='point').length>count);
      results.push({id,offline,dropped});
      await p.evaluate("document.getElementById('open-details').click()");await shot(p,id+'-connection-details');
      await p.evaluate("document.getElementById('panel-help').click()");await shot(p,id+'-contact-help');
      await p.evaluate("document.getElementById('report-problem').click()");await shot(p,id+'-report-problem');
      await p.evaluate("document.getElementById('close-details').click()");
      assert.deepEqual(p.errors(),[]);await p.close();
    }
    await record('private-results',results);
  });
});

test('F1: secrets, deferred gestures and controllers without a game LCD also suspend',browser,async t=>{
  await fixture(t,async f=>{
    const secret=structuredClone(privateView);secret.surface.root.children[0].secret=true;
    f.view(secret);const p=await f.driver.openPhone(f.url,{width:390,height:844,orientation:'landscape',name:'Ada'});await p.ready();await settle(p);
    await p.press('private');await settle(p);check((await access(p)).some(a=>a.label.includes('POINTED')),'the held secret is revealed while connected');
    await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))})()");
    await shot(p,'390x844-landscape-secret-offline');check(!(await access(p)).some(a=>a.label.includes('POINTED')||a.role==='timer'),'offline covers the held secret');await p.release();
    await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))})()");
    f.send({type:'surface-patch',surface:'private',parts:{private:{text:'FRESH SECRET'}}});await settle(p);
    check((await p.controls()).find(c=>c.id==='point').disabled,'a patch is not a fresh playable view');
    f.view(secret);await settle(p);check(!(await access(p)).some(a=>a.label.includes('POINTED')),'recovery does not uncover the secret');
    const gesture=structuredClone(privateView);gesture.surface.id='gestures';gesture.surface.root.children[1].keys[0].gestures=['double','hold'];
    f.view(gesture);await settle(p);const n=f.frames.filter(x=>x.type==='event').length;await p.tap('point');
    await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))})()");await delay(p,500);
    check(f.frames.filter(x=>x.type==='event').length===n,'a pending tap cannot fire after going offline');
    await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});dispatchEvent(new Event('online'))})()");
    f.view({id:'keys-only',kind:'surface',surface:{v:1,id:'keys-only',root:{type:'keys',keys:[{id:'point',label:'POINT',event:'point'}]}}});await settle(p);await watch(p);
    const g=await p.evaluate(geometry);await shot(p,'390x844-landscape-keys-only-live');
    await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});dispatchEvent(new Event('offline'))})()");await shot(p,'390x844-landscape-keys-only-offline');
    check(JSON.stringify(g)===JSON.stringify(await p.evaluate(geometry)),'the reserved LCD does not move an all-key controller on loss');
    check((await p.evaluate('painted')).some(w=>w.text.startsWith('N1')),'an all-key controller has a framed connection LCD');
    assert.deepEqual(p.errors(),[]);await p.close();
  });
});

test('F2: first supported mode overrides a saved Remote; supported player choices survive resends',browser,async t=>{
  await fixture(t,async f=>{
    const results=[];
    for(const size of shapes) {
      f.view({id:'lobby',kind:'gamepad'});
      const p=await f.driver.openPhone(f.url,{...size,mode:'remote',name:'Ada'});await p.ready();
      for(const [title,modes,expected] of [['Sky Slalom',['flight','gamepad'],'flight'],['Bumper Circuit',['wheel','gamepad'],'wheel'],['Remote Rally',['remote','gamepad'],'remote']]) {
        f.view({id:title,kind:'gamepad',title,modes});await waitFor(async()=>(await p.snapshot()).view.id===title);await settle(p);
        const actual=(await p.snapshot()).mode;check(actual===expected,title+' chooses its first supported mode');
        check(!await p.evaluate("document.getElementById('status-line').textContent.includes('Choose it in MENU')"),'automatic selection clears the previous game’s mode hint');
        await shot(p,idOf(size)+'-mode-'+expected);results.push({id:idOf(size),title,expected,actual});
        if(!beforeRoot&&expected==='wheel') {
          await p.press('trigger.right');await waitFor(()=>f.frames.filter(x=>x.type==='input').at(-1)?.buttons[7]>.5);await p.release();
        }
        await p.setSetting('mode','gamepad');f.view({id:title+'-resend',kind:'gamepad',title,modes});await settle(p);
        check((await p.snapshot()).mode==='gamepad','a supported player choice survives a new view ID');
        await p.setSetting('mode','wheel');f.view({id:title+'-unsupported',kind:'gamepad',title,modes});await settle(p);
        check((await p.snapshot()).mode===(modes.includes('wheel')?'wheel':expected),'unsupported choices return to the first mode');
      }
      assert.deepEqual(p.errors(),[]);await p.close();
    }
    await record('mode-results',results);
  });
});

test('F3: A, START and Enter accept unchanged; a selected LCD choice changes by touch',browser,async t=>{
  await fixture(t,async f=>{
    const results=[];
    for(const size of shapes) {
      f.view({id:'menu',kind:'gamepad'});const p=await f.driver.openPhone(f.url,{...size,mode:'gamepad',name:'Ada'});await p.ready();
      const selected=()=>p.evaluate("document.querySelector('#console-pad .menu-spoken [aria-pressed=\"true\"]')?.textContent.replace(/^\\d+\\. /,'')");
      await p.evaluate("document.getElementById('settings-button').click()");
      await p.evaluate("[...document.querySelectorAll('#console-pad .menu-spoken button')].find(b=>/^\\d+\\. Mode,/.test(b.textContent)).click()");
      await shot(p,idOf(size)+'-menu-before-accept');const before=(await p.snapshot()).mode;
      await key(p,'Enter');await shot(p,idOf(size)+'-menu-after-accept');
      check((await p.snapshot()).mode===before,'Enter accepts Mode without changing it');check((await selected()).startsWith('Layout'),'Enter advances to the next row');
      if(!beforeRoot) {
        for(const control of ['face.east','menu.start']) {
          await key(p,'ArrowUp');await touchAt(p,await p.evaluate(`(()=>{const r=document.querySelector('#console-pad [data-control="${control}"]').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`));check((await p.snapshot()).mode===before,control+' accepts unchanged');check((await selected()).startsWith('Layout'),control+' advances');
        }
        await key(p,'ArrowUp');await key(p,'ArrowRight');check((await p.snapshot()).mode==='wheel','right changes Mode');
        await key(p,'ArrowLeft');check((await p.snapshot()).mode==='gamepad','left changes Mode');
        // First select Mode from another row; then the two halves change it.
        await key(p,'ArrowDown');
        const taps=await p.evaluate(`(async()=>{const {padLayout,screenFit}=await import('/sdk/web/gamepad-layout.mjs'),{consoleRows}=await import('/sdk/web/console-menu.mjs');const e=document.getElementById('console-pad'),r=e.getBoundingClientRect(),portrait=innerHeight>innerWidth,l=padLayout({console:true,screen:screenFit(e.clientWidth,e.clientHeight)}),g=consoleRows(l,Array.from({length:30},()=>({section:'PLAY'})),1),row=g.items.find(i=>i.index===0),y=(row.y+row.h/2)*l.screen.scale;return [.25,.75].map(f=>{const x=(g.g.x+g.g.w*f)*l.screen.scale;return portrait?[r.right-y,r.top+x]:[r.left+x,r.top+y]})})()`);
        await touchAt(p,taps[1]);check((await p.snapshot()).mode===before,'first LCD tap selects Mode without changing it');check((await selected()).startsWith('Mode'),'Mode is selected');
        await touchAt(p,taps[1]);check((await p.snapshot()).mode==='wheel','right half changes the selected Mode');
        await touchAt(p,taps[0]);check((await p.snapshot()).mode==='gamepad','left half changes the selected Mode back');
      }
      results.push({id:idOf(size),before,after:(await p.snapshot()).mode});assert.deepEqual(p.errors(),[]);await p.close();
    }
    await record('menu-results',results);
  });
});

test('F4: a transient roster notice paints every page before expiring, in every canvas mode',{...browser,timeout:300000},async t=>{
  await fixture(t,async f=>{
    const results=[];
    // The full capture matrix also times all eight screen shapes. The regular suite
    // keeps the review's smallest full pad and both other canvas controllers.
    const rosterShapes = capture ? shapes : [{width:320,height:568,orientation:'landscape'}];
    for(const [size,mode] of [...rosterShapes.map(s=>[s,'gamepad']), ...['wheel','flight'].map(m=>[{width:320,height:568,orientation:'landscape'},m])]) {
      f.view({id:'roster',kind:'gamepad',completeControls:true});
      const p=await f.driver.openPhone(f.url,{...size,mode,name:'Ada'});await p.ready();await watch(p);const id=idOf(size)+'-'+mode;
      const players=[{id:'p1',name:'Ada',connected:true},...['A','B','C','D','E','F','Z'].map((c,i)=>({id:'p'+(i+2),name:c.repeat(24),connected:true}))];
      f.state(true,players);await waitFor(async()=>(await p.snapshot()).status?.text?.includes('ZZZZ'));await shot(p,id+'-roster-first');
      await delay(p,3700);await shot(p,id+'-roster-after-3500');
      check((await p.snapshot()).status?.text?.includes('ZZZZ')||(await p.evaluate('painted')).some(w=>w.text.includes('ZZZ')),'the notice survives until its final player is painted');
      // Retain the first page paint even if the bounded frame history rolls over.
      const finalPage = "[...firstPaints.values()].find(w=>{const n=w.text.split('/');return n.length===2&&Number(n[0])===Number(n[1])&&Number(n[1])>1})";
      await waitFor(async()=>await p.evaluate(finalPage)||!(await p.snapshot()).status?.text?.includes('ZZZZ'),{timeoutMs:90000});
      await shot(p,id+'-roster-last');
      await waitFor(async()=>!(await p.snapshot()).status?.text?.includes('ZZZZ'),{timeoutMs:90000,message:'the fully painted notice eventually clears'});
      await shot(p,id+'-roster-expired');const painted=await p.evaluate('painted');
      check(painted.some(w=>w.text.includes('ZZZ')),'the last player is painted before the notice clears');
      const lastPage=await p.evaluate(finalPage),expiredAt=await p.now();
      check(!lastPage||expiredAt-lastPage.at>=2400,`${id}/${mode}: final page reading time ${lastPage ? (expiredAt-lastPage.at).toFixed(1) : 'not paged'} ms`);
      results.push({id,mode,lastPage,expiredAt,painted});assert.deepEqual(p.errors(),[]);await p.close();
    }
    await record('notice-results',results);
  });
});

test('F4: a long Remote message waits for its final MENU LCD lines',browser,async t=>{
  await fixture(t,async f=>{
    f.view(remoteView);const p=await f.driver.openPhone(f.url,{width:320,height:568,orientation:'landscape',mode:'remote',name:'Ada'});await p.ready();
    f.state(true,[{id:'p1',name:'Ada',connected:true},...['A','B','C','D','E','F','Z'].map((c,i)=>({id:'p'+(i+2),name:c.repeat(24),connected:true}))]);
    await waitFor(async()=>(await p.snapshot()).status?.text?.includes('ZZZ'));await shot(p,'320x568-landscape-remote-roster-first');
    await delay(p,3700);await shot(p,'320x568-landscape-remote-roster-after-3500');
    check((await p.snapshot()).status?.text?.includes('ZZZ'),'Remote keeps the message until the final lines have been reached');
    if(!beforeRoot) {
      await p.evaluate("document.getElementById('open-details').click()");
      const clicks=await p.evaluate("(()=>{const e=document.getElementById('panel-viewport');return {height:e.clientHeight,count:Math.ceil((e.scrollHeight-e.clientHeight)/Math.max(24,e.clientHeight*.72))+2};})()");
      check(clicks.height>=40,'MENU reserves readable height for long notices');
      for(let i=0;i<clicks.count&&!await p.evaluate("document.getElementById('details-down').disabled");i++) {
        await touchAt(p,await p.evaluate("(()=>{const r=document.getElementById('details-down').getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()"));
      }
      check(await p.evaluate("document.getElementById('details-down').disabled"),'the physical down key reaches the last lines');
      await shot(p,'320x568-landscape-remote-roster-last');
      await p.evaluate("document.getElementById('close-details').click()");
      await waitFor(async()=>!(await p.snapshot()).status?.text?.includes('ZZZ'),{timeoutMs:5000});
    }
    assert.deepEqual(p.errors(),[]);await p.close();
  });
});

test('F5: Remote keeps CENTER through game loss and return; MENU can disconnect at all sizes and hands',browser,async t=>{
  await fixture(t,async f=>{
    const results=[];
    for(const size of shapes)for(const hand of ['right','left']) {
      f.view(remoteView);const p=await f.driver.openPhone(f.url,{...size,mode:'remote',name:'Ada'});await p.ready();
      await p.setSetting('hand',hand);
      for(const stick of ['off','on'])for(const buttons of ['one','two']) {
      await p.setSetting('stick',stick);await p.setSetting('buttons',buttons);await settle(p);const g=await p.evaluate(geometry),slot=await p.control('calibrate'),id=idOf(size)+'-remote-'+hand+'-'+stick+'-'+buttons;
      await shot(p,id+'-live');f.state(false);await waitFor(async()=>(await p.snapshot()).status?.code==='G2');await shot(p,id+'-game-gone');
      const gone=await p.control('calibrate');check(gone.label==='CENTER','CENTER stays on the face without a game');
      check(JSON.stringify(g)===JSON.stringify(await p.evaluate(geometry)),'game loss preserves all geometry');
      const ink=await p.evaluate(`(()=>{const e=document.querySelector('[data-remote-control="calibrate"]'),r=e.getBoundingClientRect(),c=document.createElement('canvas').getContext('2d'),s=getComputedStyle(e);c.font=s.font;return {fits:c.measureText(e.textContent).width<=e.clientWidth-6,width:c.measureText(e.textContent).width,available:e.clientWidth-6,font:s.font,hit:document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)===e,text:e.textContent}})()`);
      check(ink.fits&&ink.hit,'the CENTER label fits and the key is touchable: '+JSON.stringify({id,ink}));
      check(await p.evaluate("document.getElementById('status-motion').textContent!=='DISCONNECT'"),'the motion slot is never an exit key on Remote');
      f.state(true);await waitFor(async()=>(await p.snapshot()).status?.code!=='G2');await settle(p);check((await p.control('calibrate')).label==='CENTER','CENTER stays on the face when the game returns');
      check(JSON.stringify(g)===JSON.stringify(await p.evaluate(geometry)),'return preserves all geometry');await shot(p,id+'-game-returned');
      results.push({id,slot,gone,ink});
      }
      if(!beforeRoot) {
        // CENTER keeps its meaning if game presence changes during a press.
        const point=(await p.control('calibrate')).center;
        await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:992,x:point[0],y:point[1]}]});
        f.state(false);await waitFor(async()=>(await p.snapshot()).status?.code==='G2');await settle(p);await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settle(p);
        check((await p.snapshot()).connected,'host loss during a CENTER press cannot disconnect');
        const n=f.frames.length;
        await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:992,x:point[0],y:point[1]}]});
        f.state(true);await waitFor(async()=>(await p.snapshot()).status?.code!=='G2');await settle(p);await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settle(p);
        check((await p.snapshot()).connected,'host return during CENTER leaves the controller connected');
        check(f.frames.slice(n).filter(x=>x.type==='event'&&x.event==='remote-center').length===1,'CENTER sends once when the game returns before release');
      }
      f.state(false);await waitFor(async()=>(await p.snapshot()).status?.code==='G2');await settle(p);const n=f.frames.length;await p.tap('calibrate');
      check((await p.snapshot()).connected,'CENTER never leaves the game');
      await p.tap('options');await p.evaluate("document.getElementById('leave-room').click()");
      if(!beforeRoot)await waitFor(async()=>(await p.snapshot()).room===null);
      check(!f.frames.slice(n).some(x=>x.type==='event'&&x.event==='remote-center'),'local CENTER is not sent to an absent game');
      assert.deepEqual(p.errors(),[]);await p.close();
    }
    await record('remote-exit-results',results);
  });
});
