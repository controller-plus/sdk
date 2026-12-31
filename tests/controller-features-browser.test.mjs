import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { mkdir, writeFile } from 'node:fs/promises';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';
import { surface, column, row, lcd, keys, canvas, keyboard } from '../src/surface.mjs';
import { BUTTONS } from '../src/controls.mjs';

const chrome = await findChrome();
const browser = { skip: !chrome && 'Chrome is not installed', timeout: 90000 };
async function fixture(t, run, options = {}) {
  const inputs = new Map(), inputEvents = [], receipts = [], statuses = [], events = [];
  const server = http.createServer(async (req,res) => { if (!await serveControllerAssets(req,res))res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}`, ...options });
  host.on('input',e=>{inputs.set(e.playerId,e.input);inputEvents.push(e);});host.on('event',e=>events.push(e));
  host.on('view-result',e=>receipts.push(e));host.on('status',e=>statuses.push(e));
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  await withControllerTest({chromePath:chrome},driver=>run({driver,host,inputs,inputEvents,receipts,statuses,events}));
}
const settle = phone => phone.evaluate('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))))');
// Exercise the actual name prompt and storage persistence without a driver seed.
async function unnamedPhone(driver,url,options={}) {
  return driver.openPhone(url,{...options,askName:true});
}
async function view(phone,host,playerId,value) {
  host.setView(playerId,value);
  await waitFor(async()=>{const s=await phone.snapshot();return value.id?s.view?.id===value.id:s.view?.surface?.id===value.surface?.id;});
  await settle(phone);
}
async function tapDOM(phone,selector) {
  const point=await phone.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect();return [r.x+r.width/2,r.y+r.height/2]})()`);
  await phone.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:point[0],y:point[1],id:901}]});
  await phone.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
}
const faces=['face.south','face.east','face.west','face.north'];
const compact=(count,move='stick',start=false,id=`compact-${count}-${move}-${start}`)=>({id,kind:'gamepad',layout:'compact',move,start,buttons:faces.slice(0,count).map(id=>({id,label:'WWWWMMMMWWWW'}))});
const quiz=()=>surface({id:'quiz',root:column([
  lcd({id:'question',size:210,title:'Question 12',text:'Which planet has the most moons in our solar system today?',sub:'Choose your answer. You can change it before time runs out.'}),
  keys(['Saturn','Jupiter','Neptune','Not sure'].map((label,i)=>({id:'answer-'+i,label,event:'answer',payload:{target:i}})),{shape:'tile',columns:2}),
])});
const badges=()=>surface({id:'badges',root:column([
  lcd({id:'heading',size:115,title:'Team score',text:'The next round starts when everyone is ready.'}),
  keys([{id:'score',label:'Team score',badge:'0',button:0,color:'#d93a3f'},{id:'ready',label:'Ready to play',badge:'WAIT',event:'ready',selected:true,color:'#2f9b55'}],{shape:'screen',columns:2}),
])});

