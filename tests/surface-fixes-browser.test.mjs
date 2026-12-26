import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {readFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {withControllerTest,waitFor} from '../testing/index.mjs';
const root=fileURLToPath(new URL('..',import.meta.url));
test('replacement, accents and quick-switch cleanup in the painted renderer',{timeout:60000},async t=>{
 const server=http.createServer(async(req,res)=>{
  if(req.url==='/')return res.end('<style>body{margin:0}#surface{width:844px;height:390px;position:relative}canvas{position:absolute;inset:0}</style><div id="surface"></div>');
  try{res.setHeader('Content-Type','text/javascript');res.end(await readFile(root+decodeURIComponent(req.url)))}catch{res.writeHead(404).end()}
 });
 await new Promise(r=>server.listen(49524,'127.0.0.1',r));
 try{await withControllerTest({},async driver=>{
  const page=await driver.openPage('http://127.0.0.1:49524/',{width:844,height:390});
  await page.evaluate(`(async()=>{
   const {createSurfaceView}=await import('/web/surface.mjs');window.sent=[];window.buttonEdges=[];window.releaseThrows=false;
   window.view=createSurfaceView({element:document.querySelector('#surface'),language:()=> 'fr',insets:()=>({}),onEvent:(e,p)=>sent.push([e,p]),onButton:(i,d)=>{buttonEdges.push([i,d]);if(!d&&releaseThrows)throw Error('release fault')}});
   window.show=kind=>view.show({surface:{v:1,id:kind,root:{type:'column',children:[{type:'lcd',entry:kind==='keyboard',size:128,quick:{id:'swap',label:'Switch controller',icon:'keyboard',event:'swap',payload:{to:kind==='keyboard'?'trackpad':'keyboard'}}},kind==='keyboard'?{type:'keyboard',charset:'text',language:'fr',input:{event:'typing'}}:{type:'trackpad',touchEvent:'touch'}, {type:'keys',size:44,keys:[{id:'hold',label:'Hold',button:0}]}]}}});
   window.hit=(kind,label)=>view.targets().find(t=>t.kind===kind&&(!label||t.label===label));
   window.point=(type,t,id=1)=>{const [clientX,clientY]=t.center;const canvas=document.querySelectorAll('canvas')[1];canvas.setPointerCapture=()=>{};canvas.dispatchEvent(new PointerEvent(type,{pointerId:id,clientX,clientY,bubbles:true}))};
   window.tap=t=>{point('pointerdown',t);point('pointerup',t)};
   show('keyboard');
  })()`);
  await t.test('entry LCD builds spoken keys and every replacement still types',async()=>{
   await waitFor(()=>page.evaluate(`document.querySelectorAll('.surface-control').length>20`));
   assert((await page.evaluate(`document.querySelectorAll('.surface-control').length`))>20);
   for(let i=0;i<4;i++){
    await page.evaluate(`(()=>{show('trackpad');view.setConnection({});show('keyboard');tap(hit('board','a'))})()`);
   }
   assert.equal(await page.evaluate(`sent.filter(x=>x[0]==='typing').length`),4);
  });
  await t.test('a layout change on the same surface preserves the draft and sends no key',async()=>{
   const result=await page.evaluate(`(()=>{
     const select=language=>view.show({surface:{v:1,id:'same-board',root:{type:'column',children:[
       {type:'lcd',entry:true,size:100},{type:'keyboard',charset:'text',language,submit:{event:'save',label:'Send'}}]}}});
     sent=[];select('fr');tap(hit('board','a'));
     select('tr-x-f');
     const eventsBeforeSubmit=sent.length;
     tap(hit('board','ğ'));tap(hit('board','Send'));
     const result={eventsBeforeSubmit,sent};sent=[];show('keyboard');return result;
   })()`);
   assert.equal(result.eventsBeforeSubmit,0);
   assert.deepEqual(result.sent,[['save',{text:'ağ'}]]);
  });
  await t.test('a letter under a finger stays pressed when a second finger ends Shift',async()=>{
   const look=await page.evaluate(`(async()=>{
     const drawn=()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
     // The lower left corner of a key, clear of its letter: lighter when the key is up, darker when it is held.
     const corner=label=>{const t=hit('board',label),canvas=document.querySelectorAll('canvas')[1],box=canvas.getBoundingClientRect(),k=canvas.width/box.width,[x,y,,h]=t.artwork;
       const [r,g,b]=canvas.getContext('2d').getImageData(Math.round((x-box.left+7)*k),Math.round((y-box.top+h-9)*k),1,1).data;return r+g+b};
     view.show({surface:{v:1,id:'shifted',root:{type:'column',children:[{type:'lcd',entry:true,size:100},{type:'keyboard',charset:'text',language:'en',submit:{event:'save',label:'Send'}}]}}});
     sent=[];await drawn();const up=corner('q');tap(hit('board','shift'));
     point('pointerdown',hit('board','Q'),1);await drawn();const held=corner('Q');
     point('pointerdown',hit('board','W'),2);point('pointerup',hit('board','W'),2);await drawn();const renamed=corner('q'),other=corner('p');
     point('pointerup',hit('board','q'),1);await drawn();const after=corner('q');
     tap(hit('board','Send'));const result={up,held,renamed,other,after,text:sent.at(-1)[1].text};sent=[];show('keyboard');return result;
   })()`);
   const same=(a,b)=>Math.abs(a-b)<=6;
   assert(look.held<look.up-60,'a held key is darker: '+JSON.stringify(look));
   assert(same(look.renamed,look.held),'the renamed key still looks held: '+JSON.stringify(look));
   assert(same(look.other,look.up)&&same(look.after,look.up),'other keys and a released key look up: '+JSON.stringify(look));
   assert.equal(look.text,'Wq');
  });
  await t.test('two fingers share a held button until the last touch leaves',async()=>{
   const edges=await page.evaluate(`(()=>{
     show('keyboard');buttonEdges=[];
     const key=hit('key','Hold');
     point('pointerdown',key,1);point('pointerdown',key,2);point('pointerup',key,2);
     const oneLeft=buttonEdges.slice();
     point('pointercancel',key,1);point('lostpointercapture',key,1);
     return [oneLeft,buttonEdges];
   })()`);
   assert.deepEqual(edges,[[[0,true]],[[0,true],[0,false]]]);
  });
  await t.test('a held button shared with a keyboard is released once across suspension and blur',async()=>{
   const edges=await page.evaluate(`(()=>{
     show('keyboard');buttonEdges=[];
     view.setConnection({});
     const key=hit('key','Hold'),control=[...document.querySelectorAll('.surface-control')].find(el=>el.surfaceRecord?.key?.button===0);
     control.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));
     point('pointerdown',key,1);point('pointerdown',key,2);
     view.setConnection({},true,true);
     point('pointerup',key,1);
     const oneLeft=buttonEdges.slice();
     window.dispatchEvent(new Event('blur'));
     point('pointerup',key,2);
     view.setConnection({});
     return [oneLeft,buttonEdges];
   })()`);
   assert.deepEqual(edges,[[[0,true]],[[0,true],[0,false]]]);
  });
  await t.test('a spoken tap cannot cancel a longer hold and view replacement releases only once',async()=>{
   const edges=await page.evaluate(`(async()=>{
     show('keyboard');buttonEdges=[];
     const key=hit('key','Hold'),control=[...document.querySelectorAll('.surface-control')].find(el=>el.surfaceRecord?.key?.button===0);
     control.click();
     control.dispatchEvent(new KeyboardEvent('keydown',{code:'Space'}));
     control.dispatchEvent(new KeyboardEvent('keydown',{code:'Enter'}));
     control.dispatchEvent(new KeyboardEvent('keyup',{code:'Space'}));
     await new Promise(resolve=>setTimeout(resolve,180));
     const stillHeld=buttonEdges.slice();
     point('pointerdown',key,1);point('pointerdown',key,2);
     show('trackpad');
     return [stillHeld,buttonEdges];
   })()`);
   assert.deepEqual(edges,[[[0,true]],[[0,true],[0,false]]]);
  });
  await t.test('throwing releases cannot stop a new screen',async()=>{
   await page.evaluate(`(()=>{point('pointerdown',hit('key','Hold'));releaseThrows=true;show('trackpad')})()`);
   assert.equal(await page.evaluate('view.id'),'trackpad');
   await page.evaluate('releaseThrows=false');
  });
  await t.test('held French e opens drawn, spoken alternates and release chooses the plain letter',async()=>{
   await page.evaluate(`(()=>{show('keyboard');sent=[];point('pointerdown',hit('board','e'))})()`);
   await waitFor(()=>page.evaluate(`view.targets().some(t=>t.kind==='alternate') && !!document.querySelector('[aria-label="é"]')`));
   const choices=await page.evaluate(`view.targets().filter(t=>t.kind==='alternate')`);
   assert(choices.some(c=>c.label==='é'));
   assert(choices.every(c=>c.rect[0]>=0&&c.rect[1]>=0&&c.rect[0]+c.rect[2]<=844&&c.rect[1]+c.rect[3]<=390));
   assert(await page.evaluate(`!!document.querySelector('[aria-label="é"]')`));
   await page.evaluate(`point('pointerup',hit('board','e'))`);
   assert.equal(await page.evaluate(`sent.filter(x=>x[0]==='typing').at(-1)[1].text`),'e');
   await page.evaluate(`(()=>{sent=[];point('pointerdown',hit('board','e'))})()`);await new Promise(r=>setTimeout(r,550));
   await page.evaluate(`(()=>{point('pointermove',hit('alternate','é'));point('pointerup',hit('alternate','é'))})()`);
   assert.equal(await page.evaluate(`sent.filter(x=>x[0]==='typing').at(-1)[1].text`),'é');
  });
  await t.test('quick switch cancels a drag before its request and leaves no scheduled output',async()=>{
   await page.evaluate(`(()=>{show('trackpad');sent=[];point('pointerdown',hit('trackpad'))})()`);await waitFor(()=>page.evaluate(`sent.some(e=>e[0]==='click'&&e[1].down===true)`));
   await page.evaluate(`(()=>{tap(hit('quick'));show('keyboard')})()`);await new Promise(r=>setTimeout(r,100));
   const events=await page.evaluate('sent');const switchAt=events.findIndex(e=>e[0]==='swap');
   assert(switchAt>=0);assert(events.slice(0,switchAt).some(e=>e[0]==='click'&&e[1].down===false));
   assert.equal(events.slice(switchAt+1).length,0);
  });
  await t.test('quick switch cancels a pending scroll frame and tap selection commits only the alternate',async()=>{
   await page.evaluate(`(()=>{
    show('trackpad');sent=[];window.savedFrame=requestAnimationFrame;window.savedCancel=cancelAnimationFrame;window.pending=new Map();window.frameId=10000;
    window.requestAnimationFrame=fn=>{const id=++frameId;pending.set(id,fn);return id};window.cancelAnimationFrame=id=>pending.delete(id);
    const t=hit('trackpad');point('pointerdown',t,1);point('pointerdown',t,2);point('pointermove',{center:[t.center[0],t.center[1]+15]},1);point('pointermove',{center:[t.center[0],t.center[1]+15]},2);
    tap(hit('quick'));show('keyboard');for(const fn of [...pending.values()])fn(performance.now());requestAnimationFrame=savedFrame;cancelAnimationFrame=savedCancel;
   })()`);
   const events=await page.evaluate('sent'),at=events.findIndex(e=>e[0]==='swap');assert(at>=0);assert.equal(events.slice(at+1).length,0);
   await page.evaluate(`(()=>{sent=[];point('pointerdown',hit('board','e'))})()`);await new Promise(r=>setTimeout(r,500));
   await page.evaluate(`(()=>{const t=hit('alternate','é');point('pointerdown',t,2);point('pointerup',t,2);point('pointerup',hit('board','e'),1)})()`);
   assert.deepEqual(await page.evaluate(`sent.filter(e=>e[0]==='typing').map(e=>e[1].text)`),['é']);
  });
  // Second review (10 November): the chooser lay over the quick key, so its ordinary tap chose an
  // accent; and an accent chosen through the spoken "Alternates for e" control typed nothing.
  await t.test('the accent chooser never covers the round keys, which keep working while it is open',async()=>{
   const letters=await page.evaluate(`(()=>{show('keyboard');return view.targets().filter(t=>t.kind==='board'&&document.querySelector('[aria-label="Alternates for '+t.label+'"]')).map(t=>t.label)})()`);
   assert(letters.includes('e')&&letters.includes('o'),'French letters with accents: '+letters);
   for(const letter of letters){
    await page.evaluate(`(()=>{show('keyboard');sent=[];point('pointerdown',hit('board',${JSON.stringify(letter)}))})()`);
    await waitFor(()=>page.evaluate(`view.targets().some(t=>t.kind==='alternate')`));
    const {choices,round}=await page.evaluate(`({choices:view.targets().filter(t=>t.kind==='alternate').map(t=>t.rect),round:view.targets().filter(t=>t.kind==='quick'||t.kind==='menu').map(t=>t.rect)})`);
    assert.equal(round.length,2,'MENU and the quick key');
    for(const [x,y,w,h] of choices){
     assert(x>=0&&y>=0&&x+w<=844&&y+h<=390,letter+': inside the screen');
     for(const [rx,ry,rw,rh] of round)assert(x>=rx+rw||x+w<=rx||y>=ry+rh||y+h<=ry,letter+': an accent key lies on a round key');
    }
    // A second finger on the quick key switches; it does not pick an accent.
    await page.evaluate(`(()=>{const q=hit('quick');point('pointerdown',q,2);point('pointerup',q,2)})()`);
    const events=await page.evaluate('sent');
    assert(events.some(e=>e[0]==='swap'),letter+': the quick key switched: '+JSON.stringify(events));
    assert(!events.some(e=>e[0]==='typing'),letter+': and typed nothing: '+JSON.stringify(events));
   }
  });
  await t.test('an accent chosen through the spoken alternates control types that letter once',async()=>{
   await page.evaluate(`(()=>{show('keyboard');sent=[];document.querySelector('[aria-label="Alternates for e"]').click()})()`);
   await waitFor(()=>page.evaluate(`!!document.querySelector('[aria-label="é"]')`));
   await page.evaluate(`document.querySelector('[aria-label="é"]').click()`);
   await waitFor(()=>page.evaluate(`sent.some(e=>e[0]==='typing')`));
   assert.deepEqual(await page.evaluate(`sent.filter(e=>e[0]==='typing').map(e=>e[1].text)`),['é']);
   assert.equal(await page.evaluate(`view.targets().some(t=>t.kind==='alternate')`),false,'the chooser closed');
   // And again, to be sure the first choice left nothing behind.
   await page.evaluate(`(()=>{sent=[];document.querySelector('[aria-label="Alternates for e"]').click()})()`);
   await waitFor(()=>page.evaluate(`!!document.querySelector('[aria-label="è"]')`));
   await page.evaluate(`document.querySelector('[aria-label="è"]').click()`);
   await waitFor(()=>page.evaluate(`sent.some(e=>e[0]==='typing')`));
   assert.deepEqual(await page.evaluate(`sent.filter(e=>e[0]==='typing').map(e=>e[1].text)`),['è']);
  });
  await page.close();
 })}finally{server.closeAllConnections();await new Promise(r=>server.close(r))}
});

test('connected browser repeatedly switches Keyboard → Trackpad → Keyboard and types after every return',{timeout:30000},async t=>{
 const {ControllerHost,serveControllerAssets}=await import('../adapters/node-host.mjs');
 const {surface,lcd,keyboard,trackpad,column}=await import('../src/surface.mjs');
 const {waitFor}=await import('../testing/index.mjs');
 const server=http.createServer(async(req,res)=>{if(req.url==='/api/events')return res.writeHead(204).end();if(!await serveControllerAssets(req,res))res.writeHead(404).end()});
 await new Promise(r=>server.listen(49525,'127.0.0.1',r));
 const host=new ControllerHost({server,origin:'http://127.0.0.1:49525'}),events=[];
 const screen=mode=>surface({id:mode,root:column([lcd({entry:mode==='keyboard',quick:{id:'swap',label:'Switch controller',icon:mode==='keyboard'?'trackpad':'keyboard',event:'swap',payload:{to:mode==='keyboard'?'trackpad':'keyboard'}}}),mode==='keyboard'?keyboard({charset:'text',input:{event:'typing'}}):trackpad()])});
 host.on('join',({playerId})=>host.setView(playerId,screen('keyboard')));
 host.on('event',e=>{events.push(e);if(e.event==='swap')host.setView(e.playerId,screen(e.payload.to))});
 try{await withControllerTest({},async driver=>{
  const phone=await driver.openPhone(host.credentials().joinURL,{name:'Switch regression',orientation:'landscape'});const seat=await phone.ready();
  await waitFor(async()=>await phone.evaluate(`window.__drawnForTest?.id==='keyboard'`));
  for(const step of ['setConnection','setTurn',null,null]) {
   if(step)await phone.evaluate(`(()=>{const view=window.__drawnForTest,original=view[${JSON.stringify(step)}];let first=true;view[${JSON.stringify(step)}]=(...args)=>{if(first){first=false;throw Error('old screen update fault')}return original(...args)}})()`);
   await phone.tap((await phone.controls()).find(c=>c.kind==='board'&&c.label==='a').id);
   await phone.tap((await phone.controls()).find(c=>c.kind==='quick').id);
   await waitFor(async()=>await phone.evaluate(`window.__drawnForTest?.id==='trackpad'`));
   await phone.tap((await phone.controls()).find(c=>c.kind==='quick').id);
   await waitFor(async()=>await phone.evaluate(`window.__drawnForTest?.id==='keyboard'`));
   assert((await phone.evaluate(`document.querySelectorAll('.surface-control').length`))>20);
  }
  await phone.evaluate(`window.__drawnForTest.destroy=()=>{throw Error('old screen destruction fault')}`);
  await phone.setSetting('finish','indigo');const refreshed=screen('keyboard');refreshed.surface.id='keyboard-indigo';host.setView(seat.playerId,refreshed);
  await waitFor(async()=>await phone.evaluate(`window.__drawnForTest.look==='indigo'`));
  assert.equal(await phone.evaluate('window.__drawnForTest.look'),'indigo');
  assert.equal(await phone.evaluate(`document.querySelectorAll('#drawn canvas').length`),2);
  await phone.tap((await phone.controls()).find(c=>c.kind==='board'&&c.label==='a').id);
  assert.equal(events.filter(e=>e.event==='typing').length,5);assert.deepEqual(phone.errors(),[]);
 })}finally{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r))}
});
