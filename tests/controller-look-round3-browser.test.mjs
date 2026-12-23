import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { WebSocketServer } from 'ws';
import QRCode from 'qrcode';
import { serveControllerAssets } from '../adapters/node-host.mjs';
import { joinURL } from '../src/protocol.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { STATUS_CODES, statusForError, statusForClose } from '../web/status.mjs';

const chrome = await findChrome(), before = !!process.env.CONTROLLER_PLUS_ROUND3_BEFORE;
const captures = process.env.CONTROLLER_PLUS_ROUND3_CAPTURE_DIR;
const port = Number(process.env.CONTROLLER_PLUS_ROUND3_PORT || 49635);
const browser = { skip: !chrome && 'Chrome unavailable', timeout: 300000 };
const sizes = [[320,568],[390,844],[430,932],[768,1024]];
const settle = p => p.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');
const modeView = mode => mode === 'remote' ? {id:'ready',kind:'remote',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}],instruments:{lcd:['ROUND 3','READY','SCORE 0']}} : {id:'ready',kind:'gamepad',completeControls:true,instruments:{lcd:['ROUND 3','READY','SCORE 0']}};
const manifest = [], measurements = [];
async function shot(p,id,extra={}) {
  await settle(p);
  if(captures){await p.screenshot(path.join(captures,id+'.png'));manifest.push({id,...extra});}
}
const geometry = `(()=>{const visible=e=>e?.getClientRects().length;return {turn:document.documentElement.dataset.turn||'0',scroll:[scrollX,scrollY],nodes:['#entry .entry-shell','#entry .entry-glass','#open-camera','#join-form','#turn','#play','#pad','#surface','#remote','.remote-top','.remote-lcd','.remote-deck','.remote-aim','#status-card .status-glass'].flatMap(id=>{const e=document.querySelector(id);return visible(e)?[{id,rect:e.getBoundingClientRect().toJSON()}]:[]}),controls:controllerPlusTest.controls().map(({id,rect})=>({id,rect}))}})()`;
async function fixture(t,run) {
  const server = http.createServer(async(req,res)=>{
    if(req.url==='/api/events')return res.writeHead(204).end();
    if(before){
      const u=new URL(req.url,'http://localhost'),f=u.pathname==='/join'?'web/controller.html':u.pathname.startsWith('/sdk/')?u.pathname.slice(5):'';
      if(/^(web|src)\/[a-z0-9.-]+$/.test(f))try{const body=await readFile(path.resolve('.qa-round3/before',f));return res.writeHead(200,{'Content-Type':f.endsWith('.html')?'text/html':f.endsWith('.css')?'text/css':'text/javascript'}).end(body);}catch{}
    }
    if(!await serveControllerAssets(req,res,{supportEmail:'help@example.com'}))res.writeHead(404).end();
  });
  await new Promise(r=>server.listen(port,'127.0.0.1',r));
  const wss=new WebSocketServer({server,path:'/ws'});let socket,hello,next='hold',mode='gamepad',helloCount=0;
  const send=f=>socket?.readyState===1&&socket.send(JSON.stringify({v:1,...f}));
  const state=host=>send({type:'state',tier:'standard',room:{id:'ROUND3',name:'Layout test',host,players:[{id:'p1',name:hello.name,connected:true}]},game:{}});
  const accept=(options={})=>{send({type:'welcome',role:'player',room:'ROUND3',playerId:'p1',resume:'test-seat-placeholder',...options});if(!options.waiting){send({type:'view',view:modeView(mode)});state(true);}};
  wss.on('connection',s=>{socket=s;s.on('message',(data,isBinary)=>{if(isBinary)return;let f;try{f=JSON.parse(data)}catch{return;}if(f.type==='hello'){hello=f;helloCount++;if(next==='ready')accept();else if(next==='waiting')accept({waiting:true});else if(next==='full'){send({type:'error',code:'room_full',message:'Full'});socket.close(1000,'Refused');}}if(f.type==='ping')send({type:'pong',at:f.at});});});
  t.after(async()=>{for(const s of wss.clients)s.terminate();await new Promise(r=>wss.close(r));server.closeAllConnections();await new Promise(r=>server.close(r));});
  if(captures)await mkdir(captures,{recursive:true});
  await withControllerTest({chromePath:chrome},driver=>run({driver,send,state,accept,get socket(){return socket},get helloCount(){return helloCount},mode(v){mode=v},next(v){next=v},url:joinURL(`http://127.0.0.1:${port}`,'ROUND3','test-join-placeholder')}));
}
async function tap(p,selector){const r=await p.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);await p.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{id:891,x:r.x+r.width/2,y:r.y+r.height/2}]});await p.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});}
async function submit(p,url){await p.evaluate(`(()=>{document.getElementById('join-link').value=${JSON.stringify(url)};document.getElementById('join-form').requestSubmit()})()`);}
async function code(p,c){await waitFor(async()=>(await p.snapshot()).status?.code===c,{message:'expected '+c});await settle(p);}
async function same(p,g,id){await waitFor(()=>p.evaluate("![...document.querySelectorAll('#entry button')].some(e=>e.matches(':active'))"));assert.deepEqual(await p.evaluate(geometry),g,id+': no controller or LCD moves');}
async function watchPaint(p){await p.evaluate(`(()=>{window.lcdWords=[];const original=CanvasRenderingContext2D.prototype.fillText;CanvasRenderingContext2D.prototype.fillText=function(word,...args){lcdWords.push(String(word));if(lcdWords.length>3000)lcdWords.splice(0,1500);return original.call(this,word,...args)}})()`);}
async function painted(p,mode,c){
  const phrase=STATUS_CODES[c][0].toUpperCase().split(/\s+/).slice(0,2).join(' ');
  if(mode==='remote'){assert.match(await p.evaluate("document.getElementById('status-code').textContent"),new RegExp(c));assert.ok((await p.evaluate("document.getElementById('status-text').textContent")).toUpperCase().includes(phrase));return;}
  await waitFor(()=>p.evaluate(`lcdWords.some(w=>w.startsWith(${JSON.stringify(c)}))&&lcdWords.join(' ').includes(${JSON.stringify(phrase)})`),{message:mode+' paints '+c+' and its state text'});
}
const finals=[['room_full','J5'],['approval_refused','J7'],['room_closed','J4'],['room_expired','J4'],['unauthorized','S3'],['kicked','J2'],['pairing_revoked','J3'],['resumed_elsewhere','J6'],['computer_offline','N5'],['secure_phone_required','D6'],['app_update_required','V1']];

