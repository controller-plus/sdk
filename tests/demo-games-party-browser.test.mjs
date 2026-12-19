import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir,writeFile} from 'node:fs/promises';
import * as midnight from '../examples/games/vampire.mjs';
import * as ink from '../examples/games/drawing.mjs';
import {startPartyGame} from './demo-games-party-fixture.mjs';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';

const chrome=await findChrome();
const captureRoot=process.env.CONTROLLER_PLUS_PARTY_CAPTURES;
const shown=async(phone,text)=>waitFor(async()=>JSON.stringify((await phone.snapshot()).view).includes(text));
async function capture(name,page,phones,app){
 if(!captureRoot)return;
 await mkdir(captureRoot,{recursive:true});
 await waitFor(async()=>(await page.evaluate('window.snapshotKey'))===JSON.stringify(app.state.public),{message:'The shared screen did not render the latest game snapshot'});
 await page.evaluate('document.fonts.ready');
 await page.screenshot(path.join(captureRoot,name+'-game.png'));
 for(let i=0;i<phones.length;i++)await phones[i].screenshot(path.join(captureRoot,`${name}-phone${i+1}.png`));
 await writeFile(path.join(captureRoot,name+'.json'),JSON.stringify({public:app.state.public,phones:await Promise.all(phones.map(p=>p.snapshot())),events:app.events},null,2));
}
async function open(driver,app,count,mode='surface'){
 const phones=[],seats=[];
 for(let i=0;i<count;i++){
  const phone=await driver.openPhone(app.host.credentials().joinURL,{name:['Ada','Bo','Cy','Dee'][i],mode:i%2?'wheel':'flight'});
  phones.push(phone);seats.push(await phone.ready());
 }
 app.start(seats.map((s,i)=>({id:s.playerId,name:['Ada','Bo','Cy','Dee'][i]})),Object.fromEntries(seats.map(s=>[s.playerId,mode])));
 return {phones,ids:seats.map(s=>s.playerId)};
}
async function choose(app,phone,id,target){
 await waitFor(async()=>(await phone.controls()).some(c=>c.id==='commit'));
 const before=app.events.length;await phone.tap('p-'+target);await phone.tap('commit');
 await waitFor(()=>app.events.slice(before).some(e=>e.playerId===id&&e.accepted));
}
async function padTap(app,phone,id,button,index){
 const before=app.inputEvents.length;
 await phone.press(button);await waitFor(()=>app.inputEvents.slice(before).some(e=>e.playerId===id&&e.input.buttons[index]>.5));
 await phone.release(button);await waitFor(()=>app.inputs.get(id)?.buttons[index]===0);
}

async function keyDown(app,page,id,key){
 const before=app.inputEvents.length;await page.evaluate(`window.keyboardSeat=${JSON.stringify(id)}`);
 await page.send('Input.dispatchKeyEvent',{type:'keyDown',key,code:key===' '?'Space':key});
 await waitFor(()=>app.inputEvents.length>before);
}
async function keyUp(app,page,key){
 const before=app.inputEvents.length;await page.send('Input.dispatchKeyEvent',{type:'keyUp',key,code:key===' '?'Space':key});
 await waitFor(()=>app.inputEvents.length>before);
}
async function keyTap(app,page,id,key){await keyDown(app,page,id,key);await keyUp(app,page,key);}

