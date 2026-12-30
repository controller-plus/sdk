import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {mkdir,writeFile} from 'node:fs/promises';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest,waitFor} from '../testing/index.mjs';
import {surface,column,lcd,keys,trackpad,keyboard} from '../src/surface.mjs';

const port=Number(process.env.LCD_TEST_PORT||49471);
const screen=(type)=>surface({id:type==='deck'?'deck/media/p1':'desktop/'+type,root:column([
 lcd({size:80,title:type==='deck'?'Streaming deck':type,text:type==='deck'?'Scenes':'Ready'}),
 type==='trackpad'?trackpad({event:'pointer'}):type==='keyboard'?keyboard({charset:'text',language:'en'}):keys([
  {id:'live',icon:'camera',label:'Go live',color:'#ef4444',fill:true,event:'live'},
  {id:'mic',icon:'mic-off',label:'Mute mic',color:'#a855f7',fill:true,event:'mic'},
  {id:'pause',icon:'pause',label:'Pause music',color:'#22b46b',fill:true,event:'pause'},
  {id:'scene',icon:'play',label:'Game scene',color:'#3b82f6',fill:true,event:'scene'},
  {id:'volume',icon:'volume-up',label:'Volume up',color:'#ff8a3d',fill:true,event:'vol'},
  {id:'empty',label:'',disabled:true},
 ],{shape:'screen',columns:3}),
])});
const settle=p=>p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
const key=async(p,key)=>{await p.send('Input.dispatchKeyEvent',{type:'keyDown',key});await p.send('Input.dispatchKeyEvent',{type:'keyUp',key});await settle(p);};
const selected=p=>p.evaluate(`document.querySelector('.menu-spoken [aria-pressed="true"],.remote-menu-row[aria-pressed="true"]')?.textContent`);

test('each MENU opens the numbered list, wraps, changes by touch, and returns to the same view', {timeout:180000},async t=>{
 const server=http.createServer(async(req,res)=>{if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
 await new Promise(r=>server.listen(port,'127.0.0.1',r));
 const host=new ControllerHost({server,origin:`http://127.0.0.1:${port}`});
 t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
 const captures=process.env.LCD_CAPTURES;if(captures)await mkdir(captures,{recursive:true});
 await withControllerTest({tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  for(const [shape,width,height] of [['small',667,375],['large',956,440],['tablet',1376,1032]]) {
   const p=await driver.openPhone(host.credentials().joinURL,{width,height,orientation:'landscape',name:'QA'});const seat=await p.ready();
   await p.send('Network.setBlockedURLs',{urls:['*://controller.plus/*','*://*.controller.plus/*']});
   await p.setSetting('button-sound','off');
   for(const entry of ['classic','full','wheel','flight','remote','trackpad','keyboard','deck']) {
    const isSurface=['trackpad','keyboard','deck'].includes(entry);
    host.setView(seat.playerId,isSurface?screen(entry):{kind:'gamepad',id:'list-'+entry,modes:[['classic','full'].includes(entry)?'gamepad':entry],completeControls:entry==='full',hint:'Ready'});
    await waitFor(async()=>{const s=await p.snapshot();return s.view?.id==='list-'+entry||s.view?.surface?.id===(entry==='deck'?'deck/media/p1':'desktop/'+entry);});
    await p.setSetting('mode',isSurface||['classic','full'].includes(entry)?'gamepad':entry);
    if(['classic','full'].includes(entry))await p.setSetting('layout',entry);
    await settle(p);
    const before=await p.snapshot();
    await p.evaluate("window.savedControllerNode=document.querySelector('#drawn canvas,#remote .remote-shell,#pad canvas,#surface')");
    if(captures&&entry==='deck')await p.screenshot(`${captures}/${shape}-deck-after.png`);
    await p.tap('options');await waitFor(()=>p.evaluate("document.getElementById('options').open"));await settle(p);
    // The first page: the ways out and in, the shape the cursor starts on, and four lists.
    assert.match(await selected(p),/^3[ .]+mode/i);
    const words=await p.evaluate("Array.from(document.querySelectorAll('.menu-spoken button,.remote-menu-row')).map(e=>e.textContent)");
    assert.equal(words.length,7);assert.equal(words.filter(v=>/help and more/i.test(v)).length,1);
    for(let i=0;i<3;i++)await key(p,'ArrowUp');assert.match(await selected(p),/^7[ .]/);
    await key(p,'ArrowDown');assert.match(await selected(p),/^1[ .]/);
    for(let i=0;i<2;i++)await key(p,'ArrowDown');assert.match(await selected(p),/^3[ .]/);
    if(shape==='small' && entry==='classic') {
      const point=await p.evaluate(`(async()=>{const {screenFit,padLayout}=await import('/sdk/web/gamepad-layout.mjs');const {consoleRows}=await import('/sdk/web/console-menu.mjs');const e=document.getElementById('console-pad'),b=e.getBoundingClientRect(),l=padLayout({console:true,screen:screenFit(e.clientWidth,e.clientHeight)}),g=consoleRows(l,Array.from({length:7},()=>({})),2);const row=g.items.find(i=>i.index===2);return [b.x+(g.g.x+g.g.w*.8)*l.screen.scale,b.y+(row.y+row.h/2)*l.screen.scale,b.x+(g.g.x+g.g.w*.2)*l.screen.scale]})()`);
      const tap=async x=>{await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y:point[1],id:991}]});await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await settle(p);};
      await tap(point[0]);assert.equal((await p.snapshot()).mode,'wheel');
      await tap(point[2]);assert.equal((await p.snapshot()).mode,'gamepad');
    }
    if(captures)await p.screenshot(`${captures}/${shape}-${entry}-menu-landscape.png`);
    await p.rotate('portrait');await settle(p);
    if(captures)await p.screenshot(`${captures}/${shape}-${entry}-menu-portrait.png`);
    await key(p,'Escape');await p.rotate('landscape');await settle(p);assert.equal(await p.evaluate("document.getElementById('options').open"),false);
    const after=await p.snapshot();assert.equal(after.mode,before.mode);assert.deepEqual(after.view,before.view);
    assert.equal(after.playerId,before.playerId);
   }
   assert.deepEqual(p.errors(),[]);await p.close();
  }
 });
});