test('every phone connection state uses its LCD and preserves controller geometry at eight screen shapes',browser,async t=>{
  await fixture(t,async f=>{
    for(const [width,height]of sizes)for(const orientation of ['portrait','landscape']){
      const base=`${width}x${height}-${orientation}`;
      f.next('hold');
      const entry=await f.driver.openPhone(f.url.split('#')[0],{width,height,orientation,name:'Ada'});
      await waitFor(()=>entry.evaluate('!!window.controllerPlusTest'));
      await shot(entry,base+'-scan');
      const entryGeometry=await entry.evaluate(geometry);
      if(!before){
        await entry.evaluate("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:undefined})");await tap(entry,'#open-camera');await code(entry,'S4');await same(entry,entryGeometry,base+'/camera-unavailable');await shot(entry,base+'-camera-unavailable');
        await entry.evaluate("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{throw Object.assign(new Error('denied'),{name:'NotAllowedError'})}}})");await tap(entry,'#open-camera');await code(entry,'S1');await same(entry,entryGeometry,base+'/camera-denied');await shot(entry,base+'-camera-denied');
      }
      await submit(entry,'not a join link');
      if(!before){await code(entry,'S2');await same(entry,entryGeometry,base+'/invalid-link');}
      await shot(entry,base+'-wrong-link');
      const n=f.helloCount;await submit(entry,f.url);await waitFor(()=>f.helloCount>n);
      if(!before){await code(entry,'N6');await same(entry,entryGeometry,base+'/joining');}
      await shot(entry,base+'-joining');
      if(!before){f.socket.terminate();await code(entry,'N2');await same(entry,entryGeometry,base+'/server-unreachable');await shot(entry,base+'-server-unreachable');const n=f.helloCount;await submit(entry,f.url);await waitFor(()=>f.helloCount>n);}
      f.send({type:'error',code:'approval_required',pairingCode:'AB12 CD34',message:'Waiting'});
      if(!before){await code(entry,'J1');assert.match(await entry.evaluate("document.getElementById('join-message').textContent"),/Code: AB12 CD34/);await same(entry,entryGeometry,base+'/approval');assert.doesNotMatch((await entry.diagnostics()).report,/AB12 CD34/);}
      await shot(entry,base+'-approval');
      f.accept({pairingCode:'AB12 CD34',waiting:true});
      f.send({type:'view',view:{id:'approval',kind:'waiting',title:'Approval',text:'Waiting for the computer.',notice:{code:'J1',text:'Waiting for approval.',level:'info'}}});
      if(!before){await code(entry,'J1');await same(entry,entryGeometry,base+'/welcome-approval');}
      await shot(entry,base+'-welcome-approval');
      if(!before){
        f.send({type:'view',view:modeView('gamepad')});await waitFor(async()=>(await entry.snapshot()).viewKind==='gamepad');assert.notEqual((await entry.snapshot()).status?.code,'J1','approval clears when the controller arrives');assert.doesNotMatch((await entry.diagnostics()).report,/AB12 CD34/);
      }
      await entry.close();f.next('full');
      const refused=await f.driver.openPhone(f.url,{width,height,orientation,name:'Ada'});await waitFor(()=>refused.evaluate('!!window.controllerPlusTest'));
      if(!before){await code(refused,'J5');await refused.evaluate("window.dispatchEvent(new Event('online'))");assert.equal((await refused.snapshot()).status.code,'J5');await same(refused,entryGeometry,base+'/full');}
      await shot(refused,base+'-full-before-join');await refused.close();

      for(const mode of ['gamepad','remote','wheel','flight']){
        if(before && !(width===390))continue;
        f.mode(mode);f.next('ready');
        const p=await f.driver.openPhone(f.url,{width,height,orientation,mode,name:'WWWWMMMMWWWWMMMMWWWWMMMM'});await p.ready();await settle(p);await watchPaint(p);
        const id=base+'-'+mode,g=await p.evaluate(geometry);
        await shot(p,id+'-ready');
        if(!before){
          await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'))})()");await code(p,'N1');await same(p,g,id+'/offline');await painted(p,mode,'N1');await shot(p,id+'-offline');
          await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'))})()");
          await p.evaluate("import('/sdk/src/client.mjs').then(({Session})=>{const emit=Session.prototype.emit;Session.prototype.emit=function(event,value){if(event==='connection'&&window.worstPing)this.slowPingReplies=2;if(event==='connection'&&window.worstPing)value={...value,roundTripMs:9999,pingLabel:'9999 ms',label:'Developer server · Mobile data'};return emit.call(this,event,value)};window.worstPing=true})");
          f.state(true);await code(p,'N4');await same(p,g,id+'/slow');await painted(p,mode,'N4');await shot(p,id+'-slow-9999ms');await p.evaluate('window.worstPing=false');f.state(true);
        }
        f.next('hold');f.socket.terminate();
        if(!before){await code(p,'N3');await same(p,g,id+'/reconnecting');await painted(p,mode,'N3');if(mode!=='remote')assert.ok(await p.evaluate("lcdWords.some(w=>/RECONNECTING/i.test(w))"),'the reconnect word is on the first LCD page');}
        await shot(p,id+'-reconnecting');
        f.next('ready');await waitFor(async()=>(await p.snapshot()).connected);
        f.state(false);
        if(!before){await code(p,'G2');await same(p,g,id+'/game-gone');await painted(p,mode,'G2');}
        else await code(p,'N6');
        await shot(p,id+'-game-gone');f.state(true);
        if(!before)await waitFor(async()=>(await p.snapshot()).status?.code!=='G2');
        for(const [error,c]of finals){
          if(before && !['room_full','room_closed'].includes(error))continue;
          f.send({type:'error',code:error,message:'Protocol refusal'});f.socket.close(1000,'Refused');
          if(!before){await code(p,c);await same(p,g,id+'/'+error);await painted(p,mode,c);const count=f.helloCount;await p.evaluate("window.dispatchEvent(new Event('online'))");assert.equal((await p.snapshot()).status.code,c);assert.equal(f.helloCount,count);assert.equal(await p.evaluate("sessionStorage.getItem('tap-last-join')"),null);}
          await shot(p,id+'-'+error);
          if(!before){
            if(mode==='remote'){
              await p.tap('options');await p.evaluate("document.getElementById('leave-room').click()");
            }else await p.tap('menu.select');
            await waitFor(()=>p.evaluate("!document.getElementById('entry').hidden"));
            assert.equal(await p.evaluate("localStorage.getItem('tap-player-name')"),'WWWWMMMMWWWWMMMMWWWWMMMM');
            assert.match(await p.evaluate("document.getElementById('join-message').textContent"),/Disconnected/);
            if(error==='room_full')await shot(p,id+'-left');
          }
          f.next('ready');await submit(p,f.url);await p.ready();await settle(p);
        }
        // A welcome without a view must wait, even after successful relay pings.
        if(!before){f.next('waiting');await submit(p,f.url);await code(p,'G1');await same(p,g,id+'/waiting-controller');await painted(p,mode,'G1');await shot(p,id+'-waiting-controller');}
        measurements.push({id,geometry:g});assert.deepEqual(p.errors(),[]);await p.close();
      }
    }
  });
  if(captures){await writeFile(path.join(captures,'manifest.json'),JSON.stringify(manifest,null,2));await writeFile(path.join(captures,'geometry.json'),JSON.stringify(measurements,null,2));}
});