test('Midnight Table phones: a moving finger, a tie, a night resume, a turned card and a village ending', {skip:!chrome&&'Chrome is absent',timeout:90000},async t=>{
 const app=await startPartyGame(midnight);t.after(()=>app.close());
 await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const {phones,ids}=await open(driver,app,4),page=await driver.openPage(app.origin+'/',{width:1280,height:900});
  assert.equal(app.state.public.players.length,5,'a guest fills the fifth seat');
  await shown(phones[0],'Point at your suspect');assert.equal((await phones[0].snapshot()).view.kind,'surface','best surface replaces a saved flight mode');
  const reveal=(await phones[0].controls()).find(c=>c.kind==='reveal');assert.ok(reveal);await phones[0].press(reveal.id);
  await capture('midnight-private-role',page,[phones[0]],app);await phones[0].release();
  await choose(app,phones[0],ids[0],ids[1]);await shown(phones[0],'You point at Bo');
  await choose(app,phones[0],ids[0],ids[2]);await shown(phones[0],'You point at Cy');assert.equal(app.state.public.points[ids[0]],ids[2]);
  await capture('midnight-day1-pointed',page,[phones[0]],app);
  // A ring of fingers is a tie: nobody leaves.
  for(let i=1;i<4;i++)await choose(app,phones[i],ids[i],ids[(i+1)%4]);
  await choose(app,phones[0],ids[0],ids[1]);
  app.advance();assert.equal(app.state.public.verdict.reason,'tie');for(const p of phones)await shown(p,'A tie');
  app.advance();await shown(phones[0],'CHOOSE');
  // Ada watches the guest: if Ada is the vampire, only the guest leaves the table.
  await choose(app,phones[0],ids[0],'cpu-guest1');await shown(phones[0],'Choice sent');
  await phones[0].disconnect();await waitFor(()=>!app.host.players.get(ids[0]).socket);
  app.advance();app.advance();
  assert.equal(app.state.public.round,2);assert.equal(app.state.public.phase,'day');
  const offline=await phones[0].snapshot();assert.equal(offline.connected,false);assert.ok(JSON.stringify(offline.view).includes('Choice sent'),'without delivery an old phase receipt remains visible');
  await capture('midnight-day2-offline',page,[phones[0],phones[1]],app);
  await phones[0].reconnect();await shown(phones[0],'Point at your suspect');assert.ok(!JSON.stringify((await phones[0].snapshot()).view).includes('Choice sent'));
  // Everyone leaves and resumes in a live day. Seats, roles and pointing survive.
  await choose(app,phones[1],ids[1],ids[3]);
  for(let i=1;i<4;i++){await phones[i].disconnect();await phones[i].reconnect();await shown(phones[i],'Point at your suspect');}
  assert.equal(app.state.public.points[ids[1]],ids[3]);
  app.advance();app.advance();await shown(phones[0],'CHOOSE');
  const vampire=Object.keys(app.state.secret.roles).find(id=>app.state.secret.roles[id]==='vampire'),victim=ids.find(id=>id!==vampire&&app.state.public.alive.includes(id));
  if(ids.includes(vampire))await choose(app,phones[ids.indexOf(vampire)],vampire,victim);else assert.ok(midnight.event(app.state,vampire,'choose',{target:victim}));
  app.advance();app.sync(false);await shown(phones[ids.indexOf(victim)],'You are out');
  assert.equal(app.state.public.known[victim],app.state.secret.roles[victim],'the taken player\'s card turns on the table');
  await phones[ids.indexOf(victim)].reload();await shown(phones[ids.indexOf(victim)],'You are out');
  await capture('midnight-dawn-taken',page,[phones[ids.indexOf(victim)]],app);
  app.advance();
  for(const id of app.state.public.alive)if(id!==vampire&&ids.includes(id))await choose(app,phones[ids.indexOf(id)],id,vampire);
  app.advance();assert.equal(app.state.public.verdict.out,vampire);app.advance();
  assert.equal(app.state.public.result.winner,'village');for(const p of phones)await shown(p,'The village wins');
  await capture('midnight-village-win',page,[phones[0]],app);
  for(const p of phones){assert.deepEqual(p.errors(),[]);const feedback=await p.feedback();assert.ok(feedback.some(f=>f.frame.mode==='rumble'&&f.result));assert.ok(feedback.some(f=>f.frame.mode==='cue'&&f.result));}
  assert.deepEqual(page.errors(),[]);assert.deepEqual(app.errors,[]);
 });
});