test('name prompt precedes hello, remembers the name, supports editing and welcomes a kept seat',browser,async t=>{
  await fixture(t,async({driver,host})=>{
    const phone=await unnamedPhone(driver,host.credentials().joinURL);
    await waitFor(()=>phone.evaluate("document.getElementById('name-prompt').open"));
    assert.equal(host.players.size,0,'no hello or allocated seat before Play/Skip');
    await phone.send('Input.insertText',{text:'Ada "Ace"'});await tapDOM(phone,'#name-play');
    const seat=await phone.ready();assert.equal(host.players.get(seat.playerId).name,'Ada "Ace"');
    assert.equal(await phone.evaluate("localStorage.getItem('tap-player-name')"),'Ada "Ace"');
    await phone.reload();assert.match((await phone.snapshot()).status?.text,/Welcome back, Ada "Ace"/);
    await phone.evaluate("(()=>{document.getElementById('settings-button').click();document.getElementById('change-name').click();return true;})()");
    await waitFor(()=>phone.evaluate("document.getElementById('name-prompt').open"));
    await phone.evaluate("(()=>{document.getElementById('join-name').value='Bora';document.getElementById('name-form').requestSubmit();return true;})()");
    await waitFor(()=>phone.evaluate("localStorage.getItem('tap-player-name')==='Bora'&&!document.getElementById('name-prompt').open"));
    assert.equal((await phone.ready()).playerId,seat.playerId,'editing retains the seat');
    await waitFor(()=>host.players.get(seat.playerId).name==='Bora',{message:'the kept seat must receive the edited name'});
    await phone.reload();assert.equal(await phone.evaluate("document.getElementById('player-name').value"),'Bora');
    const skipped=await unnamedPhone(driver,host.credentials().joinURL);
    await waitFor(()=>skipped.evaluate("document.getElementById('name-prompt').open"));await tapDOM(skipped,'#name-skip');
    const other=await skipped.ready();assert.equal(host.players.get(other.playerId).name,'Player');
    assert.equal(await skipped.evaluate("localStorage.getItem('tap-player-name')"),'Player');
    assert.deepEqual(phone.errors(),[]);assert.deepEqual(skipped.errors(),[]);
  });
});

test('compact taps, axes, Auto overrides, captions, touch times and drawn view results reach the host',browser,async t=>{
  await fixture(t,async({driver,host,inputs,inputEvents,receipts})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada'}),seat=await phone.ready();
    for(const orientation of ['portrait','landscape']){
      await phone.rotate(orientation);
      for(const move of ['stick','dpad'])for(let count=1;count<=4;count++){
        const v=compact(count,move,count%2===0,`${orientation}-${move}-${count}`);await view(phone,host,seat.playerId,v);
        const controls=await phone.controls();assert.equal(controls.filter(c=>c.id.startsWith('face.')).length,count);
        assert.ok(!controls.some(c=>/shoulder|trigger|select|stick.right/.test(c.id)));assert.equal(controls.some(c=>c.id==='menu.start'),v.start);
        for(const id of faces.slice(0,count)){await phone.press(id);await waitFor(()=>inputs.get(seat.playerId)?.buttons[BUTTONS.indexOf(id)]===1);await phone.release();await waitFor(()=>inputs.get(seat.playerId)?.buttons.every(v=>v===0));}
        if(move==='stick'){await phone.stick(.8,-.6);await waitFor(()=>inputs.get(seat.playerId)?.axes[0]>.7&&inputs.get(seat.playerId)?.axes[1]<-.5);}
        else for(const [id,index]of [['dpad.up',12],['dpad.down',13],['dpad.left',14],['dpad.right',15]]){await phone.press(id);await waitFor(()=>inputs.get(seat.playerId)?.buttons[index]===1);await phone.release();}
        await phone.release();await waitFor(()=>inputs.get(seat.playerId)?.axes.every(v=>v===0));
        await waitFor(()=>receipts.some(r=>r.id===v.id&&r.status==='shown'));
      }
    }
    await phone.setSetting('layout','full');assert.ok((await phone.controls()).some(c=>c.id==='stick.right'));
    await phone.setSetting('layout','classic');assert.ok((await phone.controls()).some(c=>c.id==='dpad.up'));assert.ok(!(await phone.controls()).some(c=>c.id==='stick.left'));
    await phone.setSetting('layout','auto');assert.equal(await phone.evaluate("document.getElementById('pad').dataset.layout"),'compact');
    // The input frame contains the pointer event's clock, even when a handler is delayed.
    await phone.evaluate(`(async()=>{const {Session}=await import('/sdk/src/client.mjs');const original=Session.prototype.input;window.touchStamps=[];window.inputStamps=[];Session.prototype.input=function(state,force,timing){if(timing)window.inputStamps.push({at:timing.at,now:performance.now(),down:state.buttons[0]});return original.call(this,state,force,timing);};document.getElementById('pad').addEventListener('pointerdown',e=>{window.touchStamps.push(e.timeStamp);const until=performance.now()+35;while(performance.now()<until){}},true);return true;})()`);
    await phone.tap('face.south');
    assert.ok(inputEvents.filter(e=>e.playerId===seat.playerId).every(e=>Number.isFinite(e.time)));
    assert.equal(await phone.evaluate('window.inputStamps.some(s=>s.down===1&&Math.abs(s.at-window.touchStamps.at(-1))<.01&&s.now-s.at>=30)'),true,'Session receives the touch clock, including time spent waiting in a handler');
    const invalidSurface={id:'legacy-fallback',kind:'surface',surface:{v:999,root:{}},legacy:{kind:'gamepad'}};
    assert.throws(()=>host.setView(seat.playerId,invalidSurface),{code:'invalid_view',path:'surface.v'});
    // The receiver still handles future-version fallback from raw hosts.
    host.players.get(seat.playerId).socket.send(JSON.stringify({v:1,type:'view',view:invalidSurface}));
    await waitFor(()=>receipts.some(r=>r.id==='legacy-fallback'&&r.status==='fallback'));
    host.setView(seat.playerId,{id:'no-renderer',kind:'not-supported'});await waitFor(()=>receipts.some(r=>r.id==='no-renderer'&&r.status==='unsupported'));
    assert.deepEqual(phone.errors(),[]);
  });
});