test('scan keys preserve camera help, scrolling, name storage and pasted joins',browser,async t=>{
  if(before)return;
  await fixture(t,async f=>{
    f.next('hold');const p=await f.driver.openPhone(f.url.split('#')[0],{width:320,height:568,name:'Ada'});await waitFor(()=>p.evaluate('!!window.controllerPlusTest'));
    let g=await p.evaluate(geometry);
    await p.evaluate("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:undefined})");
    await tap(p,'#open-camera');await code(p,'S4');await same(p,g,'camera unavailable');
    assert.match(await p.evaluate("document.getElementById('camera-note').textContent"),/phone.*camera|paste/i);
    await p.rotate('landscape');await settle(p);g=await p.evaluate(geometry);
    await tap(p,'#entry-down');assert.ok(await p.evaluate("document.getElementById('entry-viewport').scrollTop>0"));
    await p.evaluate("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{throw Object.assign(new Error('denied'),{name:'NotAllowedError'})}}})");
    await tap(p,'#open-camera');await code(p,'S1');await same(p,g,'camera denied');
    await p.evaluate("(()=>{document.getElementById('player-name').value='Bora';document.getElementById('player-name').dispatchEvent(new Event('change'))})()");
    f.next('ready');await submit(p,f.url);await p.ready();assert.equal(await p.evaluate("localStorage.getItem('tap-player-name')"),'Bora');
    await p.evaluate("document.getElementById('leave-room').click()");await waitFor(()=>p.evaluate("!document.getElementById('entry').hidden"));
    await p.send('Page.reload');await waitFor(()=>p.evaluate('!!window.controllerPlusTest'));assert.equal((await p.snapshot()).room,null);assert.equal(await p.evaluate("document.getElementById('player-name').value"),'Bora');
    // Decode an actual QR from a synthetic camera stream through the existing video/jsQR path.
    await p.evaluate("Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{throw Object.assign(new Error('denied'),{name:'NotAllowedError'})}}})");await tap(p,'#open-camera');await code(p,'S1');
    const qr=QRCode.create(f.url,{errorCorrectionLevel:'M'}),pixels={size:qr.modules.size,data:Array.from(qr.modules.data)};
    await p.evaluate(`(()=>{const qr=${JSON.stringify(pixels)},c=document.createElement('canvas');c.width=c.height=(qr.size+8)*6;const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);window.scannerCanvas=c;window.scannerQR=qr;Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getUserMedia:async()=>{const stream=window.scannerStream=c.captureStream(10),timer=setInterval(()=>{if(stream.getTracks().every(t=>t.readyState==='ended'))return clearInterval(timer);x.fillStyle='#fff';x.fillRect(0,0,1,1)},50);return stream}}})})()`);
    await tap(p,'#open-camera');await waitFor(()=>p.evaluate("!document.getElementById('camera-area').hidden"));
    assert.equal(await p.evaluate("document.getElementById('open-camera').textContent"),'STOP');assert.ok(!['S1','S4'].includes((await p.snapshot()).status?.code),'a running camera clears its earlier camera failure');await shot(p,'camera-open-blank');
    await tap(p,'#open-camera');await waitFor(()=>p.evaluate("document.getElementById('camera-area').hidden"));assert.ok(await p.evaluate("scannerStream.getTracks().every(t=>t.readyState==='ended')"));
    await p.evaluate("(()=>{const x=scannerCanvas.getContext('2d');x.fillStyle='#000';for(let y=0;y<scannerQR.size;y++)for(let xx=0;xx<scannerQR.size;xx++)if(scannerQR.data[y*scannerQR.size+xx])x.fillRect((xx+4)*6,(y+4)*6,6,6)})()");
    await tap(p,'#open-camera');await waitFor(async()=>(await p.snapshot()).connected,{message:'the actual QR decoder must join from the synthetic camera stream'});await p.ready();assert.equal(await p.evaluate("localStorage.getItem('tap-player-name')"),'Bora');assert.ok(await p.evaluate("scannerStream.getTracks().every(t=>t.readyState==='ended')"));
    assert.deepEqual(p.errors(),[]);
  });
});

