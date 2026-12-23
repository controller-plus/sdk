import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { withControllerTest, waitFor } from '../testing/index.mjs';
import { surface, row, column, lcd, keys, canvas } from '../src/surface.mjs';
import { decodeInput } from '../src/wire.mjs';

// Regression tests from the 0.3.0 browser review. Chrome runs sequentially.
const root=process.env.CONTROLLER_PLUS_TEST_TMP;
const settle=p=>p.evaluate('new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r(true))))');
async function fixture(t,run){
  const server=http.createServer(async(req,res)=>{if(!await serveControllerAssets(req,res))res.writeHead(404).end();});
  await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const host=new ControllerHost({server,origin:`http://127.0.0.1:${server.address().port}`}),events=[];
  host.on('event',e=>events.push(e));
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});
  await withControllerTest({tmpRoot:root},async driver=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada',orientation:'landscape'});
    const seat=await phone.ready();
    const show=async value=>{host.setView(seat.playerId,value);await waitFor(async()=>JSON.stringify((await phone.snapshot()).view)===JSON.stringify(host.players.get(seat.playerId).view));await settle(phone);};
    await run({phone,host,seat,events,show,driver});
  });
}

test('R1: opening settings must finish an active drawing stroke',{timeout:15000},async t=>fixture(t,async({phone,events,show})=>{
  await show(surface({id:'draw',root:row([lcd({id:'screen',size:240,text:'Draw'}),canvas({id:'paper',event:'ink'})])}));
  const paper=(await phone.controls()).find(c=>c.id==='paper');
  const point={x:paper.center[0],y:paper.center[1],id:21};
  await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  await phone.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{...point,x:point.x+25}]});
  await phone.evaluate(`document.getElementById('settings-button').click()`);
  await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  await phone.evaluate(`document.getElementById('options').close()`);await settle(phone);await delay(100);
  const firstStroke=events.filter(e=>e.event==='ink'&&e.payload.stroke===1);
  await phone.tap('paper');await delay(100);
  console.log('R1 evidence',JSON.stringify({firstStroke,allInk:events.filter(e=>e.event==='ink'),errors:phone.errors()}));
  assert.ok(firstStroke.length>0,'stroke 1 must reach the game; only the subsequent stroke 2 is sent');
}));

test('one finger draws: a palm on the paper is not in the line',{timeout:15000},async t=>fixture(t,async({phone,events,show})=>{
  await show(surface({id:'palm',root:row([lcd({id:'screen',size:240,text:'Draw'}),canvas({id:'paper',event:'ink'})])}));
  const [x,y,w,h]=(await phone.controls()).find(c=>c.id==='paper').rect,at=(u,v,id)=>({x:x+u*w,y:y+v*h,id});
  const touch=(type,...touchPoints)=>phone.send('Input.dispatchTouchEvent',{type,touchPoints});
  await touch('touchStart',at(.1,.3,1));
  for(let u=.15;u<.5;u+=.05)await touch('touchMove',at(u,.3,1));
  await touch('touchStart',at(.5,.3,1),at(.9,.9,2));
  for(let u=.55;u<.8;u+=.05)await touch('touchMove',at(u,.3,1),at(.9-u/50,.9,2));
  await touch('touchEnd');
  await waitFor(()=>events.some(e=>e.event==='ink'));await delay(100);
  const strokes=events.filter(e=>e.event==='ink').map(e=>e.payload),points=strokes.flatMap(s=>s.points);
  assert.deepEqual([...new Set(strokes.map(s=>s.stroke))],[1],'the palm does not start another line');
  assert.ok(points[0][0]<.15&&points.at(-1)[0]>.7,'the whole line arrives: '+JSON.stringify([points[0],points.at(-1)]));
  assert.ok(points.every(p=>Math.abs(p[1]-.3)<.05),'and it stays straight: '+JSON.stringify(points));
}));