test('surface patches preserve a held key, text and strokes; semantic controls expose current state and actions',browser,async t=>{
  await fixture(t,async({driver,host,inputs,events,receipts})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada'}),seat=await phone.ready();
    const v={...surface({id:'editor',root:column([lcd({id:'line',size:110,title:'Type and draw',entry:true}),row([
      keys([{id:'hold',label:'Keep holding',button:0,badge:'1'},{id:'choice',label:'Choose me',toggle:'pick',selected:true},{id:'action',label:'Action',event:'act',gestures:['hold','double']},{id:'disabled',label:'Not ready',event:'wrong',disabled:true}],{shape:'screen',columns:2,size:270}),
      canvas({id:'paper',aspect:1}),keyboard({charset:'digits'}),
    ])])}),id:'editor-view'};
    await view(phone,host,seat.playerId,v);await waitFor(()=>receipts.some(r=>r.id==='editor-view'));
    await phone.tap('char:1');await phone.tap('paper');await phone.press('hold');await waitFor(()=>inputs.get(seat.playerId)?.buttons[0]===1);
    await settle(phone); // Compare painted pixels after the held key and stroke have drawn.
    await phone.evaluate("(()=>{window.oldSurfaceCanvases=[...document.querySelectorAll('#drawn canvas')];window.oldHold=document.querySelector('.surface-control[data-control$=\"/hold\"]');return true;})()");
    await phone.evaluate(`(()=>{window.paperPixels=()=>{const el=[...document.querySelectorAll('.surface-readout')].find(e=>e.textContent==='Drawing area'),c=document.querySelectorAll('#drawn canvas')[1],scale=c.width/document.getElementById('drawn').clientWidth,r=[el.style.left,el.style.top,el.style.width,el.style.height].map(v=>parseFloat(v)*scale);return [...c.getContext('2d').getImageData(...r).data];};window.paperBefore=window.paperPixels();return true;})()`);
    assert.equal(host.patchSurface(seat.playerId,{surface:'editor',parts:{line:{title:'Round two',text:'Keep your answer'}},keys:{hold:{badge:'12',badgeTone:'good'},choice:{selected:false},disabled:{label:'Available',disabled:false}}}),true);
    await waitFor(()=>phone.evaluate("document.querySelector('.surface-control[data-control$=\"/hold\"]').getAttribute('aria-label').includes('12')"));
    assert.equal(inputs.get(seat.playerId).buttons[0],1,'patch never releases a held button');
    assert.equal(await phone.evaluate("window.oldSurfaceCanvases.every((c,i)=>c===document.querySelectorAll('#drawn canvas')[i])&&window.oldHold===document.querySelector('.surface-control[data-control$=\"/hold\"]')"),true);
    // GPU antialiasing can round an unchanged dot by one byte on repaint.
    assert.equal(await phone.evaluate('(()=>{const pixels=paperPixels();return pixels.length===paperBefore.length&&pixels.every((v,i)=>Math.abs(v-paperBefore[i])<=1)})()'),true,'a patch preserves the drawing at every pixel');
    await phone.release();await waitFor(()=>inputs.get(seat.playerId)?.buttons[0]===0);await phone.tap('enter:');
    await waitFor(()=>events.some(e=>e.event==='submit'&&e.payload.text==='1'));
    assert.ok(events.some(e=>e.event==='stroke'));
    assert.equal(await phone.evaluate("document.querySelector('.surface-control[data-control$=\"/choice\"]').getAttribute('aria-pressed')"),'false');
    assert.equal(await phone.evaluate("document.querySelector('.surface-control[data-control$=\"/disabled\"]').disabled"),false);
    await phone.evaluate("(()=>{document.querySelector('.surface-control[data-control$=\"/action/hold\"]').click();document.querySelector('.surface-control[data-control$=\"/action/double\"]').click();return true;})()");
    await waitFor(()=>events.some(e=>e.event==='act'&&e.payload.gesture==='hold')&&events.some(e=>e.event==='act'&&e.payload.gesture==='double'));
    assert.equal(await phone.evaluate("window.__drawnForTest.patch({surface:'different',keys:{hold:{badge:'WRONG'}}})"),false);
    await view(phone,host,seat.playerId,{...surface({id:'secret',root:lcd({id:'private',text:'THE SECRET',secret:true})}),id:'secret-view'});
    assert.equal(await phone.evaluate("document.querySelector('.surface-access').textContent.includes('THE SECRET')"),false);
    await phone.evaluate("document.querySelector('.surface-control[data-control$=\"/reveal\"]').click()");await settle(phone);
    assert.equal(await phone.evaluate("document.querySelector('.surface-access').textContent.includes('THE SECRET')"),true);
    const ax=await phone.send('Accessibility.getFullAXTree');assert.ok(ax.nodes.some(n=>n.role?.value==='button'));
    assert.deepEqual(phone.errors(),[]);
  });
});