test('the shared table covers every browser code with one meaning and maps terminal close reasons',async()=>{
  const text=await readFile(new URL('../docs/status-codes.md',import.meta.url),'utf8');
  for(const code of Object.keys(STATUS_CODES))assert.equal((text.match(new RegExp('\\*\\*'+code+'\\*\\* \\|','g'))||[]).length,1,code+' appears exactly once');
  for(const [error,c]of finals)assert.equal(statusForError(error),c);
  assert.match(STATUS_CODES.N6[0],/Connecting/);assert.match(STATUS_CODES.G2[0],/Game not responding/);
  assert.equal(statusForClose(4003,'Removed'),'J2');assert.equal(statusForClose(4003,'Session ended'),'J4');assert.equal(statusForClose(4003),'S3');assert.equal(statusForClose(4004),'J4');assert.equal(statusForClose(4005),'J6');
});

test('every notice word and the full DISCONNECT ink fit their measured LCD and label boxes',browser,async t=>{
  if(before)return;
  await fixture(t,async f=>{
    const p=await f.driver.openPhone(f.url.split('#')[0],{name:'Ada'});await waitFor(()=>p.evaluate('!!window.controllerPlusTest'));await settle(p);
    const result=await p.evaluate(`(async()=>{
      const {lcdNoticePages,paintLCDNotice}=await import('/sdk/web/lcd-text.mjs');
      const {STATUS_CODES}=await import('/sdk/web/status.mjs');
      const {padLayout,screenFit,padDisconnectLabelBox}=await import('/sdk/web/gamepad-layout.mjs');
      const {surfaceLayout}=await import('/sdk/web/surface-layout.mjs');
      const {paintControls,PAD_THEMES}=await import('/sdk/web/gamepad-paint.mjs');
      const {NEUTRAL,CLASSIC_LABELS}=await import('/sdk/src/controls.mjs');
      const c=document.createElement('canvas'),ctx=c.getContext('2d'),failures=[];let pages=0,labels=0;
      for(const [width,height]of [[320,568],[390,844],[430,932],[768,1024]])for(const [w,h]of [[width,height],[height,width]]){
        for(const mode of ['classic','full','wheel','flight']){
          const l=['classic','full'].includes(mode)?padLayout({complete:mode==='full',screen:screenFit(w,h)}):surfaceLayout(w,h,{},mode);
          const box=l.lcd?{x:l.lcd[0]+12,y:l.lcd[1]+12,w:l.lcd[2]-24,h:l.lcd[3]-24}:l.glass;
          const size=mode==='full'?11:mode==='classic'?13:Math.min(14,box.h*.17);
          for(const [code,[text,action]]of Object.entries(STATUS_CODES)){
            const hint=code+' · '+text+' '+action;
            let info=paintLCDNotice(ctx,box,'#000',{hint,code},size);
            if(info.lines.join('').replace(/\\s/g,'')!==(text+' '+action).toUpperCase().replace(/\\s/g,''))failures.push(mode+'/'+code+': lost words');
            for(let page=0;page<info.pages;page++){
              const original=ctx.fillText;ctx.fillText=function(word,x,y){const m=this.measureText(word),left=x-m.actualBoundingBoxLeft,right=x+m.actualBoundingBoxRight,top=y-m.actualBoundingBoxAscent,bottom=y+m.actualBoundingBoxDescent;
                if(left<box.x||right>box.x+box.w||top<box.y||bottom>box.y+box.h)failures.push(mode+'/'+code+': ink outside glass '+word);
                return original.call(this,word,x,y);
              };
              paintLCDNotice(ctx,box,'#000',{hint,code,hintPage:page},size);ctx.fillText=original;pages++;
            }
          }
          if(l.select&&l.lcd){
            const label=padDisconnectLabelBox(l),original=ctx.fillText;ctx.fillText=function(word,x,y){if(word==='DISCONNECT'){
              const m=this.measureText(word),tr=this.getTransform();const points=[[x-m.actualBoundingBoxLeft,y-m.actualBoundingBoxAscent],[x+m.actualBoundingBoxRight,y+m.actualBoundingBoxDescent]].map(([px,py])=>new DOMPoint(px,py).matrixTransform(tr));
              if(points.some(p=>p.x<label[0]||p.y<label[1]||p.x>label[0]+label[2]||p.y>label[1]+label[3]))failures.push('DISCONNECT ink outside label box');labels++;
            }return original.call(this,word,x,y)};
            paintControls(ctx,l,PAD_THEMES.classic,NEUTRAL(),CLASSIC_LABELS,false,{hostMissing:true});ctx.fillText=original;
          }
        }
      }
      return {pages,labels,failures};
    })()`);
    // One flat print of DISCONNECT per layout (16): the name is no longer embossed, which drew a white copy under it.
    assert.deepEqual(result.failures,[]);assert.ok(result.pages>1000);assert.equal(result.labels,16);
    if(captures)await writeFile(path.join(captures,'lcd-ink.json'),JSON.stringify(result,null,2));
  });
});

