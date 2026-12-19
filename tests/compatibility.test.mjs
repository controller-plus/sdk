import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import http from 'node:http';
import { WebSocket } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { Session } from '../src/client.mjs';
import { waitFor } from '../testing/index.mjs';

const directory=new URL('./compatibility/fixtures/',import.meta.url);
const releases=['web-0.7.1','web-0.8.0','web-0.9.0','ios-1.10.0','ios-1.11.0','android-1.10.0','android-1.11.0','desktop-1.9.0','desktop-1.10.0','desktop-1.10.1','desktop-1.11.0','desktop-1.12.0'];
const fixtures=await Promise.all(releases.map(async id=>({id,...JSON.parse(await fs.readFile(new URL(id+'.json',directory),'utf8'))})));

function next(socket,type,predicate=()=>true){return new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>{socket.off('message',read);reject(Error('Missing '+type));},2000);
  function read(bytes){let f;try{f=JSON.parse(bytes);}catch{return;}if(f.type===type&&predicate(f)){clearTimeout(timer);socket.off('message',read);resolve(f);}}
  socket.on('message',read);
});}
async function hostFixture(t){
  const server=http.createServer();await new Promise(r=>server.listen(49581,'127.0.0.1',r));
  const host=new ControllerHost({server,origin:'http://127.0.0.1:49581'});
  t.after(async()=>{await host.close();server.closeAllConnections();await new Promise(r=>server.close(r));});return host;
}

test('every supported release has a recording with source provenance and a complete conversation',()=>{
  for(const fixture of fixtures){
    assert.equal(fixture.schema,1,fixture.id);assert.match(fixture.source.commit,/^[0-9a-f]{40}$/);
    assert.ok(fixture.frames.some(f=>f.direction==='client'&&f.json?.type==='hello'),fixture.id);
    for(const type of ['welcome','view','update-required','error'])assert.ok(fixture.frames.some(f=>f.direction==='host'&&f.json?.type===type),fixture.id+' '+type);
    assert.ok(fixture.frames.some(f=>f.direction==='client'&&f.hex),fixture.id+' binary input');
    assert.ok(fixture.frames.some(f=>f.direction==='client'&&f.json?.type==='event'),fixture.id+' event');
    assert.equal(fixture.observations.readyAfterRefusal,false,fixture.id);
  }
});

for(const fixture of fixtures.filter(f=>f.kind!=='desktop'))test(fixture.id+' input and events replay through the current host',async t=>{
  const host=await hostFixture(t),socket=new WebSocket(host.credentials().endpoint),errors=[],inputs=[],events=[];
  host.on('input',f=>inputs.push(f.input));host.on('event',f=>events.push(f));
  socket.on('message',bytes=>{try{const f=JSON.parse(bytes);if(f.type==='error')errors.push(f);}catch{}});
  t.after(()=>socket.terminate());await new Promise(r=>socket.once('open',r));
  const original=fixture.frames.find(f=>f.direction==='client'&&f.json?.type==='hello').json;
  const hello=structuredClone(original);hello.room=host.room;hello.token=new URLSearchParams(new URL(host.credentials().joinURL).hash.slice(1)).get('token');delete hello.resume;
  const welcomed=next(socket,'welcome');socket.send(JSON.stringify(hello));const welcome=await welcomed;
  for(const frame of fixture.frames.filter(f=>f.direction==='client')){
    if(frame.json?.type==='hello'||frame.close)continue;
    // A recording can include a response to settings:1 from its recording host. Replaying
    // against a host which did not offer it must follow that host's negotiation.
    if(frame.json?.type==='settings'&&welcome.settings!==1)continue;
    if(frame.hex)socket.send(Buffer.from(frame.hex,'hex'));else if(frame.json)socket.send(JSON.stringify(frame.json));
  }
  const barrier=next(socket,'pong',f=>f.at===123456789);socket.send(JSON.stringify({v:1,type:'ping',at:123456789}));await barrier;
  assert.deepEqual(errors,[],fixture.id);
  assert.ok(inputs.some(s=>s.buttons[0]===1),fixture.id+' south button');
  assert.ok(inputs.some(s=>s.motion?.orientation?.[3]===1),fixture.id+' quaternion');
  const sample=inputs.find(s=>s.motion?.orientation?.[3]===1).motion;
  for(const [key,expected] of [['gyro',[1,2,3]],['accel',[0,0,1]]])
    expected.forEach((value,index)=>assert.ok(Math.abs(sample[key][index]-value)<=1/327,fixture.id+' revision-1 '+key+' units'));
  assert.ok(events.some(f=>f.event==='controller-mode'&&f.payload.mode==='remote'&&f.payload.hand==='right'),fixture.id+' hand/mode');
  assert.equal(host.players.get(welcome.playerId).motionRevision,1);
});

class RecordedSocket extends EventTarget{
  readyState=0;
  static latest;
  constructor(){super();RecordedSocket.latest=this;queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
  send(){}
  receive(frame){this.dispatchEvent(Object.assign(new Event('message'),{data:JSON.stringify(frame)}));}
  close(code=1000,reason=''){if(this.readyState===3)return;this.readyState=3;this.dispatchEvent(Object.assign(new Event('close'),{code,reason}));}
}
for(const fixture of fixtures.filter(f=>f.kind==='desktop'))test(fixture.id+' welcome/views/errors replay through the current client',async()=>{
  const session=new Session({endpoint:'ws://127.0.0.1:49581/ws',room:'MATURE',token:'compatibility-placeholder',WebSocketImpl:RecordedSocket,peer:false,reconnect:false});
  const views=[],errors=[],updates=[];session.on('view',f=>views.push(f.view));session.on('error',f=>errors.push(f));session.on('update-required',f=>updates.push(f));
  try{
    const connected=session.connect();await Promise.resolve();const socket=RecordedSocket.latest;
    for(const frame of fixture.frames.filter(f=>f.direction==='host')){
      if(frame.json)socket.receive(frame.json);else if(frame.close)socket.close(frame.close.code,frame.close.reason);
    }
    await connected;
    assert.ok(views.length,fixture.id);assert.equal(updates.length,1,fixture.id);
    assert.ok(errors.some(f=>f.code==='app_update_required'),fixture.id);assert.equal(session.reconnect,false);
    // A final error is followed by the host's transport close in the recordings.
    assert.ok(fixture.frames.some(f=>f.close),fixture.id+' transport close');
    assert.equal(session.ready,false);
  }finally{session.close();}
});