test('letters the computer sets win over the player\'s own lettering',browser,async t=>{
  await fixture(t,async({driver,host})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Letters',orientation:'landscape',width:844,height:390});
    const seat=await phone.ready();
    const south=()=>phone.evaluate(`document.querySelector('[data-control="face.south"]')?.getAttribute('aria-label')`);
    await phone.evaluate("(()=>{const s=document.getElementById('label-select');s.value='standard';s.dispatchEvent(new Event('change'));return true;})()");
    await view(phone,host,seat.playerId,{id:'plain',kind:'gamepad',completeControls:true,labels:'standard'});
    assert.equal(await south(),'A','the player chose A at the bottom');
    // A computer that swaps A and B sends the letters each button now sends: they show at once.
    await view(phone,host,seat.playerId,{id:'swapped',kind:'gamepad',completeControls:true,labels:'standard',faceLabels:{'face.south':'B','face.east':'A','face.west':'X','face.north':'Y'}});
    await waitFor(async()=>await south()==='B',{message:'the computer\'s swap must show over the player\'s lettering'});
  });
});

test('a host accepting no extensions still gets ordinary input and no new frames',browser,async t=>{
  await fixture(t,async({driver,host,inputs,receipts,statuses})=>{
    const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada'}),seat=await phone.ready();
    await view(phone,host,seat.playerId,compact(2,'stick',true,'old-host-view'));
    await phone.press('face.south');await waitFor(()=>inputs.get(seat.playerId)?.buttons[0]===1);await phone.release();
    await phone.setSetting('tilt',true);await phone.orientation({beta:80,gamma:10});
    assert.equal(host.players.get(seat.playerId).features.size,0);assert.equal(receipts.length,0);assert.equal(statuses.length,0);assert.equal(host.clock(seat.playerId),null);
    assert.deepEqual(phone.errors(),[]);
  },{features:[]});
});