test('the first-join name LCD fits every screen and keeps Play and Skip reachable',browser,async t=>{
  if(before)return;
  await fixture(t,async f=>{
    f.next('ready');
    for(const [width,height]of sizes)for(const orientation of ['portrait','landscape']){
      const p=await f.driver.openPhone(f.url,{width,height,orientation,askName:true});await waitFor(()=>p.evaluate("document.getElementById('name-prompt').open"));await settle(p);
      // The settings consent dialog (0.24.0) reuses the .name-lcd look, so ask for the name prompt's own LCD.
      const fit=await p.evaluate(`(()=>{const d=document.getElementById('name-prompt'),r=d.getBoundingClientRect(),lcd=d.querySelector('.name-lcd').getBoundingClientRect();return {bounds:r.x>=0&&r.y>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,scroll:d.scrollHeight<=d.clientHeight,keys:['name-play','name-skip','join-name'].map(id=>{const e=document.getElementById(id),b=e.getBoundingClientRect();return {id,w:b.width,h:b.height,inside:b.left>=r.left&&b.right<=r.right&&b.top>=r.top&&b.bottom<=r.bottom}}),title:(()=>{const r=document.getElementById('name-title').getBoundingClientRect();return r.left>=lcd.left&&r.right<=lcd.right&&r.bottom<=lcd.bottom})()}})()`);
      assert.ok(fit.bounds&&fit.scroll&&fit.title);for(const k of fit.keys)assert.ok(k.inside&&k.w>=44&&k.h>=44);
      await shot(p,`${width}x${height}-${orientation}-name-prompt`);
      await tap(p,'#name-skip');await p.ready();assert.equal(await p.evaluate("localStorage.getItem('tap-player-name')"),'Player');assert.deepEqual(p.errors(),[]);await p.close();
    }
  });
});

