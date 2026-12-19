import test from 'node:test';
import assert from 'node:assert/strict';
import {FINISHES,FINISH_SHELVES,padTheme} from '../web/finish-catalogue.mjs';
import {PARTS,SCREENS,EFFECTS,matchedLook,finishOf,needsPro,validPart,mixTheme,contrast,createLookStore,mixRows,candidateLook,settingAllows,cleanSavedLooks,surpriseLook} from '../web/look-mix.mjs';
test('matched finishes preserve palettes, free order, parts and entitlement',()=>{
 assert.deepEqual(FINISH_SHELVES[0].finishes,['classic','brick','graphite','snow','sand','slate','olive']);
 for(const id of FINISHES){const look=matchedLook(id);assert.equal(finishOf(look),id);assert.equal(needsPro(look),!FINISH_SHELVES[0].finishes.includes(id));const {bodyId,...theme}=mixTheme(look);assert.deepEqual(theme,padTheme(id));}
 assert.deepEqual(matchedLook('classic_dual'),matchedLook('classic'));
 for(const s of SCREENS)assert(contrast(s.lcd,s.ink)>=7,s.id);
 for(const effect of new Set(FINISHES.map(id=>padTheme(id).fx)))assert(EFFECTS.includes(effect));
 const rows=[{id:'finish',value:'classic'},...mixRows(matchedLook())];
 assert.equal(finishOf(candidateLook(rows,{'look-buttons':'brick'})),'mix');
 assert.equal(needsPro(candidateLook(rows,{'look-screen':'green'})),true);
 assert.equal(finishOf(candidateLook(rows,{finish:'brick'})),'brick');
});
test('wire grammars and saved metadata are bounded, custom colours need an advertised grammar',()=>{
 assert(validPart('body','#ff0055'));assert(!validPart('body','#ff005599'));assert(!validPart('body','#FF0055'));
 assert(validPart('buttons','#ff0055,#ffffff,#000000,#aabbcc'));assert(!validPart('buttons','#ff0055'));
 for(const part of PARTS)assert(!validPart(part,'<script>'));
 const row=mixRows(matchedLook())[0];assert(settingAllows(row,'#aabbcc'));assert(!settingAllows({...row,custom:undefined},'#aabbcc'));assert(!settingAllows({...row,options:[['invalid','Invalid']]},'invalid'));
 assert.deepEqual(cleanSavedLooks([{id:'saved-1',name:'Name',...matchedLook()},{id:'saved-1',name:'Duplicate',...matchedLook()},{id:'saved-7',name:'Extra',...matchedLook()}]).map(l=>l.name),['Name']);
});
test('free preview restarts, rolls back without persisting, free selection cancels, and saved mixes survive reload',()=>{
 const data=new Map(),events=[],changes=[],timers=new Map();let serial=0;
 const options={read:k=>data.get(k),write:(k,v)=>data.set(k,v),track:(...v)=>events.push(v),change:(...v)=>changes.push(v),later:(fn,ms)=>{assert.equal(ms,4000);timers.set(++serial,fn);return serial;},cancel:id=>timers.delete(id)};
 const store=createLookStore(options),first={...matchedLook(),buttons:'lagoon'};
 store.choose(first);assert.equal(data.size,0);assert.equal(timers.size,1);
 store.set({'look-body':'slate'});assert.equal(timers.size,1);assert.equal(store.look.buttons,'lagoon');[...timers.values()][0]();assert.deepEqual(store.look,matchedLook());
 store.choose(first);const capture=store.look;[...timers.values()][0]();assert(store.save('Sea glass',undefined,capture));assert.equal(store.saved.length,1);assert.equal(events.at(-1)[0],'look_saved');assert(!('name' in events.at(-1)[1]));
 store.choose(matchedLook('brick'));assert.equal(timers.size,0);assert.equal(data.get('controller-skin'),'brick');
 const reload=createLookStore(options);assert.deepEqual(reload.look,matchedLook('brick'));reload.set({finish:'saved-1'});assert.equal(reload.look.buttons,'lagoon');
 for(let i=0;i<5;i++)assert(reload.save('Look '+i));assert.equal(reload.save('Seventh'),false);assert(reload.save('Replacement','saved-2'));assert.equal(reload.saved.length,6);
 assert(events.some(e=>e[0]==='look_mix_preview'));assert(events.some(e=>e[0]==='look_mix_set'));reload.destroy();store.destroy();
});
test('Pro persists mixed parts and surprise always composes readable controls',()=>{
 const data=new Map(),store=createLookStore({pro:()=>true,read:k=>data.get(k),write:(k,v)=>data.set(k,v)});
 store.set({'look-body':'#777777','look-buttons':'#777777,#777777,#777777,#777777','look-screen':'paper','look-effect':'neon'});
 const t=mixTheme(store.look);assert(t.buttonRims.every(Boolean));assert(t.dpadRim);assert(t.stickRim);
 assert.equal(createLookStore({pro:()=>true,read:k=>data.get(k)}).look.body,'#777777');
 assert.equal(createLookStore({read:k=>data.get(k)}).look.body,'classic');
 assert.equal(createLookStore({read:k=>k==='controller-skin'?'lava':null}).look.body,'classic');
 for(let i=0;i<300;i++){const look=surpriseLook(),t=mixTheme(look);for(let j=0;j<4;j++)assert(contrast(t.buttons[j],t.labels[j])>=4.5);assert(contrast(t.lcd,t.ink)>=7);}
 store.destroy();
});