test('motion reports tilt, permission, samples arriving and stopping in all controller modes',browser,async t=>{
  await fixture(t,async({driver,host,statuses})=>{
    for(const mode of ['gamepad','wheel','flight']){
      const phone=await driver.openPhone(host.credentials().joinURL,{name:'Ada',mode}),seat=await phone.ready();
      // Chrome allows the sensors by itself: Wheel and Flight tilt at once. The gamepad waits for its switch.
      await waitFor(()=>(mode==='gamepad'?['off','needs-permission']:['on']).includes(host.players.get(seat.playerId).motion?.tilt));
      if(mode!=='gamepad')assert.ok(!(await phone.controls()).some(c=>c.id==='tilt'));
      await phone.setSetting('tilt',true);await waitFor(()=>host.players.get(seat.playerId).motion.tilt==='on');
      await phone.orientation({beta:80,gamma:10});await waitFor(()=>host.players.get(seat.playerId).motion.receiving===true);
      await waitFor(()=>host.players.get(seat.playerId).motion.receiving===false,{timeoutMs:2000});
      await phone.setSetting('tilt',false);await waitFor(()=>host.players.get(seat.playerId).motion.tilt==='off');
      await phone.evaluate("(()=>{DeviceOrientationEvent.requestPermission=async()=> 'denied';document.getElementById('motion-button').click();return true;})()");
      await waitFor(()=>host.players.get(seat.playerId).motion.tilt==='denied');assert.ok(statuses.some(s=>s.playerId===seat.playerId&&s.motion.receiving));
      assert.deepEqual(phone.errors(),[]);await phone.close();
    }
  });
});