test('Midnight Table plain gamepad: role LCD, directional selection, pointing and a complete vampire win', {skip:!chrome&&'Chrome is absent',timeout:60000},async t=>{
 const app=await startPartyGame(midnight);t.after(()=>app.close());
 await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const {phones,ids}=await open(driver,app,3,'gamepad'),page=await driver.openPage(app.origin+'/',{width:1280,height:900});
  for(const p of phones){await p.setSetting('mode','gamepad');await waitFor(async()=>(await p.controls()).some(c=>c.id==='face.south'));}
  await phones[0].press('face.east');await shown(phones[0],app.state.secret.roles[ids[0]].toUpperCase());await phones[0].release();
  await keyDown(app,page,ids[0],'Shift');await shown(phones[0],app.state.secret.roles[ids[0]].toUpperCase());await keyUp(app,page,'Shift');
  await keyTap(app,page,ids[0],'ArrowRight');await keyTap(app,page,ids[0],' ');assert.ok(app.state.public.points[ids[0]],'host keyboard points');
  const before=app.state.public.points[ids[0]];
  await padTap(app,phones[0],ids[0],'dpad.right',15);await padTap(app,phones[0],ids[0],'face.south',0);assert.notEqual(app.state.public.points[ids[0]],before,'the D-pad moves the finger');
  const vampire=Object.keys(app.state.secret.roles).find(id=>app.state.secret.roles[id]==='vampire');
  const aim=async target=>{for(const id of app.state.public.alive.filter(id=>ids.includes(id)&&id!==target)){const phone=phones[ids.indexOf(id)];while(app.state.secret.pad[id]?.target!==target)await padTap(app,phone,id,'dpad.right',15);await padTap(app,phone,id,'face.south',0);}};
  while(app.state.public.phase!=='end'){
   const s=app.state.public;
   if(s.phase==='day')await aim(s.alive.find(id=>id!==vampire&&(!ids.includes(id)||s.alive.filter(x=>ids.includes(x)&&x!==id).length>=2)));
   else if(s.phase==='night'){const prey=s.alive.find(id=>id!==vampire);if(ids.includes(vampire)){const phone=phones[ids.indexOf(vampire)];while(app.state.secret.pad[vampire]?.target!==prey)await padTap(app,phone,vampire,'dpad.right',15);await padTap(app,phone,vampire,'face.south',0);}else midnight.event(app.state,vampire,'choose',{target:prey});}
   app.advance();
  }
  assert.equal(app.state.public.result.winner,'vampires');await shown(phones[0],'The vampire wins');
  await capture('midnight-gamepad-vampire-win',page,[phones[0]],app);
  for(const p of phones)assert.deepEqual(p.errors(),[]);assert.deepEqual(app.errors,[]);
 });
});

async function drawLine(phone){
 const paper=(await phone.controls()).find(c=>c.id==='paper');assert.ok(paper);
 const [x,y,w,h]=paper.rect;
 await phone.touch('touchStart',[{id:31,point:[x+w*.2,y+h*.3]}]);
 for(let i=1;i<=6;i++)await phone.touch('touchMove',[{id:31,point:[x+w*(.2+i*.08),y+h*(.3+i*.04)]}]);
 await phone.touch('touchEnd',[]);
}
async function guessSurface(phone,word){for(const letter of word)await phone.tap('char:'+letter);await phone.tap('enter:');}

