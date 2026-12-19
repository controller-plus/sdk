import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import * as remote from '../src/remote.mjs';
import {validateRemoteView} from '../src/protocol.mjs';
const rad=Math.PI/180;
const ready=(heading=0,lean=0)=>remote.multiplyQuaternion([0,0,Math.sin(-heading*rad/2),Math.cos(heading*rad/2)],remote.browserOrientation({alpha:0,beta:90-lean,gamma:0}));
const pose=(heading=0,lean=0,rate=0)=>({orientation:ready(heading,lean),gyro:[0,0,rate*rad],accel:[0,0,0]});
test('one shared centre definition, signed degrees and hysteresis',()=>{
  assert.equal(typeof remote.remoteCentre,'function');
  for(const v of JSON.parse(readFileSync(new URL('../testing/remote-centre-vectors.json',import.meta.url)))) {
    const actual=remote.remoteCentre(v.pose,v.options);
    for(const key of ['centred','still'])assert.equal(actual[key],v.expected[key],v.name+' '+key);
    for(const key of ['tiltOff','headingOff'])assert.ok(Math.abs(actual[key]-v.expected[key])<1e-6,v.name+' '+key);
  }
  assert.equal(remote.remoteCentre(pose(15),{centred:true}).centred,true);
  assert.equal(remote.remoteCentre(pose(15)).centred,false);
  assert.equal(remote.remoteCentre(pose(19),{centred:true}).centred,false);
  assert.equal(remote.remoteCentre(null).centred,false);
  assert.deepEqual(remote.remoteCentre({orientation:Array(4)}),{centred:false,tiltOff:180,headingOff:180,still:false});
});
test('opt-in easing settles drift only after a stable ready return and agrees with the lamp',()=>{
  const d=new remote.RemoteMotion();d.autoCentre=true;
  let t=0;
  const run=(heading,lean,rate,seconds=1)=>{let out;for(let i=0;i<seconds*100;i++){out=d.sample({t:t+=10,...pose(heading,lean,rate)});if(out.centre?.easing)assert.equal(out.centre.centred,true);}return out;};
  run(0,0,0);d.center(t);run(0,30,20,.2);const before=d.anchor[0];
  run(8,0,0,.5);assert.equal(d.anchor[0],before,'wait 0.6 seconds');
  const out=run(8,0,0,1);assert.ok(Math.abs(d.anchor[0]-before)>.1);assert.ok(Math.abs(out.centre.headingOff)<.1);
  const defaultMotion=new remote.RemoteMotion();defaultMotion.sample({t:0,...pose()});defaultMotion.center(0);
  defaultMotion.sample({t:1000,...pose(8)});assert.equal(defaultMotion.anchor[0],0,'opt-in only');
});
test('off-centre aiming, slow deliberate turns and long noisy rallies retain every real turn',()=>{
  const d=new remote.RemoteMotion();d.autoCentre=true;let t=0;
  d.sample({t:t+=10,...pose()});d.center(t);const start=d.anchor[0];
  for(let i=0;i<1000;i++)d.sample({t:t+=10,...pose(i*.015,0,1.5)});
  assert.equal(d.anchor[0],start,'a 1.5 degree/s turn is never eaten');
  for(let rally=0;rally<100;rally++){
    for(let i=0;i<80;i++)d.sample({t:t+=10,...pose(8+Math.sin(i)*.3,0,20)});
    assert.equal(d.anchor[0],start,'moving aim is never eased');
    for(let i=0;i<80;i++)d.sample({t:t+=10,...pose(25,0,0)});
    assert.equal(d.anchor[0],start,'held aim outside centre is never eased');
  }
});
test('view fields are bounded and optional',()=>{
  const v={kind:'remote',stick:true,buttons:[{id:'face.south',label:'Swing'}],centre:{prompt:'Top up, screen to you'},autoCentre:true};
  assert.equal(validateRemoteView(v),v);
  for(const hold of ['upright','point']){const held={...v,hold};assert.equal(validateRemoteView(held),held);}
  for(const stickHand of ['same','other']){const two={...v,stickHand};assert.equal(validateRemoteView(two),two);}
  for(const aimAt of [[.5,.5],[0,1],[.1,.14]]){const aiming={...v,aimAt};assert.equal(validateRemoteView(aiming),aiming);}
  for(const aimAt of [[1.2,.5],[-.1,0],[.5],[.5,.5,.5],[NaN,0],'middle',{u:.5,v:.5}])assert.throws(()=>validateRemoteView({...v,aimAt}),'aimAt '+JSON.stringify(aimAt));
  for(const bad of [{autoCentre:'yes'},{centre:{prompt:'x'.repeat(49)}},{centre:{prompt:'bad\nline'}},{hold:'flat'},{hold:true},{stickHand:'left'},{stickHand:true}])assert.throws(()=>validateRemoteView({...v,...bad}));
});

test('shared drift, held-aim, deliberate-turn and long-rally sequences replay every correction',async()=>{
 const {createCentreState,easeRemoteCentre}=await import('../src/remote-center.mjs');
 const cases=JSON.parse(readFileSync(new URL('../testing/remote-centre-sequences.json',import.meta.url)));
 for(const c of cases){const state=createCentreState();let total=0;for(const s of c.samples){const correction=easeRemoteCentre(state,s.pose,s.t,true);assert.ok(Math.abs(correction-s.correction)<1e-7,c.name);assert.ok(!correction||state.centred);total+=correction;}assert.ok(Math.abs(total-c.reference)<1e-7);}
 assert.equal(cases.find(c=>c.name==='slow-turn').reference,0);
 assert.ok(cases.find(c=>c.name==='drift-return').reference>7.9);
});