test('same-page resume welcomes the player on LCD glass without moving custom controllers',{timeout:20000},async t=>fixture(t,async({phone,seat,show})=>{
  await show(surface({id:'welcome-layout',root:row([lcd({title:'CORAL · COIL PARTY',text:'Ready'}),canvas({event:'ink'})])}));
  const geometry=`(()=>({turn:document.documentElement.dataset.turn,parts:[...document.querySelectorAll('#turn,#drawn,#drawn canvas,#drawn .surface-control')].map(e=>e.getBoundingClientRect().toJSON())}))()`;
  let before;
  for(const [width,height] of [[874,402],[568,320],[320,568],[402,874],[1024,768],[768,1024]]){
    await phone.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});await settle(phone);
    before=await phone.evaluate(geometry);
    await phone.disconnect();assert.equal((await phone.reconnect()).playerId,seat.playerId);
    const result=await phone.evaluate(`(()=>{const glass=document.querySelector('#status-card .status-glass'),r=glass.getBoundingClientRect();return {text:document.getElementById('status-text').textContent,inside:r.left>=0&&r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight,lcd:getComputedStyle(document.getElementById('status-text')).fontFamily.includes('Pixel'),banner:!!document.getElementById('welcome-back')};})()`);
    assert.match(result.text,/Welcome back, Ada/);assert.equal(result.inside,true);assert.equal(result.lcd,true);assert.equal(result.banner,false);
    assert.deepEqual(await phone.evaluate(geometry),before,`${width}x${height}: welcome never changes the custom controller's size or controls`);
  }
  await waitFor(async()=>!(await phone.snapshot()).status,{timeoutMs:5000});
  assert.deepEqual(await phone.evaluate(geometry),before,'clearing welcome keeps the same layout');
}));

test('edited names survive the driver seed on reload and reconnect',{timeout:20000},async t=>fixture(t,async({phone,host,seat})=>{
  await phone.evaluate(`document.getElementById('change-name').click()`);
  await phone.evaluate(`(()=>{document.getElementById('join-name').value='Deniz';document.getElementById('name-form').requestSubmit();})()`);
  await waitFor(()=>host.players.get(seat.playerId).name==='Deniz');
  await phone.reload();
  assert.equal(host.players.get(seat.playerId).name,'Deniz');
  await phone.disconnect();await phone.reconnect();
  assert.equal(host.players.get(seat.playerId).name,'Deniz');
}));

test('askName tests real Play and Skip without reseeding a later document',{timeout:20000},async t=>fixture(t,async({driver,host})=>{
  for(const skip of [false,true]){
    const phone=await driver.openPhone(host.credentials().joinURL,{askName:true});
    await waitFor(()=>phone.evaluate(`document.getElementById('name-prompt').open`));
    assert.equal(await phone.evaluate(`localStorage.getItem('tap-player-name')`),null);
    await phone.evaluate(skip?`document.getElementById('name-skip').click()`:`(()=>{document.getElementById('join-name').value='Mina';document.getElementById('name-form').requestSubmit();})()`);
    const seat=await phone.ready();await phone.reload();
    assert.equal(host.players.get(seat.playerId).name,skip?'Player':'Mina');await phone.close();
  }
}));

test('LCD accessibility exposes changing time and tips while keeping covered secrets private',{timeout:20000},async t=>fixture(t,async({phone,show})=>{
  await show(surface({id:'secret-timer',root:lcd({id:'screen',secret:true,cover:'Hold to see your role',title:'Hidden role',text:'Spy',tips:['Press blue now'],timer:{left:22,total:22}})}));
  const read=()=>phone.evaluate(`document.querySelector('.surface-access').textContent`);
  assert.doesNotMatch(await read(),/Spy|22/);
  const name=await phone.evaluate(`document.querySelector('.surface-control[aria-pressed]').getAttribute('aria-label')`);
  assert.match(name,/reveal/i);assert.doesNotMatch(name,/hold/i);
  await phone.evaluate(`document.querySelector('.surface-control[aria-pressed]').click()`);await settle(phone);
  assert.match(await read(),/Spy/);assert.match(await read(),/Press blue now/);assert.match(await read(),/22 seconds/);
  await waitFor(async()=>/21 seconds/.test(await read()),{timeoutMs:2000});
  await phone.evaluate(`document.querySelector('.surface-control[aria-pressed]').click()`);await settle(phone);
  assert.doesNotMatch(await read(),/Spy|seconds|Press blue/);
  await phone.evaluate(`document.querySelector('.surface-control[aria-pressed]').click()`);await settle(phone);
  await phone.evaluate(`document.getElementById('settings-button').click()`);
  assert.doesNotMatch(await read(),/Spy|seconds|Press blue/,'pausing also removes revealed data from the semantic tree');
}));