test('approval, waiting words and unsupported controllers survive pings and network recovery',browser,async t=>{
  if(before)return;
  await fixture(t,async f=>{
    f.next('hold');const p=await f.driver.openPhone(f.url,{name:'Ada'});await waitFor(()=>p.evaluate('!!window.controllerPlusTest'));await waitFor(()=>f.helloCount>0);
    f.accept({pairingCode:'AB12 CD34',waiting:true});f.send({type:'view',view:{id:'approval',kind:'waiting',text:'Wait for the computer.'}});await code(p,'J1');
    const bounce=async()=>{await p.evaluate("(()=>{Object.defineProperty(navigator,'onLine',{configurable:true,value:false});window.dispatchEvent(new Event('offline'));Object.defineProperty(navigator,'onLine',{configurable:true,value:true});window.dispatchEvent(new Event('online'))})()");f.state(true);await settle(p);};
    await bounce();await code(p,'J1');assert.match(await p.evaluate("document.getElementById('join-message').textContent"),/Code: AB12 CD34/);
    f.send({type:'view',view:modeView('gamepad')});await p.ready();assert.notEqual((await p.snapshot()).status?.code,'J1');
    f.send({type:'view',view:{id:'waiting',kind:'waiting',title:'Next round',text:'Wait for the score to appear.'}});await code(p,'G1');await bounce();await code(p,'G1');assert.match((await p.snapshot()).status.text,/Wait for the score to appear/);
    f.send({type:'view',view:{id:'unsupported',kind:'future-controller'}});await code(p,'V3');await bounce();await code(p,'V3');
    f.send({type:'view',view:modeView('gamepad')});await waitFor(async()=>(await p.snapshot()).viewKind==='gamepad');assert.notEqual((await p.snapshot()).status?.code,'V3');assert.deepEqual(p.errors(),[]);
    await p.evaluate("document.getElementById('leave-room').click()");await bounce();assert.equal((await p.snapshot()).status?.code||'', '');
  });
});