// Set a capture directory to run the full required phone/tablet matrix. npm test keeps the
// functional checks above; every capture here also sends real touches through the public driver.
if(process.env.CONTROLLER_PLUS_CAPTURE_DIR)test('phone and tablet visual matrix',{...browser,timeout:240000},async t=>{
  await fixture(t,async({driver,host,inputs})=>{
    const dir=process.env.CONTROLLER_PLUS_CAPTURE_DIR;await mkdir(dir,{recursive:true});const manifest=[];
    for(const [width,height]of [[375,667],[390,844],[430,932],[360,740],[768,1024],[1024,1366]])for(const orientation of ['portrait','landscape']){
      const group=`${width}x${height}-${orientation}`,phone=await unnamedPhone(driver,host.credentials().joinURL,{width,height,orientation});
      await waitFor(()=>phone.evaluate("document.getElementById('name-prompt')?.open"),{message:`${group}: name prompt did not appear`}).catch(async error=>{throw new Error(error.message+JSON.stringify({errors:phone.errors(),page:await phone.evaluate('document.body.innerText')}));});
      async function capture(name){await settle(phone);for(const c of await phone.controls())assert.ok(c.rect[0]>=-.5&&c.rect[1]>=-.5&&c.rect[0]+c.rect[2]<=(orientation==='portrait'?width:height)+.5&&c.rect[1]+c.rect[3]<=(orientation==='portrait'?height:width)+.5,`${group} ${name} ${c.id} stays on screen`);const file=`${group}-${name}.png`;await phone.screenshot(path.join(dir,file));manifest.push({group,name,file,width,height,orientation});}
      await capture('name');await tapDOM(phone,'#name-skip');const seat=await phone.ready();
      for(const move of ['stick','dpad'])for(let count=1;count<=4;count++){
        await view(phone,host,seat.playerId,compact(count,move,count%2===0,`${group}-${move}-${count}`));await capture(`compact-${move}-${count}`);
        for(const id of faces.slice(0,count)){await phone.press(id);await waitFor(()=>inputs.get(seat.playerId)?.buttons[BUTTONS.indexOf(id)]===1);await phone.release();}
        if(move==='stick'){await phone.stick(.8,-.6);await waitFor(()=>inputs.get(seat.playerId)?.axes[0]>.7);}
        else{await phone.press('dpad.right');await waitFor(()=>inputs.get(seat.playerId)?.buttons[15]===1);}
        await phone.release();
      }
      for(const completeControls of [true,false]){await view(phone,host,seat.playerId,{id:`${group}-captions-${completeControls}`,kind:'gamepad',completeControls,captions:{'stick.left':'Move','stick.right':'Aim',dpad:'Choose','shoulder.left':'Shield','shoulder.right':'Throw','trigger.left':'Zoom','trigger.right':'Fire','menu.select':'Map','menu.start':'Pause',...Object.fromEntries(faces.map((id,i)=>[id,['Jump','Dash','Reload','Interact'][i]]))}});await capture(completeControls?'full-captions':'classic-captions');}
      await view(phone,host,seat.playerId,{...quiz(),id:`${group}-quiz`});await capture('quiz');
      await view(phone,host,seat.playerId,{...badges(),id:`${group}-badges`});host.patchSurface(seat.playerId,{surface:'badges',parts:{heading:{text:'Your team scored 120 points. Ready for the next round?'}},keys:{score:{badge:'SCORE 120',badgeTone:'good'},ready:{badge:'READY',selected:true}}});
      await waitFor(()=>phone.evaluate("document.querySelector('.surface-control[data-control$=\"/score\"]').getAttribute('aria-label').includes('SCORE 120')"));await capture('patched-badges');
      for(const c of await phone.controls())assert.ok(c.rect[0]>=-.5&&c.rect[1]>=-.5&&c.rect[0]+c.rect[2]<= (orientation==='portrait'?width:height)+.5&&c.rect[1]+c.rect[3]<=(orientation==='portrait'?height:width)+.5,`${group} ${c.id} stays on screen`);
      assert.deepEqual(phone.errors(),[]);await phone.close();host.remove(seat.playerId);
    }
    await writeFile(path.join(dir,'manifest.json'),JSON.stringify(manifest,null,2));
  });
});

test('only an explicit game disconnect sends controller-leave, for its own seat', browser, async t => {
  await fixture(t, async ({ driver, host, events }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name:'Ada' });
    const { playerId } = await phone.ready();
    const departures = () => events.filter(e => e.event === 'controller-leave');
    await phone.disconnect();
    assert.equal((await phone.reconnect()).playerId, playerId);
    await phone.reload();
    assert.deepEqual(departures(), []);
    await phone.evaluate("document.getElementById('leave-room').click()");
    await waitFor(() => !host.players.get(playerId)?.socket);
    assert.deepEqual(departures(), [{ playerId, event:'controller-leave', payload:{} }]);
    assert.ok(host.players.has(playerId), 'keeping or releasing the seat is still the host’s decision');
  });
});