test('R2: the accessible LCD must include visible tips, flash text and countdown',{timeout:15000},async t=>fixture(t,async({phone,show})=>{
  await show(surface({id:'lcd-info',root:lcd({id:'screen',title:'Round',tips:['Press blue now'],timer:{left:30,total:30},flash:{id:'result-1',text:'Correct answer'}})}));
  const ax=await phone.send('Accessibility.getFullAXTree');
  const names=ax.nodes.filter(n=>!n.ignored).map(n=>n.name?.value||'').filter(Boolean);
  const text=await phone.evaluate(`document.querySelector('.surface-access').textContent`);
  console.log('R2 evidence',JSON.stringify({text,names,errors:phone.errors()}));
  assert.ok(names.some(n=>/Correct answer/i.test(n)),'the currently displayed flash must be readable through accessibility');
}));

test('R3: a narrow LCD must keep its timer and meter label apart',{timeout:15000},async t=>fixture(t,async({phone})=>{
  const labels=await phone.evaluate(`(async()=>{
    const {paintSurfaceLCD}=await import('/sdk/web/surface-paint.mjs');const {padTheme}=await import('/sdk/web/gamepad-paint.mjs');
    await document.fonts.load('800 20px Pixel');
    const c=document.createElement('canvas');c.width=250;c.height=250;const ctx=c.getContext('2d'),original=ctx.fillText.bind(ctx),labels=[];
    ctx.fillText=function(word,x,y,...rest){const m=this.measureText(word),t=this.getTransform();const a=t.transformPoint({x:x-m.actualBoundingBoxLeft,y:y-m.actualBoundingBoxAscent}),b=t.transformPoint({x:x+m.actualBoundingBoxRight,y:y+m.actualBoundingBoxDescent});labels.push({word,bounds:[Math.min(a.x,b.x),Math.min(a.y,b.y),Math.max(a.x,b.x),Math.max(a.y,b.y)]});return original(word,x,y,...rest);};
    paintSurfaceLCD(ctx,[10,10,180,200],padTheme('classic'),{title:'ROUND',text:'READY',timer:{left:45,total:60},meter:{label:'ENERGY',value:7,max:10}},{menu:true,blink:true,timerLeft:45});return labels;
  })()`);
  const timer=labels.find(x=>x.word==='0:45').bounds,meter=labels.find(x=>x.word==='ENERGY').bounds;
  const overlaps=Math.min(timer[2],meter[2])>Math.max(timer[0],meter[0])&&Math.min(timer[3],meter[3])>Math.max(timer[1],meter[1]);
  console.log('R3 evidence',JSON.stringify({timer,meter,overlaps}));
  assert.equal(overlaps,false,'0:45 and ENERGY must not paint over one another');
}));

