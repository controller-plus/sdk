import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSurface, surface, lcd, keyboard, keys, column } from '../src/surface.mjs';
import { FEATURES, negotiateFeatures } from '../src/protocol.mjs';

test('quick LCD keys, live keyboard and repeat keys survive normalization; defaults stay collect-and-submit',()=>{
 const view=surface({id:'typing',root:column([lcd({quick:{id:'swap',label:'Use trackpad',icon:'trackpad',event:'swap',payload:{to:'trackpad'}}}),keyboard({input:{event:'typing'}}),keys([{id:'left',icon:'left',event:'key',repeat:true}])])});
 const n=normalizeSurface(view.surface).root.children;
 assert.deepEqual(n[0].quick,{id:'swap',label:'Use trackpad',icon:'trackpad',event:'swap',payload:{to:'trackpad'}});
 assert.deepEqual(n[1].input,{event:'typing'});
 assert.equal(n[2].keys[0].repeat,true);
 assert.equal(normalizeSurface(surface({id:'game',root:keyboard()}).surface).root.input,undefined);
 assert(FEATURES.includes('surface-quick'));assert(FEATURES.includes('surface-keyboard-live'));
 assert.deepEqual(negotiateFeatures(['surface-quick','surface-keyboard-live']),['surface-quick','surface-keyboard-live']);
});

import { liveKey, liveText } from '../src/keyboard-input.mjs';
const clusters = s => [...new Intl.Segmenter(undefined,{granularity:'grapheme'}).segment(s)].map(g=>g.segment);
test('live edits replay multilingual composition, preserve whitespace and never stop at the LCD limit',()=>{
 for(const letters of [['ㄱ','ㅏ','ㄴ','ㅏ'],['は','゛'],['क','ा','ि'],['e','\u0301'],['ش','م','س'],['👩‍💻','👍🏽']]) {
  let state={},remote='';
  for(const letter of letters) {const result=liveKey(state,{kind:'char',text:letter});state=result.state;const p=result.payload;if(p?.key==='Backspace')remote=clusters(remote).slice(0,-1).join('');else if(p)remote=clusters(remote).slice(0,clusters(remote).length-p.deleteBefore).join('')+p.text;}
  assert.equal(remote.normalize('NFC'),liveText(state));
 }
 let state={},remote='';for(let i=0;i<500;i++){const r=liveKey(state,{kind:'char',text:'a'});state=r.state;remote+=r.payload.text;}assert.equal(remote.length,500);assert.equal(liveText(state).length,64);
 state=liveKey(state,{kind:'space'}).state;assert(liveText(state).endsWith(' '));
 state=liveKey({}, {kind:'char',text:'ㄱ'}).state;state=liveKey(state,{kind:'ArrowLeft'}).state;const next=liveKey(state,{kind:'char',text:'ㅏ'});assert.equal(next.payload.deleteBefore,0);assert.equal(next.payload.text,'ㅏ');
 assert.deepEqual(liveKey({}, {kind:'delete'}).payload,{key:'Backspace'});
});

import {surfaceSteps} from '../web/surface-transition.mjs';
test('each old-screen step may throw and all later steps including installation still run',()=>{
 const warn=console.warn;console.warn=()=>{};
 try{for(let failure=0;failure<5;failure++) {const calls=[];surfaceSteps(Array.from({length:5},(_,i)=>()=>{calls.push(i);if(i===failure)throw Error('old screen')}));calls.push('new');assert.deepEqual(calls,[0,1,2,3,4,'new']);}}finally{console.warn=warn}
});