test('Ink Heist surfaces: a private pick, every tool, private words, drawing resume, guess resume, turn swap and final result', {skip:!chrome&&'Chrome is absent',timeout:90000},async t=>{
 const app=await startPartyGame(ink,{options:{rounds:2,roundSeconds:120}});t.after(()=>app.close());
 await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const {phones,ids}=await open(driver,app,2),page=await driver.openPage(app.origin+'/',{width:1280,height:900});
  for(let round=1;round<=2;round++){
   const ai=ids.indexOf(app.state.public.artist),di=1-ai,artist=phones[ai],detective=phones[di];
   await shown(artist,'Pick a word to draw');await shown(detective,'is picking a word');
   for(const w of app.state.secret.choices)assert.ok(!JSON.stringify((await detective.snapshot()).view).toLowerCase().includes(w));
   await waitFor(async()=>(await artist.controls()).some(c=>c.id==='word-0'));await artist.tap('word-0');await waitFor(()=>app.state.public.phase==='play');
   await shown(artist,app.state.secret.prompt);await waitFor(async()=>(await detective.controls()).some(c=>c.id==='enter:'));
   assert.ok(!JSON.stringify((await detective.snapshot()).view).includes(app.state.secret.prompt));
   if(round===1){
    // All colours and widths reach the authoritative page; tools retain their own selection.
    for(let color=0;color<6;color++){
     await artist.tap('ink-'+color);await artist.tap('width-'+[2,4,8][color%3]);await drawLine(artist);
     await waitFor(()=>app.state.public.canvas.length===color+1);
     assert.equal(app.state.public.canvas.at(-1).color,['#292d37','#e7604e','#eebc42','#4c9a75','#417ac5','#9867b5'][color]);
     assert.equal(app.state.public.canvas.at(-1).width,[2,4,8][color%3]);
    }
    const inkBefore=app.state.public.ink;await artist.tap('undo');await waitFor(()=>app.state.public.canvas.length===5);assert.ok(app.state.public.ink>inkBefore);
    await artist.tap('clear');await waitFor(()=>app.state.public.canvas.length===0);assert.equal(app.state.public.ink,600);
    await drawLine(artist);await waitFor(()=>app.state.public.canvas.length===1);
    await capture('ink-drawing-tools',page,[artist,detective],app);
    const count=app.state.public.canvas[0].points.length;await artist.disconnect();await artist.reconnect();await shown(artist,app.state.secret.prompt);
    await artist.reload();await shown(artist,app.state.secret.prompt);await drawLine(artist);await waitFor(()=>app.state.public.canvas.length===2);assert.equal(app.state.public.canvas[0].points.length,count);
    await artist.tap('undo');await waitFor(()=>app.state.public.canvas.length===1);
    await detective.disconnect();await detective.reconnect();await waitFor(async()=>(await detective.controls()).some(c=>c.id==='enter:'));
    await capture('ink-resumed-page',page,[artist,detective],app);
   }else{await drawLine(artist);await waitFor(()=>app.state.public.canvas.length===1);}
   if(round===2){for(const letter of 'zzz')await detective.tap('char:'+letter);await detective.tap('enter:');await waitFor(()=>app.state.public.chatter.some(c=>c.text==='zzz'));await shown(detective,'Not it');app.tick(.8);}
   await guessSurface(detective,app.state.secret.prompt);await waitFor(()=>app.state.public.phase==='reveal');
   await shown(detective,app.state.public.answer);await capture(`ink-reveal-${round}`,page,[detective],app);app.tick(5.01);
  }
  assert.equal(app.state.public.result.won,true);for(const p of phones)await shown(p,'You came');
  assert.equal(app.state.public.result.gallery.length,2);
  await capture('ink-complete',page,phones,app);
  for(const p of phones){assert.deepEqual(p.errors(),[]);const f=await p.feedback();assert.ok(f.some(f=>f.frame.mode==='rumble'&&f.result));assert.ok(f.some(f=>f.frame.cue==='game.pickup'&&f.result));}
  assert.deepEqual(page.errors(),[]);assert.deepEqual(app.errors,[]);
 });
});