test('R3b: a strip LCD keeps its meter row clear of the timer bar',{timeout:15000},async t=>fixture(t,async({phone})=>{
  // Ink Heist's drawing screen: a short, wide LCD with a timer and an ink meter in its side column (phone height about 58).
  const out=await phone.evaluate(`(async()=>{
    const {paintSurfaceLCD,lcdGeometry}=await import('/sdk/web/surface-paint.mjs');const {padTheme}=await import('/sdk/web/gamepad-paint.mjs');
    await document.fonts.load('800 20px Pixel');
    const c=document.createElement('canvas');c.width=900;c.height=120;const ctx=c.getContext('2d'),text=ctx.fillText.bind(ctx),fill=ctx.fillRect.bind(ctx),labels=[],rects=[];
    ctx.fillText=function(word,x,y,...rest){const m=this.measureText(word),t=this.getTransform();const a=t.transformPoint({x:x-m.actualBoundingBoxLeft,y:y-m.actualBoundingBoxAscent}),b=t.transformPoint({x:x+m.actualBoundingBoxRight,y:y+m.actualBoundingBoxDescent});labels.push({word,bounds:[Math.min(a.x,b.x),Math.min(a.y,b.y),Math.max(a.x,b.x),Math.max(a.y,b.y)]});return text(word,x,y,...rest);};
    ctx.fillRect=function(x,y,w,h){const t=this.getTransform(),a=t.transformPoint({x,y}),b=t.transformPoint({x:x+w,y:y+h});rects.push([Math.min(a.x,b.x),Math.min(a.y,b.y),Math.max(a.x,b.x),Math.max(a.y,b.y)]);return fill(x,y,w,h);};
    const rect=[10,10,800,82];
    paintSurfaceLCD(ctx,rect,padTheme('classic'),{title:'Your turn · draw · round 4/4',text:'Octopus',sub:'Draw without letters or numbers',timer:{left:58,total:60},meter:{label:'Ink',value:600,max:600}},{menu:true,blink:true,timerLeft:58});
    return {labels,rects,glass:lcdGeometry(rect,true).glass};
  })()`);
  // The bars are runs of equal cells on one line: the timer's 14, the meter's 10.
  const runs=[];for(const r of out.rects){const last=runs.at(-1);if(last&&Math.abs(last[0][1]-r[1])<.01&&Math.abs((last[0][3]-last[0][1])-(r[3]-r[1]))<.01)last.push(r);else runs.push([r]);}
  const timer=runs.find(run=>run.length===14),meter=runs.find(run=>run.length===10),label=out.labels.find(x=>x.word==='INK')?.bounds;
  assert.ok(timer&&meter&&label,'the timer bar, the meter cells and the INK label are painted');
  const box=run=>[Math.min(...run.map(r=>r[0])),Math.min(...run.map(r=>r[1])),Math.max(...run.map(r=>r[2])),Math.max(...run.map(r=>r[3]))];
  const meets=(a,b)=>Math.min(a[2],b[2])>Math.max(a[0],b[0])&&Math.min(a[3],b[3])>Math.max(a[1],b[1]);
  const bar=box(timer),cells=box(meter),[gx,gy,gw,gh]=out.glass;
  console.log('R3b evidence',JSON.stringify({bar,cells,label,glass:out.glass}));
  assert.equal(meets(bar,cells),false,'the meter cells stay off the timer bar');
  assert.equal(meets(bar,label),false,'the INK label stays off the timer bar');
  assert.ok(cells[1]>=bar[3]&&label[1]>=bar[3],'the meter row sits under the timer bar');
  assert.ok(cells[3]<=gy+gh&&label[3]<=gy+gh+1,'the meter row stays on the glass');
}));

test('R4: the legacy keypad HOLD input must retain its touch timestamp',{timeout:15000},async t=>fixture(t,async({phone,show})=>{
  await show({kind:'keypad',phase:'sync'});
  assert.ok((await phone.features()).includes('input-time'));
  await phone.evaluate(`(async()=>{
    const {Session}=await import('/sdk/src/client.mjs');const original=Session.prototype.input;window.sentInputs=[];
    Session.prototype.input=function(state,force,timing){const down=state.buttons[0];const result=original.call(this,state,force,timing);if(down)window.sentInputs.push({timing,packet:Array.from(this.pacer.sent||[])});return result;};
    document.querySelectorAll('#drawn canvas')[1].addEventListener('pointerdown',e=>{window.touchAt=e.timeStamp;const until=performance.now()+60;while(performance.now()<until){}},true);return true;
  })()`);
  const {center:[x,y]}=await phone.control('private-pulse'),point={x,y,id:3};
  await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
  const raw=await phone.evaluate('({touchAt:window.touchAt,sample:window.sentInputs[0]})');
  await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  const at=decodeInput(Uint8Array.from(raw.sample.packet),{timing:true}).at;
  console.log('R4 evidence',JSON.stringify({touchAt:raw.touchAt,wireAt:at,errorMs:at-raw.touchAt,timingSupplied:raw.sample.timing!==undefined}));
  assert.ok(Math.abs(at-raw.touchAt)<2,'wire input time must match the event, rather than include the delayed handler');
}));