test('the scanner reads a real QR fixture and names it before joining', {timeout:30000},async t=>{
 const {default:QRCode}=await import('qrcode');let png;
 const server=http.createServer(async(req,res)=>{if(req.url==='/code.png'){res.writeHead(200,{'content-type':'image/png'}).end(png);return;}if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
 await new Promise(r=>server.listen(port,'127.0.0.1',r));
 const host=new ControllerHost({server,origin:`http://127.0.0.1:${port}`,game:{id:'voyager',name:'VOYAGER',controls:{}}});
 const code=host.credentials().joinURL;png=await QRCode.toBuffer(code,{width:640,margin:4});
 t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
 await withControllerTest({tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const p=await driver.openPhone(`http://127.0.0.1:${port}/sdk/web/controller.html`,{width:667,height:375,orientation:'landscape',name:'QA'});
  await p.evaluate(`(async()=>{const c=document.createElement('canvas');c.width=c.height=640;const image=new Image();image.src='/code.png';await image.decode();const ctx=c.getContext('2d');let stream;const draw=()=>{ctx.drawImage(image,0,0);requestAnimationFrame(draw)};draw();Object.defineProperty(navigator.mediaDevices,'getUserMedia',{value:async()=>stream=c.captureStream(12)});return true})()`);
  assert.equal(host.players.size,0);
  assert.equal(await p.evaluate("document.getElementById('open-camera').textContent"),'SCAN QR');
  const keys=await p.evaluate("['open-camera','enter-code-key','entry-help'].map(id=>{const r=document.getElementById(id).getBoundingClientRect();return {id,visible:r.top>=0&&r.bottom<=innerHeight&&r.width>=44&&r.height>=44}})");
  assert.ok(keys.every(k=>k.visible),JSON.stringify(keys));
  await p.evaluate("(()=>{document.getElementById('open-camera').click();return true})()");
  await waitFor(()=>p.evaluate("document.getElementById('entry-title').textContent==='VOYAGER'"));
  if(process.env.LCD_CAPTURES)await p.screenshot(`${process.env.LCD_CAPTURES}/recognized-code.png`);
  const player=await p.ready();assert.ok(player.playerId);assert.equal(host.players.size,1);
  assert.deepEqual(p.errors(),[]);await p.close();
 });
});

test("switching to Enter code while camera permission is pending releases the late stream", async (t) => {
  const server = http.createServer(async (req, res) => {
    if (!await serveControllerAssets(req, res)) res.writeHead(404).end();
  });
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => { server.closeAllConnections(); return new Promise(resolve => server.close(resolve)); });
  await withControllerTest({}, async driver => {
    const p = await driver.openPhone(`http://127.0.0.1:${server.address().port}/join`, {width:390,height:844});
    await p.evaluate(`(() => {
      window.tracksStopped = 0;
      navigator.mediaDevices.getUserMedia = () => new Promise(resolve => { window.grantCamera = () =>
        resolve({getTracks: () => [{stop() { window.tracksStopped++; }}]}); });
      document.querySelector('#open-camera').click();
      document.querySelector('#enter-code-key').click();
      window.grantCamera();
      return true;
    })()`);
    await waitFor(() => p.evaluate("window.tracksStopped === 1"));
    assert.equal(await p.evaluate("document.querySelector('#entry').classList.contains('entering-code') && document.querySelector('#camera-area').hidden"), true);
    assert.deepEqual(p.errors(), []);
    await p.close();
  });
});

test('the menu hint draws its two arrows a thin space apart, on the glass and on the upright Remote',{timeout:60000},async t=>{
 // Touching, ◀ and ▶ read as one diamond. On the glass (3x) each pair is two runs of ink with glass
 // between them; on the upright Remote the first of each pair keeps HINT_ARROW_GAP of its size.
 const server=http.createServer(async(req,res)=>{if(req.url==='/fixture'){res.writeHead(200,{'content-type':'text/html'}).end('<!doctype html><link rel="stylesheet" href="/sdk/web/gamepad.css"><link rel="stylesheet" href="/sdk/web/remote.css"><body style="margin:0"><div id="menu" style="position:fixed;inset:0"></div>');return;}if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
 await new Promise(r=>server.listen(port,'127.0.0.1',r));t.after(()=>{server.closeAllConnections();return new Promise(r=>server.close(r));});
 await withControllerTest({timeoutMs:50000},async driver=>{
  const p=await driver.openPage(`http://127.0.0.1:${port}/fixture`);
  const result=await p.evaluate(`(async()=>{
   const {paintHintLine,createConsoleMenu,HINT_ARROW_GAP}=await import('/sdk/web/console-menu.mjs'),mix=await import('/sdk/web/look-mix.mjs');
   await document.fonts.load('400 13px Pixel');
   const glass={},size=13,scale=3;
   for(const finish of ['classic','neon'])for(const words of ['▲▼','◀▶']){
    const t=mix.mixTheme(mix.matchedLook(finish)),c=document.createElement('canvas');c.width=120*scale;c.height=30*scale;
    const ctx=c.getContext('2d');ctx.scale(scale,scale);ctx.fillStyle=t.lcd;ctx.fillRect(0,0,120,30);paintHintLine(ctx,t,[{words}],60,15,size,110);
    const d=ctx.getImageData(0,0,c.width,c.height).data,ink=[];
    for(let x=0;x<c.width;x++){let on=false;for(let y=0;y<c.height&&!on;y++){const i=(y*c.width+x)*4;on=Math.abs(d[i]-d[0])+Math.abs(d[i+1]-d[1])+Math.abs(d[i+2]-d[2])>150;}ink.push(on);}
    const runs=[];ink.forEach((on,x)=>{if(on&&!ink[x-1])runs.push([x,x]);if(on)runs.at(-1)[1]=x;});
    glass[finish+' '+words]={runs:runs.length,gap:runs.length===2?runs[1][0]-runs[0][1]-1:0};
   }
   const element=document.getElementById('menu'),t=mix.mixTheme(mix.matchedLook('classic'));
   createConsoleMenu({element,rows:()=>[{title:'Finish',value:'Classic',change(){}}],onClose(){},remote:true,theme:()=>t,animation:()=>false});
   await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
   const groups=[...element.querySelectorAll('.remote-menu-hint .menu-hint-group')].map(g=>g.textContent);
   const remote=[...element.querySelectorAll('.remote-menu-hint .menu-hint-arrow')].map(a=>{const next=a.nextSibling,r=document.createRange();r.setStart(next,0);r.setEnd(next,1);
    return {pair:a.textContent+next.textContent[0],gap:(r.getBoundingClientRect().left-a.getBoundingClientRect().right)/parseFloat(getComputedStyle(a).fontSize)};});
   return {glass,groups,remote,HINT_ARROW_GAP};
  })()`);
  for(const [name,{runs,gap}] of Object.entries(result.glass)){assert.equal(runs,2,name+': one shape');assert.ok(gap>=3,name+': '+gap+' device pixels apart');}
  assert.deepEqual(result.groups,['▲▼ MOVE','◀▶ CHANGE','OK','BACK']);
  assert.deepEqual(result.remote.map(a=>a.pair),['▲▼','◀▶']);
  for(const a of result.remote)assert.ok(Math.abs(a.gap-result.HINT_ARROW_GAP)<.02,a.pair+' '+a.gap);
  await p.close();
 });
});