test('changing ping values never restart a network notice before it can be read',browser,async t=>{
  if(before)return;
  await fixture(t,async f=>{
    for(const mode of ['gamepad','wheel','flight','remote']){
      f.mode(mode);f.next('ready');const p=await f.driver.openPhone(f.url,{width:390,height:844,mode,name:'Ada'});await p.ready();await settle(p);await watchPaint(p);
      await p.evaluate("import('/sdk/src/client.mjs').then(({Session})=>{let n=1234;const emit=Session.prototype.emit;Session.prototype.emit=function(event,value){if(event==='connection')this.slowPingReplies=2;if(event==='connection')value={...value,roundTripMs:n,pingLabel:(n++)+' ms'};return emit.call(this,event,value)}})");
      f.state(true);await code(p,'N4');
      const timer=setInterval(()=>f.state(true),180);
      try {
        if(mode==='remote'){
          await p.evaluate("document.getElementById('open-details').click()");await settle(p);
          if(await p.evaluate("(()=>{const e=document.getElementById('panel-viewport');return e.scrollHeight>e.clientHeight+2})()")){
            await tap(p,'#details-down');await waitFor(()=>p.evaluate("document.getElementById('panel-viewport').scrollTop>0"));
          }
          const top=await p.evaluate("document.getElementById('panel-viewport').scrollTop");f.state(true);await settle(p);assert.equal(await p.evaluate("document.getElementById('panel-viewport').scrollTop"),top,'ping changes keep MENU\'s LCD scroll position');
        }else await waitFor(()=>p.evaluate("lcdWords.some(w=>/^N4  2\\//.test(w))"),{timeoutMs:5000,message:mode+': page two must appear despite a new ping every 180 ms'});
      }finally{clearInterval(timer);}
      assert.deepEqual(p.errors(),[]);await p.close();
    }
  });
});