test('a Spanish browser can join a game, reconnect and find Disconnect in its own language', browser, async t => {
  await fixture(t, async ({ driver, host }) => {
    const phone = await unnamedPhone(driver, host.credentials().joinURL, { width:390, height:844, orientation:'landscape' });
    await phone.send('Page.addScriptToEvaluateOnNewDocument', {
      source:"Object.defineProperty(navigator,'language',{value:'es-AR'})"
    });
    const localized = new URL(phone.joinURL);
    localized.searchParams.set("language-test", "es");
    phone.joinURL = localized.href;
    await phone.navigate();
    await waitFor(() => phone.evaluate("document.getElementById('name-prompt').open"));
    await settle(phone);
    assert.deepEqual(await phone.evaluate("[...document.querySelectorAll('#name-form h2, #name-form label, #name-form button')].map(n=>n.textContent)"),
      ['¿Cómo quieres que te llame el juego?', 'Tu nombre', 'Jugar', 'Omitir']);
    assert.equal(await phone.evaluate("document.getElementById('name-prompt').scrollWidth <= document.getElementById('name-prompt').clientWidth"),true);
    if (process.env.PAIRING_CAPTURES) await phone.screenshot(process.env.PAIRING_CAPTURES + '/name-es.png');
    await tapDOM(phone,'#name-skip');
    const { playerId } = await phone.ready();
    assert.equal(host.players.get(playerId).name, 'Player', 'the wire default stays unchanged');
    await phone.disconnect();
    await waitFor(async () => (await phone.snapshot()).status?.code === 'N3');
    assert.match((await phone.snapshot()).status.text, /^Reconectando/);
    assert.equal((await phone.reconnect()).playerId, playerId);
    await phone.evaluate("document.getElementById('settings-button').click()");
    assert.ok((await phone.evaluate('window.controllerPlusTest.menuRows()')).some(r => r.title === 'Desconectarse de Rally'));
  }, { game: { id:'rally', name:'Rally', controls:{} } });
});

test('the documented stick view fits and the QR canvas example draws sized and viewBox-only images', browser, async t => {
  const { readFile } = await import('node:fs/promises');
  const { default: QRCode } = await import('qrcode');
  const { default: jsQR } = await import('jsqr');
  const doc = name => readFile(new URL('../docs/' + name + '.md', import.meta.url), 'utf8');
  const draw = (await doc('sdk-relay-host')).match(/async function drawInvite\(canvas, svg\) \{[^]+?\n\}/)[0];
  await fixture(t, async ({ driver, host }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name:'Sky', width:390, height:844, orientation:'landscape' });
    const { playerId } = await phone.ready();
    const pad = { id:'stick-actions', kind:'gamepad', parts:{ left:'stick', right:'buttons-4', shoulders:'lr' },
      completeControls:true, faceLabels:{ 'face.south':'JUMP', 'face.west':'FIRE', 'face.east':'SWAP', 'face.north':'DASH' },
      captions:{ 'stick.left':'MOVE', 'shoulder.left':'AIM', 'shoulder.right':'FIRE', 'menu.select':'SWAP', 'menu.start':'PAUSE' } };
    await view(phone, host, playerId, pad);
    const ids = (await phone.controls()).map(c => c.id);
    for (const id of ['stick.left', 'face.south', 'face.west', 'face.east', 'face.north', 'shoulder.left', 'shoulder.right', 'menu.select', 'menu.start'])
      assert.ok(ids.includes(id), id);
    assert.ok(!ids.includes('stick.right') && !ids.includes('trigger.right'));
    if (process.env.PAIRING_CAPTURES) await phone.screenshot(path.join(process.env.PAIRING_CAPTURES, 'stick-actions.png'));
    // Draw the published example verbatim, with a safe link instead of a room invitation.
    const url = 'https://controller.plus/';
    for (const options of [{ margin:1 }, { width:320, margin:2 }]) {
      const svg = await QRCode.toString(url, { type:'svg', errorCorrectionLevel:'M', ...options });
      const bytes = await phone.evaluate(`(async () => {
        ${draw}
        const c = document.createElement('canvas');
        if (!(await drawInvite(c, ${JSON.stringify(svg)}))) return null;
        return Array.from(c.getContext('2d').getImageData(0, 0, 512, 512).data);
      })()`);
      assert.ok(bytes);
      assert.equal(jsQR(new Uint8ClampedArray(bytes), 512, 512)?.data, url);
    }
    assert.equal(await phone.evaluate(`(async()=>{ ${draw}
      return drawInvite(document.createElement('canvas'), 'invalid');
    })()`), false);
  }, { game:{ id:'rally', name:'Rally', controls:{} } });
});

