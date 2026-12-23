import test from 'node:test';
import assert from 'node:assert/strict';
import {centreCue,createCentreHold} from '../web/remote-centre-feedback.mjs';
import {createPressFeedback} from '../web/press-feedback.mjs';
import {visiblePhoneSides} from '../web/remote-motion-glass.mjs';
import {orientations} from './remote-fixes-fixture.mjs';
const held={centred:true,tiltOff:0,headingOff:0};
test('centre footer uses 12 in, 18 out, and both turn directions',()=>{
 let cue='upright';
 for(const [tilt,heading,expected] of [[15,30,'upright'],[12,30,'left'],[18,30,'left'],[18.01,30,'upright'],[15,30,'upright'],[12,-30,'right']]){
  cue=centreCue({centred:false,tiltOff:tilt,headingOff:heading},cue);assert.equal(cue,expected);
 }
 assert.equal(centreCue(held,cue),'centred');
});
test('centre ticks once at 150 ms and rearms outside centre',()=>{
 const f=createCentreHold();for(const t of [0,50,100,149])assert.equal(f.update(held,t),false);
 assert.equal(f.update(held,150),true);assert.equal(f.update(held,200),false);
 f.update({centred:false},210);assert.equal(f.update(held,220),false);assert.equal(f.update(held,370),true);
});
test('a swing through centre, missing samples and previews do not tick',()=>{
 const f=createCentreHold();for(let i=0;i<20;i++)assert.equal(f.update({centred:i%2===0},i*100),false);
 for(let i=20;i<30;i++)assert.equal(f.update(held,i*100,true),false);
 assert.equal(f.update(held,3000),false);assert.equal(f.update(held,4000),false);assert.equal(f.update(held,4150),true);
 assert.equal(f.update(held,10),false);assert.equal(f.update(held,160),true);
 f.reset();assert.equal(f.update(held,300),false);
});
test('centre haptic obeys vibration setting without playing sound',()=>{
 const pulses=[];let sounds=0;
 class Audio {state='running';sampleRate=44100;createBuffer(){return {copyToChannel(){}};}createBufferSource(){sounds++;return {connect(){},start(){}};}}
 const f=createPressFeedback({read:()=>null,write:()=>{},vibrate:ms=>pulses.push(ms),AudioContextImpl:Audio});f.unlock();
 f.haptics=0;f.tap();assert.deepEqual(pulses,[]);f.haptics=2;f.tap();assert.equal(pulses.length,1);assert.equal(sounds,0);
});
test('key sounds come back after a call or a locked screen',()=>{
 // Browsers start sound suspended; an iPhone also interrupts it, and only resume() brings it back.
 let sounds=0,audio;
 class Audio {constructor(){audio=this;}state='suspended';sampleRate=44100;resume(){this.state='running';return Promise.resolve();}
  createBuffer(){return {copyToChannel(){}};}createBufferSource(){return {connect(){},start(){sounds++;}};}}
 const f=createPressFeedback({read:()=>null,write:()=>{},vibrate:null,AudioContextImpl:Audio});
 for(const state of ['suspended','interrupted']){
  f.unlock();audio.state=state;f.press();assert.equal(sounds,0,state+' plays nothing');
  f.unlock();f.press();assert.equal(sounds,1,'the next touch brings sound back from '+state);sounds=0;
 }
});
test('512 orientations expose at most three sides and never an opposite pair',()=>{
 for(const q of orientations()){const sides=visiblePhoneSides(q);assert.ok(sides.length>=1&&sides.length<=3);for(const [a,b]of [[0,5],[1,3],[2,4]])assert.ok(!(sides.includes(a)&&sides.includes(b)));}
});
