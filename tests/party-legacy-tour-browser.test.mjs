// The seven older party games played by a fixed script from the first second to their result
// screen, drawn by the shared host scene. Checks what a player reads from the sofa at each moment
// and the fixes from the November rescue (an honest loss screen, no stale banners, a visible
// retry line, a highlighted place off the podium). CONTROLLER_PLUS_TOUR_CAPTURES=dir saves pictures.
import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdir} from 'node:fs/promises';
import {findChrome,withControllerTest} from '../testing/index.mjs';
import {TOURS,tourServer,show} from './legacy-tour-fixture.mjs';

const chrome=await findChrome();
const captures=process.env.CONTROLLER_PLUS_TOUR_CAPTURES;
const words=labels=>labels.map(l=>l.text);
const has=(labels,text)=>labels.some(l=>l.text===text);
const sizeOf=label=>Number(/(\d+(?:\.\d+)?)px/.exec(label.font)?.[1]||0);

// What each moment must show; every game must reach its own result screen.
const EXPECT={
 'bumper-circuit':{countdown:['GET READY'],'final-lap':['FINAL LAP'],result:['VEX WINS!','Press START on your phone to play again.']},
 'sky-slalom':{rings:['RINGS'],result:['GOLD MEDAL!','Press START on your phone to play again.']},
 'orbit-crew':{mothership:['MOTHERSHIP'],result:['REACTOR SAVED']},
 'rally-court':{serve:['Your serve: tap Serve on your phone'],result:['BEST RALLY · 22 SHOTS','Tap Play again on your phone']},
 'midnight-table':{night:['NIGHT 1'],dawn:['DAWN'],result:['THE VILLAGE WINS','Play again from your phone']},
 'ink-heist':{guessed:['Ada guessed it!'],'you-draw':['Ada'],result:['THE GUARDS WOKE UP!','Play again from your phone']},
 'signal-vault':{wrong:['> 2 of 4 dials right. Fix the red ones.'],reversed:['READ RIGHT TO LEFT'],result:['VAULT OPEN','Play again from your phone']},
 'signal-vault-alarm':{result:['TOO MANY WRONG CODES','0/3 locks open · the alarm brought the guards','Play again from your phone']},
};

test('Older party games: a scripted player reaches every result screen, readable from the sofa',{skip:!chrome&&'Chrome is absent',timeout:300000},async()=>{
 const server=await tourServer();
 try{await withControllerTest({chromePath:chrome,tmpRoot:process.env.CONTROLLER_PLUS_TEST_TMP},async driver=>{
  const tv=await driver.openPage(server.origin+'/',{width:1280,height:720});await tv.waitFor('!!window.tour');
  if(captures)await mkdir(captures,{recursive:true});
  for(const [id,tour] of Object.entries(TOURS)){
   const seen={};
   await tour(async(run,name)=>{
    const labels=await show(tv,run);seen[name]={labels,state:run.public};
    if(captures)await tv.screenshot(path.join(captures,`${id}-${name}.png`));
   });
   for(const [name,texts] of Object.entries(EXPECT[id]||{})){assert.ok(seen[name],`${id}: no ${name} moment`);for(const text of texts)
    assert.ok(has(seen[name].labels,text),`${id} ${name}: "${text}" missing from ${JSON.stringify(words(seen[name].labels).slice(0,40))}`);}
   assert.equal(seen.result.state.phase,'end',id+' reaches its result screen');
   const result=seen.result.labels;
   if(id==='signal-vault'){
    // A crew that opens a twisted lock fast never sees that lock's banner over its win.
    assert.ok(!has(result,'IT ONLY FLASHES')&&!has(result,'RIGHT TO LEFT'),'no stale lock banner on the open vault');
   }
   if(id==='signal-vault-alarm'){
    // The verdict sits under the door, clear of the SIGNAL VAULT plate and the dials.
    const title=result.find(l=>l.text==='TOO MANY WRONG CODES');assert.ok(title.y>540,'the loss title sits under the door: '+title.y);
   }
   if(id==='bumper-circuit'){
    const me=result.find(l=>l.text==='4. Ada');assert.ok(me&&sizeOf(me)>=19,'the person off the podium reads their own place: '+me?.font);
   }
   if(id==='ink-heist'){
    // A lost solo heist ends on the alarm: no confetti in the heist's green.
    const confetti=await tv.evaluate('tour.pixels((r,g,b)=>Math.abs(r-0x4c)<12&&Math.abs(g-0xd3)<12&&Math.abs(b-0x8a)<12)');
    assert.equal(confetti,0,'no confetti on a lost heist');
   }
  }
  assert.deepEqual(tv.errors(),[]);
 });}finally{await server.close();}
});