test('Ink Heist plain gamepad: pick, draw, undo, clear, type, delete, guess and finish both turns', {skip:!chrome&&'Chrome is absent',timeout:90000},async t=>{
 const app=await startPartyGame(ink,{options:{rounds:2,roundSeconds:120}});t.after(()=>app.close());
 await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const {phones,ids}=await open(driver,app,2,'gamepad'),page=await driver.openPage(app.origin+'/',{width:1280,height:900});
  for(const p of phones){await p.setSetting('mode','gamepad');await waitFor(async()=>(await p.controls()).some(c=>c.id==='face.south'));}
  for(let round=1;round<=2;round++){
   const ai=ids.indexOf(app.state.public.artist),di=1-ai,artist=phones[ai],detective=phones[di],artistId=ids[ai],detectiveId=ids[di];
   await shown(artist,'PICK');await padTap(app,artist,artistId,'dpad.right',15);await padTap(app,artist,artistId,'face.south',0);
   assert.equal(app.state.public.phase,'play');assert.equal(app.state.secret.prompt,app.state.secret.choices[1]);
   await artist.press('face.south');await waitFor(()=>app.inputs.get(artistId)?.buttons[0]===1);await artist.press('dpad.right');app.tick(.4);await artist.release();
   await waitFor(()=>app.state.public.canvas.length>0&&app.inputs.get(artistId)?.buttons[0]===0);
   await padTap(app,artist,artistId,'face.east',1);assert.equal(app.state.public.canvas.length,0);
   await padTap(app,artist,artistId,'face.south',0);await padTap(app,artist,artistId,'menu.start',9);assert.equal(app.state.public.canvas.length,0);
   await padTap(app,detective,detectiveId,'face.south',0);await padTap(app,detective,detectiveId,'face.east',1);assert.equal(app.state.secret.pad[detectiveId].text,'');
   for(const letter of app.state.secret.prompt){
    const target=letter.charCodeAt(0)-97;
    while(app.state.secret.pad[detectiveId].letter!==target){const diff=(target-app.state.secret.pad[detectiveId].letter+26)%26;await padTap(app,detective,detectiveId,diff<=13?'dpad.right':'dpad.left',diff<=13?15:14);}
    await padTap(app,detective,detectiveId,'face.south',0);
   }
   await capture(`ink-gamepad-typed-${round}`,page,[artist,detective],app);
   await padTap(app,detective,detectiveId,'menu.start',9);assert.equal(app.state.public.phase,'reveal');app.tick(5.01);
  }
  assert.equal(app.state.public.result.won,true);await shown(phones[0],app.state.public.result.winner?'wins!':'A tie!');await capture('ink-gamepad-complete',page,phones,app);
  for(const p of phones)assert.deepEqual(p.errors(),[]);assert.deepEqual(app.errors,[]);
 });
});


test('Ink Heist keyboard: drawing, editing and letter selection play both turns to a win; a fresh seat waits for the next game', {skip:!chrome&&'Chrome is absent',timeout:90000},async t=>{
 const app=await startPartyGame(ink,{options:{rounds:2,roundSeconds:120}});t.after(()=>app.close());
 await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const {phones,ids}=await open(driver,app,2,'keyboard'),page=await driver.openPage(app.origin+'/',{width:1280,height:900});
  for(const p of phones)await p.setSetting('mode','gamepad');
  for(let round=1;round<=2;round++){
   const artist=app.state.public.artist,detective=ids.find(id=>id!==artist);
   await keyTap(app,page,artist,' ');assert.equal(app.state.public.phase,'play','Space picks the highlighted word');
   await keyDown(app,page,artist,'ArrowRight');await keyDown(app,page,artist,' ');app.tick(.2);await keyUp(app,page,' ');await keyUp(app,page,'ArrowRight');
   assert.ok(app.state.public.canvas.length);await keyTap(app,page,artist,'Backspace');assert.equal(app.state.public.canvas.length,0);
   await keyTap(app,page,artist,' ');await keyTap(app,page,artist,'Enter');assert.equal(app.state.public.canvas.length,0);
   await keyTap(app,page,detective,' ');await keyTap(app,page,detective,'Backspace');assert.equal(app.state.secret.pad[detective].text,'');
   for(const letter of app.state.secret.prompt){
    const target=letter.charCodeAt(0)-97;
    while(app.state.secret.pad[detective].letter!==target){const diff=(target-app.state.secret.pad[detective].letter+26)%26;await keyTap(app,page,detective,diff<=13?'ArrowRight':'ArrowLeft');}
    await keyTap(app,page,detective,' ');
   }
   await keyTap(app,page,detective,'Enter');assert.equal(app.state.public.phase,'reveal');app.tick(5.01);
  }
  assert.equal(app.state.public.result.won,true);await shown(phones[0],app.state.public.result.winner?'wins!':'A tie!');await capture('ink-keyboard-complete',page,phones,app);
  app.host.remove(ids[1]);await waitFor(()=>!app.host.players.has(ids[1]));await phones[1].close();
  const returning=await driver.openPhone(app.host.credentials().joinURL,{name:'Bo'}),seat=await returning.ready();
  assert.notEqual(seat.playerId,ids[1]);await shown(returning,'You join the next game.');
  assert.deepEqual(returning.errors(),[]);assert.deepEqual(page.errors(),[]);assert.deepEqual(app.errors,[]);
 });
});
