import test from 'node:test';
import assert from 'node:assert/strict';
import {hostRefusal,computerStatus,STATUS_CODES} from '../web/status.mjs';
test('a recoverable host refusal is plain text without generic recovery instructions',()=>{
 assert.deepEqual(hostRefusal({message:'This computer cannot type text from the phone.'}),{code:'C1',text:'This computer cannot type text from the phone.',action:'',level:'warning'});
 for(const message of ['',1,'x'.repeat(513),'bad\ntext','bad\u202etext'])assert.equal(hostRefusal({message}),null);
});
test('computer status lines name the computer',()=>{
 for(const code of ['G1','G2','J5','C1','N2','N3','N6','V3']){
  const words=computerStatus(code,STATUS_CODES[code]).join(' ');
  assert.match(words,/computer/i);assert.doesNotMatch(words,/\bgame\b|report the code/);
 }
});

test('legacy desktop action bursts retain every action and are cancelled at a boundary',async()=>{
 const {DesktopEventQueue}=await import('../web/desktop-events.mjs');let now=0,task=null;const sent=[],times=[];
 const q=new DesktopEventQueue({emit:f=>{sent.push(f.n);times.push(now)},now:()=>now,schedule:fn=>(task=fn,1),cancel:()=>{task=null}});
 for(let n=0;n<25;n++)q.send({n});assert.deepEqual(sent,[0]);
 for(let i=1;i<25;i++){now=i*70;const fn=task;task=null;fn();}
 assert.deepEqual(sent,Array.from({length:25},(_,i)=>i));assert(times.slice(1).every((t,i)=>t-times[i]>=70));
 q.send({n:99});q.reset();now+=1000;task?.();assert(!sent.includes(99));
 q.configure(100);q.send({n:100});q.send({n:101});assert.deepEqual(sent.slice(-2),[100,101]);
});
