import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/client.mjs';

class Socket extends EventTarget {
  readyState=0;
  constructor(){super();Socket.latest=this;queueMicrotask(()=>{this.readyState=1;this.dispatchEvent(new Event('open'));});}
  send(){}
  frame(frame){this.dispatchEvent(Object.assign(new Event('message'),{data:JSON.stringify({v:1,...frame})}));}
  close(code=1000,reason=''){this.readyState=3;queueMicrotask(()=>this.dispatchEvent(Object.assign(new Event('close'),{code,reason})));}
}
const session=()=>new Session({endpoint:'ws://127.0.0.1:49635/ws',room:'TEST',token:'test-token-placeholder',WebSocketImpl:Socket,peer:false});
const flush=()=>new Promise(r=>queueMicrotask(r));

test('approval waits beyond the connection deadline, then welcomes without leaking its code into errors',async t=>{
  t.mock.timers.enable({apis:['setTimeout']});
  const s=session(),approvals=[],errors=[];t.after(()=>s.close());
  s.on('approval',f=>approvals.push(f));s.on('error',f=>errors.push(f));
  let settled=false;const connected=s.connect().then(f=>{settled=true;return f;});await flush();
  Socket.latest.frame({type:'error',code:'approval_required',pairingCode:'AB12 CD34',message:'Wait'});
  t.mock.timers.tick(12000);await flush();
  assert.equal(settled,false);assert.equal(Socket.latest.readyState,1);assert.deepEqual(errors,[]);assert.deepEqual(approvals,[{pairingCode:'AB12 CD34'}]);
  Socket.latest.frame({type:'welcome',role:'player',room:'TEST',playerId:'p1'});await connected;assert.equal(s.ready,true);
});

test('all final server refusals stop reconnects before and after welcome',async()=>{
  const codes=['invalid_resume','unauthorized','invalid_token','token_rejected','room_expired','room_closed','host_left','closed','kicked','removed','room_full','pairing_revoked','unpaired','app_update_required','invalid_hello','version_unsupported','version_mismatch','computer_offline','computer_not_found','secure_phone_required','approval_refused','refused','denied','resumed_elsewhere','seat_moved','moved'];
  for(const welcomed of [false,true])for(const code of codes){
    const s=session(),connections=[],steps=[],errors=[];s.on('connection',v=>connections.push(v.state));s.on('step',v=>steps.push(v.step));s.on('error',v=>errors.push(v.code));
    const connected=s.connect();await flush();const socket=Socket.latest;
    if(welcomed){socket.frame({type:'welcome',role:'player',room:'TEST',playerId:'p1'});await connected;}
    socket.frame({type:'error',code,message:'Refused'});socket.close();
    if(!welcomed)await assert.rejects(connected,e=>e.code===code);
    await flush();assert.equal(s.reconnect,false,code);assert.equal(s.ready,false);assert.equal(connections.at(-1),'disconnected',code);assert.ok(!steps.includes('retry'));assert.deepEqual(errors,[code]);s.close();
  }
});

test('terminal close codes stop retries while an ordinary joined transport close still reconnects',async()=>{
  for(const [code,reason,terminal,state]of [[4001,'',true,'moved'],[4005,'',true,'moved'],[4003,'Removed',true,'disconnected'],[4003,'',true,'disconnected'],[4004,'',true,'disconnected'],[1009,'',true,'disconnected'],[1006,'',false,'reconnecting']]){
    const s=session(),states=[],steps=[];s.on('connection',v=>states.push(v.state));s.on('step',v=>steps.push(v.step));
    const connected=s.connect();await flush();Socket.latest.frame({type:'welcome',role:'player',room:'TEST',playerId:'p1'});await connected;Socket.latest.close(code,reason);await flush();
    assert.equal(s.reconnect,!terminal);assert.equal(states.at(-1),state);assert.equal(steps.includes('retry'),!terminal);s.close();
  }
});
