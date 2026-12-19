import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { TrackpadGesture } from '../web/trackpad-gesture.mjs';
import { normalizeSurface, surface, trackpad } from '../src/surface.mjs';

const vectors=JSON.parse(await readFile(new URL('../testing/trackpad-vectors.json',import.meta.url)));
for(const fixture of vectors.cases)test(fixture.id,()=>{
 let now=0,serial=0;const timers=new Map(),frames=new Map(),events=[];
 const gesture=new TrackpadGesture({emit:(e,p)=>events.push([now,e,p]),clock:()=>now,
  later:(fn,ms)=>{const id=++serial;timers.set(id,{fn,at:now+ms});return id;},clearLater:id=>timers.delete(id),
  frame:fn=>{const id=++serial;frames.set(id,fn);return id;},clearFrame:id=>frames.delete(id)});
 const node={event:'pointer',clickEvent:'click',scrollEvent:'scroll',...(!fixture.legacy?{touchEvent:'touch'}:{})};
 for(const [t,op,id,x,y] of fixture.steps){now=t;
  if(op==='down')gesture.begin(id,node,[x,y]);else if(op==='move')gesture.move(id,[x,y]);else if(op==='up')gesture.end(id);
  else if(op==='tick'){for(const [id,v] of [...timers])if(v.at<=now){timers.delete(id);v.fn();}}
  else if(op==='flush'){const work=[...frames.values()];frames.clear();work.forEach(fn=>fn());}
  else gesture.cancel();
 }
 assert.equal(events.length,fixture.events.length,JSON.stringify(events));
 for(let i=0;i<events.length;i++){
  assert.deepEqual(events[i].slice(0,2),fixture.events[i].slice(0,2));
  assert.deepEqual(Object.keys(events[i][2]).sort(),Object.keys(fixture.events[i][2]).sort());
  for(const [k,v] of Object.entries(fixture.events[i][2]))typeof v==='number'?assert(Math.abs(events[i][2][k]-v)<1e-7):assert.equal(events[i][2][k],v);
 }
});
test('touchEvent stays optional, accepts only strings and truncates like other event names',()=>{
 const clean=value=>normalizeSurface(surface({id:'pad',root:trackpad(value)}).surface).root;
 assert.equal(clean({}).touchEvent,undefined);
 for(const touchEvent of ['',null,42,{},false])assert.equal(clean({touchEvent}).touchEvent,undefined);
 assert.equal(clean({touchEvent:'trackpad-touch'}).touchEvent,'trackpad-touch');
 assert.equal(clean({touchEvent:'x'.repeat(40)}).touchEvent,'x'.repeat(32));
});