test('both rows of a wrapped game hint fit inside the LCD glass', browser, async t => {
  await fixture(t, async ({ driver, host }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name:'Sky', width:390, height:844, orientation:'landscape' });
    await phone.ready();
    const failures = await phone.evaluate(`(async () => {
      const {paintLCD, padTheme} = await import('/sdk/web/gamepad-paint.mjs');
      const {padLayout, padScreenFit} = await import('/sdk/web/gamepad-layout.mjs');
      await document.fonts.load('800 9px Pixel');
      const ctx = document.createElement('canvas').getContext('2d');
      const errors = [];
      let rows;
      // Capture ink bounds after the renderer has centered and fitted each label.
      ctx.fillText = (word, x, y) => {
        const m = ctx.measureText(word);
        const t = ctx.getTransform();
        rows.push({word, top: t.f + y - m.actualBoundingBoxAscent,
          bottom: t.f + y + m.actualBoundingBoxDescent});
      };
      const compact = {move:'stick',buttons:[{id:'face.south',label:'Boost'}]};
      for (const [w,h] of [[568,320],[844,390],[928,430]]) {
        for (const mode of [{compact}, {complete:true}, {}, {compact,parts:{left:'stick',right:'buttons-4',shoulders:'none'}}]) {
          const l = padLayout({...mode,screen:padScreenFit(w,h)});
          const [,y,,height] = l.lcd;
          rows = [];
          paintLCD(ctx,l,padTheme('classic'),{name:'Sky', route:'Game server', hint:'Up for gas, down to reverse'});
          if (rows.length < 3 || rows.length > 4 || (mode.compact && rows.length !== 4) ||
              rows.slice(2).map(r=>r.word).join(' ') !== 'UP FOR GAS, DOWN TO REVERSE')
            errors.push([w,l.kind,'missing hint',rows]);
          for (let i=0;i<rows.length;i++) {
            const row = rows[i];
            if (row.top < y+12 || row.bottom > y+height-12 || (i && row.top <= rows[i-1].bottom))
              errors.push([w,l.kind,row.word,row.top-y,row.bottom-y,height-12]);
          }
        }
      }
      return errors;
    })()`);
    assert.deepEqual(failures, []);
  });
});

test('custom sticks announce the game caption, including a relabel and the default when removed', browser, async t => {
  await fixture(t, async ({ driver, host }) => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: 'Sky' });
    const { playerId } = await phone.ready();
    const pad = { kind: 'gamepad', layout: 'compact', move: 'stick', captions: { 'stick.left': 'PADDLE' } };
    const parts = { left: 'stick', right: 'none', shoulders: 'none' };
    await view(phone, host, playerId, { ...pad, id: 'standard' });
    assert.equal((await phone.control('stick.left')).label, 'PADDLE');
    await view(phone, host, playerId, { ...pad, parts, id: 'custom' });
    assert.equal((await phone.control('stick.left')).label, 'PADDLE');
    await view(phone, host, playerId, { ...pad, parts, id: 'renamed', captions: { 'stick.left': 'AIM' } });
    assert.equal((await phone.control('stick.left')).label, 'AIM');
    await view(phone, host, playerId, { ...pad, parts, id: 'no-caption', captions: {} });
    assert.equal((await phone.control('stick.left')).label, 'Left analog stick');
    await view(phone, host, playerId, { ...pad, parts: { ...parts, right: 'stick' }, id: 'both',
      captions: { 'stick.left': 'DRIVE', 'stick.right': 'LOOK' } });
    assert.equal((await phone.control('stick.left')).label, 'DRIVE');
    assert.equal((await phone.control('stick.right')).label, 'LOOK');
  });
});