test('full quiz questions and sentence answers paint inside their slots at every target size',{timeout:20000},async t=>fixture(t,async({phone,show})=>{
  const text=('A baker shares twenty-four slices equally between six friends. How many slices should each friend receive? ').repeat(5).slice(0,512);
  const answer='Four slices for each friend, with enough left over to share again after the next question.';
  await show(surface({id:'full-quiz',root:column([lcd({text}),keys(Array.from({length:4},(_,i)=>({id:'answer-'+i,label:answer,event:'answer'})),{shape:'paddle',columns:2})])}));
  for(const [width,height] of [[568,320],[320,568],[874,402],[402,874],[1024,768],[768,1024]]){
    await phone.send('Emulation.setDeviceMetricsOverride',{width,height,deviceScaleFactor:1,mobile:true});await settle(phone);
    const painted=await phone.evaluate(`(async()=>{
      const {normalizeSurface,layoutSurface,keyGrid}=await import('/sdk/src/surface.mjs');
      const {screenFit}=await import('/sdk/web/gamepad-layout.mjs');
      const {paintSurfaceLCD,paintKey}=await import('/sdk/web/surface-paint.mjs');
      const {padTheme}=await import('/sdk/web/gamepad-paint.mjs');
      const element=document.getElementById('drawn'),view=window.controllerPlusTest.snapshot().view;
      const desc=normalizeSurface(view.surface),layout=layoutSurface(desc,screenFit(element.clientWidth,element.clientHeight));
      await document.fonts.load('800 20px Pixel');
      const c=document.createElement('canvas'),ctx=c.getContext('2d'),original=ctx.fillText.bind(ctx),out=[];let labels=[];
      ctx.fillText=function(word,x,y,...rest){const m=this.measureText(word),t=this.getTransform(),a=t.transformPoint({x:x-m.actualBoundingBoxLeft,y:y-m.actualBoundingBoxAscent}),b=t.transformPoint({x:x+m.actualBoundingBoxRight,y:y+m.actualBoundingBoxDescent});labels.push({word,bounds:[a.x,a.y,b.x,b.y]});return original(word,x,y,...rest);};
      for(const p of layout.parts){
        if(p.node.type==='lcd'){labels=[];paintSurfaceLCD(ctx,p.rect,padTheme('classic'),p.node,{menu:!!p.menu,blink:true});out.push({kind:'lcd',rect:p.rect,labels});}
        if(p.node.type==='keys')for(const k of keyGrid(p.node,p.rect)){labels=[];paintKey(ctx,k.key,k.rect,padTheme('classic'),{shape:p.node.shape});out.push({kind:'key',rect:k.rect,labels});}
      }return out;
    })()`);
    for(const item of painted){
      const words=item.labels.map(x=>x.word).filter(Boolean).filter((word,i,all)=>item.kind==='lcd'||i===0||word!==all[i-1]);
      assert.equal(words.join(' ').replace(/\s+/g,' ').trim(),(item.kind==='lcd'?text.toUpperCase():answer).trim());
      const [x,y,w,h]=item.rect;
      for(const {bounds:[left,top,right,bottom]} of item.labels)assert.ok(left>=x-1&&right<=x+w+1&&top>=y-1&&bottom<=y+h+1,`${width}x${height} ${item.kind} glyphs stay inside`);
    }
  }
}));

test('LCD field patches render new flashes and meters without lifting a held key',{timeout:15000},async t=>fixture(t,async({phone,host,seat,show})=>{
  await show(surface({id:'patch-hud',root:column([lcd({id:'score',text:'Ready'}),keys([{id:'hit',label:'Hit',button:0}])])}));
  await phone.press('hit');
  await phone.evaluate(`window.heldNode=document.querySelector('.surface-control[aria-label="Hit"]')`);
  host.patchSurface(seat.playerId,{surface:'patch-hud',parts:{score:{sub:'Perfect',meter:{value:7,max:8},flash:{text:'Well timed',id:'hit-1'}}}});
  await waitFor(()=>phone.evaluate(`document.querySelector('.surface-access').textContent.includes('Well timed')`));
  assert.equal(host.players.get(seat.playerId).input.buttons[0],1);
  assert.equal(await phone.evaluate(`window.heldNode===document.querySelector('.surface-control[aria-label="Hit"]')`),true);
  host.patchSurface(seat.playerId,{surface:'patch-hud',parts:{score:{sub:null,meter:null,flash:null}}});
  await waitFor(()=>phone.evaluate(`!document.querySelector('.surface-access').textContent.includes('Well timed')`));
  await phone.release();
  assert.deepEqual(phone.errors(),[]);
}));
