import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { RelayRoom } from '../src/relay-host.mjs';
import { Session } from '../src/client.mjs';
import { NEUTRAL } from '../src/controls.mjs';
import { motionRevision, normalizeMotion, normalizeMotionInput } from '../src/motion-compatibility.mjs';
import { encodeInput } from '../src/wire.mjs';
import { waitFor } from '../testing/index.mjs';

const motion = { gyro: [1, -2, 3], accel: [0, 0, 1], orientation: [0, 0, 0, 1] };
async function fixture(t, game) {
  const server = http.createServer(); await new Promise(r => server.listen(49581, '127.0.0.1', r));
  const host = new ControllerHost({server, origin:'http://127.0.0.1:49581', ...(game ? {game} : {})});
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); });
  return host;
}
const next = (socket, type) => new Promise((resolve, reject) => {
  const timer=setTimeout(()=>{socket.off('message',read);reject(Error('Missing '+type));},2000);
  function read(bytes) { let f;try{f=JSON.parse(bytes);}catch{return;}if(f.type===type){clearTimeout(timer);socket.off('message',read);resolve(f);} }
  socket.on('message', read);
});

// Revision 2 here is deliberately unsupported. A future sender must downgrade on the wire,
// rather than have today's host silently treat degrees as radians or change a hand model.
test('revision 1 normalizes centrally; unknown revisions keep ordinary controls without motion', () => {
  assert.equal(motionRevision(undefined),1);
  assert.equal(motionRevision(2),2);
  for(const bad of [null, true, '1', 0, -1, 1.5, Infinity, 65536]) assert.equal(motionRevision(bad),null);
  assert.deepEqual(normalizeMotion(motion), motion);
  assert.notEqual(normalizeMotion(motion), motion);
  assert.equal(normalizeMotion(motion,2),null);
  const state={...NEUTRAL(),motion};state.buttons[0]=1;
  const future=normalizeMotionInput(state,2);assert.equal(future.buttons[0],1);assert.equal(future.motion,undefined);
  assert.deepEqual(state.motion,motion);
  assert.throws(()=>normalizeMotion({...motion,gyro:[Infinity,0,0]}),{code:'invalid_motion'});
});

test('revision 1, revision 2 and a revision-2 app sending legacy motion meet today\'s real host',async t=>{
  const host=await fixture(t);
  for(const [revision,version,hasMotion] of [[undefined,'1.10.0',true],[1,'1.11.0',true],[2,'2.0.0',false],[1,'2.0.0',true]]) {
    const c=host.credentials(),socket=new WebSocket(c.endpoint);
    await new Promise(r=>socket.once('open',r));
    const welcome=next(socket,'welcome');
    socket.send(JSON.stringify({v:1,type:'hello',role:'player',room:c.room,token:new URLSearchParams(new URL(c.joinURL).hash.slice(1)).get('token'),name:'Compatibility',app:{platform:'ios',version},wire:1,...(revision===undefined?{}:{motionRevision:revision})}));
    const f=await welcome;
    const p=host.players.get(f.playerId);assert.equal(p.motionRevision,revision??1);
    const input={...NEUTRAL(),motion};input.buttons[0]=1;
    socket.send(encodeInput(input,1));await waitFor(()=>p.input.buttons[0]===1);
    assert.equal(!!p.input.motion,hasMotion);
    input.buttons[0]=0;input.buttons[1]=1;
    socket.send(JSON.stringify({v:1,type:'input',seq:2,...input}));await waitFor(()=>p.input.buttons[1]===1);
    assert.equal(!!p.input.motion,hasMotion);
    socket.close();await new Promise(r=>socket.once('close',r));
  }
});

test('direct hosts enforce the same installed-app requirement as relay rooms',async t=>{
  const host=await fixture(t,{id:'revision-game',name:'Motion game',controls:{},requires:{controller:'1.11.0'}});
  for(const platform of ['ios','android']) {
    const phone=Session.fromQR(host.credentials().joinURL,{WebSocketImpl:WebSocket,peer:false,reconnect:false,app:{platform,version:'1.10.0'}});
    const prompts=[];phone.on('update-required',f=>prompts.push(f));
    await assert.rejects(phone.connect(),{code:'app_update_required'});
    assert.equal(prompts[0].minimum,'1.11.0');assert.equal(host.players.size,0);assert.equal(phone.ready,false);phone.close();
  }
  const phone=Session.fromQR(host.credentials().joinURL,{WebSocketImpl:WebSocket,peer:false,reconnect:false,app:{platform:'android',version:'1.11.0'}});
  t.after(()=>phone.close());await phone.connect();assert.equal(phone.ready,true);
});

test('relay-facing hosts expose motion revision and normalize peer and relayed snapshots',async t=>{
  const host=await fixture(t),room=new RelayRoom(host.credentials(),WebSocket,{peer:false,localControllers:false});
  t.after(()=>room.close());await room.session.connect();
  const phone=Session.fromQR(host.credentials().joinURL,{WebSocketImpl:WebSocket,peer:false,reconnect:false,app:{platform:'android',version:'1.11.0'}});
  t.after(()=>phone.close());await phone.connect();await waitFor(()=>room.players.has(phone.playerId));
  assert.equal(room.players.get(phone.playerId).motionRevision,1);
  const received=[];room.on('input',f=>received.push(f));phone.input({...NEUTRAL(),motion},true);
  await waitFor(()=>received.some(f=>f.input.motion));assert.ok(received.at(-1).input.motion.accel[2]>.99);
  const before=received.length;
  assert.doesNotThrow(()=>room.session.emit('device-input',{playerId:phone.playerId,input:{...NEUTRAL(),motion:{gyro:['bad',0,0]}}}));
  assert.equal(received.length,before,'Malformed relayed motion cannot reach the game');
  const recovered={...NEUTRAL(),motion};recovered.buttons[0]=1;phone.input(recovered,true);
  await waitFor(()=>received.some(f=>f.input.buttons[0]===1));
});
