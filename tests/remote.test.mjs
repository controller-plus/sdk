import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { RemoteMotion, createRemotePlayer, remotePointer, remoteAngles, remoteSwing, browserMotion, browserOrientation, rotateVector } from "../src/remote.mjs";
import { validateEvent, validateNotice, validateRemoteView } from "../src/protocol.mjs";
import { privateView } from "../src/instruments.mjs";
import { viewFor } from "../src/surface.mjs";
import { ConnectionDetails, STATUS_CODES, reportText, supportAddress, statusForError } from "../web/status.mjs";
import { NEUTRAL } from "../src/controls.mjs";

const vectors=JSON.parse(await readFile(new URL('../testing/motion-vectors/vectors.json',import.meta.url),'utf8'));
function close(actual,expected,tolerance=vectors.tolerance,path='value') {
  if(typeof expected==='number')assert.ok(Math.abs(actual-expected)<=tolerance,`${path}: ${actual} != ${expected}`);
  else if(Array.isArray(expected)){assert.equal(actual.length,expected.length,path);expected.forEach((v,i)=>close(actual[i],v,tolerance,`${path}[${i}]`));}
  else if(expected&&typeof expected==='object'){assert.deepEqual(Object.keys(actual).sort(),Object.keys(expected).sort(),path);for(const k of Object.keys(expected))close(actual[k],expected[k],tolerance,path+'.'+k);}
  else assert.equal(actual,expected,path);
}
for(const c of vectors.cases)test('Remote vectors: '+c.id,()=>{
  const detector=new RemoteMotion({hand:c.hand}),events=[];
  for(const [index,s] of c.samples.entries()){
    const result=s.center!==undefined?{events:[detector.center(s.center)],pointer:detector.pointer}:detector.sample(s);
    if(result)events.push(...result.events);
    for(const check of c.pointerChecks.filter(v=>v.index===index))close(result?.pointer,check.pointer);
    for(const check of (c.orientationChecks || []).filter(v=>v.index===index))close(result?.motion?.orientation,check.orientation,check.tolerance ?? vectors.tolerance);
    if(result?.motion){close(Math.hypot(...result.motion.orientation),1);assert.ok(result.pointer.every(v=>Math.abs(v)<=1));}
  }
  close(events,c.expectedEvents); for(const event of events)validateEvent(event);
});
test('sensors that start again have a new heading zero: the next sample is straight ahead and the centred tilt stays',()=>{
  const detector=new RemoteMotion(),read=(t,alpha,beta)=>detector.sample({t,orientation:browserOrientation({alpha,beta,gamma:0}),gyro:[0,0,0],accel:[0,0,0]});
  close(read(0,30,10).pointer,[0,0]);
  close(read(1000,30,19).pointer,[0,-.5]);                 // nine degrees up
  close(read(5000,30,10).pointer,[0,0]);                   // a gap alone keeps the centre
  detector.restart();
  const back=read(9000,-140,19);
  close(back.pointer,[0,-.5]);
  const top=rotateVector(back.motion.orientation,[0,1,0]);close(top[0],0);assert.ok(top[1]>.9);
  // CENTER before the first sample: that sample is the centre, in both directions.
  detector.restart();detector.center(9500);close(read(9600,77,40).pointer,[0,0]);
  detector.reset();close(read(1,5,5).pointer,[0,0]);
});
test('CENTER keeps gravity and removes heading through both upright poles, with either quaternion sign',()=>{
  for(const beta of [-110,-91,-90,-89,-80,80,89,90,91,110])for(const alpha of [-170,-90,0,90,170])for(const sign of [-1,1]) {
    const detector=new RemoteMotion(),q=browserOrientation({alpha,beta,gamma:0}).map(v=>v*sign);
    detector.sample({t:0,orientation:[0,0,0,1],gyro:[0,0,0],accel:[0,0,0]});
    detector.sample({t:10,orientation:q,gyro:[0,0,0],accel:[0,0,0]});detector.center(20);
    const out=detector.sample({t:30,orientation:q,gyro:[0,0,0],accel:[0,0,0]});
    const f=rotateVector(out.motion.orientation,[0,1,0]),g=rotateVector(out.motion.orientation,[0,0,-1]);
    const v=Math.hypot(f[0],f[1])>=Math.hypot(g[0],g[1])?f:g;
    close(v[0],0);assert.ok(v[1]>.7);
    close(out.pointer,[0,0]);
    // A world-Z rotation preserves every device axis's vertical component.
    for(const axis of [[1,0,0],[0,1,0],[0,0,1]])close(rotateVector(out.motion.orientation,axis)[2],rotateVector(q,axis)[2]);
  }
});
const remote={kind:'remote',hand:'right',stick:false,buttons:[{id:'face.south',label:'Swing'},{id:'face.east',label:'Lob'}]};
test('remote views and notices reject malformed data before JSON conversion',()=>{
  assert.deepEqual(validateRemoteView(remote),remote);
  for(const v of [{...remote,hand:'other'},{...remote,stick:0},{...remote,buttons:[]},{...remote,buttons:[remote.buttons[1]]},{...remote,buttons:[{id:'face.south',label:'a'.repeat(13)}]},{...remote,buttons:[{id:'face.south',label:'\n'}]}])assert.throws(()=>privateView(v),{code:'invalid_remote_view'});
  const notice={code:'D1',text:'Allow keys on the computer.',level:'warning'};
  assert.deepEqual(privateView({...remote,notice}).notice,notice);
  for(const n of [{...notice,code:'d1'},{...notice,code:'D100'},{...notice,text:'a'.repeat(161)},{...notice,level:'bad'}])assert.throws(()=>privateView({kind:'waiting',notice:n}),{code:'invalid_notice'});
  assert.deepEqual(validateNotice({...notice,future:true}),notice);
  for(const v of [{kind:'waiting',text:'Wait'},{kind:'choices',choices:[{id:'a',label:'A'}]},{kind:'surface',surface:{v:1,root:{type:'lcd'}},legacy:{kind:'waiting'}}]){
    assert.deepEqual(viewFor({...v,notice},{platform:'web',version:'1.0.0'}).notice,notice);
    assert.deepEqual(viewFor({...v,notice},{platform:'ios',version:'0.1.0'}).notice,notice);
  }
});
test('reserved gestures are bounded but custom events keep their existing contract',()=>{
  const valid={event:'swing',payload:{power:.5,speed:7.5,dir:'forehand',hand:'right',t:0}};
  assert.deepEqual(remoteSwing(valid),valid.payload);assert.equal(remoteSwing({event:'choice',payload:{}}),null);
  for(const patch of [{power:NaN},{power:1.01},{speed:Infinity},{speed:201},{dir:'left'},{hand:'both'},{t:-1},{extra:true}])assert.throws(()=>validateEvent({...valid,payload:{...valid.payload,...patch}}),{code:'invalid_remote_event'});
  assert.throws(()=>validateEvent({event:'flick',payload:{power:.5,dir:'side',t:1}}));
  assert.throws(()=>validateEvent({event:'remote-center',payload:{}}));
  assert.doesNotThrow(()=>validateEvent({event:'game.custom',payload:{anything:[1,2,3]}}));
});
test('browser conversion uses device axes, gravity-free g and Z-up quaternion',()=>{
  const q=browserOrientation({alpha:0,beta:0,gamma:0});close(q,[0,0,0,1]);
  close(rotateVector(browserOrientation({alpha:0,beta:90,gamma:0}),[0,1,0]),[0,0,1]);
  close(browserMotion({rotationRate:{alpha:180,beta:90,gamma:-90},acceleration:{x:9.80665,y:0,z:-9.80665}},q),{gyro:[Math.PI/2,-Math.PI/2,Math.PI],accel:[1,0,-1]});
  close(browserMotion({rotationRate:{alpha:0,beta:0,gamma:0},accelerationIncludingGravity:{x:0,y:0,z:9.80665}},q).accel,[0,0,0]);
  assert.equal(browserOrientation({alpha:null,beta:0,gamma:0}),null);
  assert.equal(browserMotion({rotationRate:{alpha:null,beta:0,gamma:0},acceleration:{x:0,y:0,z:0}},q),null);
  assert.throws(()=>new RemoteMotion().sample({t:0,orientation:[0,0,0,0],gyro:[0,0,0],accel:[0,0,0]}));
});
test('developer helper drains swings, centers and makes one medium swing per touch press',()=>{
  const player=createRemotePlayer({hand:'left'}),input=NEUTRAL();input.axes=[.4,-.3,.2,.1];
  close(player.update(input,{t:10}),[.4,-.3]);input.buttons[0]=1;player.update(input,{t:20});player.update(input,{t:30});
  const [s]=player.readSwings();assert.equal(s.power,.5);assert.equal(s.hand,'left');assert.equal(s.fallback,true);close(s.aim,[.4,-.3]);assert.deepEqual(player.readSwings(),[]);
  close(player.recenter(),[0,0]);close(player.pointer,[0,0]);
  input.motion={orientation:[0,0,0,1]};player.update(input);assert.equal(player.readSwings().length,0);
  player.event({event:'swing',payload:{power:.8,speed:10.2,dir:'backhand',hand:'left',t:40}});assert.equal(player.readSwings()[0].fallback,false);
  player.event({event:'remote-center',payload:{t:50}});close(player.pointer,[0,0]);
  player.reset();close(player.pointer,[0,0]);assert.deepEqual(remotePointer({axes:[0,0,4,NaN]}),[1,0]);
});
test('game angles preserve device axes, units, quaternion signs and pitch poles',()=>{
  for(const [yaw,pitch,roll] of [[0,0,0],[.8,.5,-.6],[-1.4,-.7,1.9],[Math.PI,.1,-2]]){
    const orientation=browserOrientation({alpha:-yaw*180/Math.PI,beta:pitch*180/Math.PI,gamma:roll*180/Math.PI});
    for(const q of [orientation,orientation.map(v=>-v)])close(remoteAngles({motion:{orientation:q}}),{yaw,pitch,roll});
  }
  close(remoteAngles({motion:{orientation:browserOrientation({alpha:-30,beta:90,gamma:0})}}),{yaw:Math.PI/6,pitch:Math.PI/2,roll:0});
  close(remoteAngles({motion:{orientation:browserOrientation({alpha:45,beta:-90,gamma:0})}}),{yaw:-Math.PI/4,pitch:-Math.PI/2,roll:0});
  for(const input of [null,{}, {motion:{}}, {motion:{orientation:[0,0,0,0]}}, {motion:{orientation:[0,0,NaN,1]}}])assert.equal(remoteAngles(input),null);
});
test('diagnostics retain 100 timed entries and redact private values in reports',()=>{
  let now=1000;const d=new ConnectionDetails({now:()=>1700000000000+now,elapsed:()=>now});
  for(let i=0;i<120;i++){now+=10;d.add('Step '+i,i%2?'N3':'N2');}
  assert.equal(d.entries.length,100);assert.match(d.entries[0].text,/20/);assert.ok(d.entries.every(e=>e.at.endsWith('Z')&&e.ms>0));
  d.add('Link https://example.test/#room=ABCD&token=VERY_PRIVATE_SECRET token=PRIVATE pin=PRIVATE 203.0.113.5 identifier_01234567890123456789','N2');
  const report=d.report({game:'Demo https://example.test/#token=OTHER',network:'Wi-Fi',player:1,mode:'remote'});
  assert.ok(!/PRIVATE|OTHER|203\.0\.113\.5|identifier_/.test(report));assert.match(report,/screenshots or a screen recording/);assert.match(report,/What did you expect/);assert.match(report,/Player number: 1/);
  assert.equal(supportAddress('help@example.test'),'help@example.test');assert.equal(supportAddress('help@example.test?bcc=bad@example.test'),null);assert.equal(supportAddress('help@example.test\nBcc:x@y.test'),null);
  assert.equal(statusForError('room_full'),'J5');assert.equal(statusForError('kicked'),'J2');assert.equal(reportText('Plain name'),'Plain name');
  assert.ok(!reportText('Computer at 2001:db8::1234').includes('2001:db8'));
  assert.ok(!d.report({game:'Other Player joined',privateNames:['Other Player']}).includes('Other Player'));
  assert.match(d.report({privateNames:['A']}),/App: Controller\+/,'one-letter names do not corrupt unrelated words');
  for(const [code,[what,action]] of Object.entries(STATUS_CODES)){assert.match(code,/^[A-Z][0-9]{1,2}$/);assert.ok(what&&action);}
});
