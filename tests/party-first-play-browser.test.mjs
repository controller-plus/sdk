// First play of the three party games, the way a newcomer meets them: the lobby deals nothing,
// START begins the game, and the first screen names exactly the keys the phone shows, on the
// phone and on the big screen.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir} from 'node:fs/promises';
import path from 'node:path';
import {findChrome,withControllerTest,waitFor} from '../testing/index.mjs';
import {reviewFixture} from './demo-review-fixture.mjs';
import {GAMES} from '../examples/games/index.mjs';

const chrome=await findChrome();
const captures=process.env.PARTY_FIRST_PLAY_CAPTURES;
const keyLabels=async phone=>(await phone.controls()).map(c=>String(c.label||'').toUpperCase());

test('Party first play: lobby, START, and a first screen that names the keys it shows',{skip:!chrome&&'Chrome is absent',timeout:120000},async()=>{
 const app=await reviewFixture();
 try{await withControllerTest({chromePath:chrome,timeoutMs:20000,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const tv=await driver.openPage(app.origin+'/tv',{width:1280,height:720});await tv.waitFor('!!window.demo');
  const phone=await driver.openPhone(app.host.credentials().joinURL,{name:'Ada',orientation:'landscape',width:844,height:390});
  const id=(await phone.ready()).playerId;
  const view=async()=>(await phone.snapshot()).view;
  const shot=async(page,name)=>{if(!captures)return;await mkdir(captures,{recursive:true});await page.evaluate('document.fonts.ready.then(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))))');await page.screenshot(path.join(captures,name+'.png'));};
  const tvText=async()=>{await tv.evaluate('demo.frame()');return (await tv.evaluate('demo.text')).join('\n');};
  for(const gameId of ['midnight-table','ink-heist','signal-vault']){
   const mod=GAMES[gameId];
   app.host.setView(id,mod.lobbyView(false,{mode:'surface'}));
   await waitFor(async()=>(await view())?.phase==='lobby');
   const lobby=await view();
   assert.equal(lobby.role,undefined);assert.equal(lobby.prompt,undefined);assert.equal(lobby.fragment,undefined);
   assert.ok((await phone.controls()).some(c=>c.id==='start-game'),gameId+': the lobby has START');
   await shot(phone,gameId+'-lobby');
   let g=null;const onEvent=e=>{if(e.playerId===id&&e.event==='start-game'&&!g)g=app.start(gameId,[{id,name:'Ada'}],{},77);};
   app.host.on('event',onEvent);
   try{await phone.tap('start-game');await waitFor(()=>g);}finally{app.host.off('event',onEvent);}
   await waitFor(async()=>(await view())?.phase===g.public.phase);
   if(gameId==='midnight-table'){
    const first=JSON.stringify((await view()).surface);
    assert.match(first,/Tap a name, then POINT/);assert.ok((await keyLabels(phone)).includes('POINT'),'the LCD names the POINT key it shows');
    assert.ok((await phone.controls()).some(c=>c.kind==='reveal'),'the role screen is covered until held');
    const text=await tvText();assert.match(text,/DAY 1/);assert.match(text,/Point at your suspect/);
    assert.doesNotMatch(text,/VOTE|Press START/,'the big screen names no key the phone lacks');
    // A newcomer can act at once: tap a guest, then POINT.
    const guest=(await phone.controls()).find(c=>c.id?.startsWith('p-'));await phone.tap(guest.id);await phone.tap('commit');
    await waitFor(()=>g.public.points[id]);assert.match(await tvText(),/EVERYONE HAS POINTED/);
   }else if(gameId==='ink-heist'){
    assert.match(JSON.stringify((await view()).surface),/Inky is picking a word/);
    assert.match(await tvText(),/INKY IS PICKING A WORD/);
    app.advance(2);await waitFor(async()=>(await phone.controls()).some(c=>c.id==='enter:'));
    assert.ok((await keyLabels(phone)).includes('GUESS'));
    const text=await tvText();assert.doesNotMatch(text,/Press START|keyboard/i);assert.ok(text.includes('Guesses show here'));
    for(const letter of 'zzz')await phone.tap('char:'+letter);await phone.tap('enter:');
    await waitFor(()=>g.public.chatter.some(c=>c.text?.startsWith('zz')));assert.match(await tvText(),/zz/,'a wrong guess shows on the big screen');
   }else{
    const first=JSON.stringify((await view()).surface);
    assert.match(first,/OPEN/);assert.ok((await keyLabels(phone)).includes('OPEN'));
    app.advance(1);const text=await tvText();
    assert.ok(text.includes('SYMBOL ORDER')&&text.includes('READ LEFT TO RIGHT'),'heading and direction are separate lines');
    for(const glyph of g.public.signal.glyphs)assert.ok(text.includes(glyph),'each symbol carries its name');
    assert.doesNotMatch(text,/Press START|Keyboard: arrows/);
    // Typing the code like a PIN opens the first lock within seconds.
    for(const d of g.secret.answer)await phone.tap('d'+d);await phone.tap('open');await waitFor(()=>g.public.locks===1);
   }
   await shot(phone,gameId+'-first');await tvText();await shot(tv,gameId+'-first-tv');
  }
  assert.deepEqual(phone.errors(),[]);assert.deepEqual(tv.errors(),[]);assert.deepEqual(app.errors,[]);
 });}finally{await app.close();}
});
