import test from 'node:test';
import assert from 'node:assert/strict';
import { Session } from '../src/client.mjs';
import { statusForClose } from '../web/status.mjs';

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

test('the phone page keeps its seat when the relay only lost patience',()=>{
  assert.equal(statusForClose(4010,'Connection timed out'),null);assert.equal(statusForClose(4003,'Connection timed out'),null);
  assert.equal(statusForClose(4003,'Removed'),'J2');assert.equal(statusForClose(4003,'Session ended'),'J4');assert.equal(statusForClose(4003,'Unknown session'),'S3');
});

test('terminal close codes stop retries while an ordinary joined transport close still reconnects',async()=>{
  for(const [code,reason,terminal,state]of [[4001,'',true,'moved'],[4005,'',true,'moved'],[4003,'Removed',true,'disconnected'],[4003,'',true,'disconnected'],[4004,'',true,'disconnected'],[1009,'',true,'disconnected'],[1006,'',false,'reconnecting'],[4010,'Connection timed out',false,'reconnecting'],[4003,'Connection timed out',false,'reconnecting']]){
    const s=session(),states=[],steps=[];s.on('connection',v=>states.push(v.state));s.on('step',v=>steps.push(v.step));
    const connected=s.connect();await flush();Socket.latest.frame({type:'welcome',role:'player',room:'TEST',playerId:'p1'});await connected;Socket.latest.close(code,reason);await flush();
    assert.equal(s.reconnect,!terminal);assert.equal(states.at(-1),state);assert.equal(steps.includes('retry'),!terminal);s.close();
  }
});

// A connection that stops answering without closing (Wi-Fi dropped, computer asleep). Its socket never fires a close event.
class DeadSocket extends Socket { static made=0; constructor(){super();DeadSocket.made++;this.closing=0;} close(){this.closing++;this.readyState=2;} }
const joined=async(t,{role='player',answers=true}={})=>{
  t.mock.timers.enable({apis:['setTimeout','setInterval']});
  const s=new Session({endpoint:'ws://127.0.0.1:49635/ws',room:'TEST',token:'test-token-placeholder',role,WebSocketImpl:DeadSocket,peer:false});t.after(()=>s.close());
  const states=[],ended=[];s.on('connection',v=>{if(states.at(-1)!==v.state)states.push(v.state);});s.on('disconnected',v=>ended.push(v));
  const connected=s.connect();await flush();Socket.latest.frame({type:'welcome',role,room:'TEST',playerId:'p1'});await connected;
  if(answers)Socket.latest.frame({type:'pong',at:s.nextPing});
  return {s,states,ended,socket:Socket.latest,made:DeadSocket.made,pass:(n)=>{for(let i=0;i<n;i++)t.mock.timers.tick(2000);}};
};

test('a socket that stops answering without closing is slow after two pings and replaced after four',async t=>{
  const {s,states,ended,socket,made,pass}=await joined(t);
  pass(1);assert.equal(states.at(-1),'connected');
  pass(1);assert.equal(states.at(-1),'degraded');
  pass(1);assert.deepEqual(ended,[]);
  pass(1);assert.deepEqual(ended,[{code:1006,reason:'No answer'}]);assert.equal(states.at(-1),'reconnecting');assert.equal(socket.closing>0,true);
  t.mock.timers.tick(400);await flush();assert.equal(DeadSocket.made,made+1,'a new socket opens at once');
  // The old socket's events arrive late and belong to nobody.
  socket.dispatchEvent(Object.assign(new Event('close'),{code:1006,reason:''}));
  assert.equal(ended.length,1);
  Socket.latest.frame({type:'welcome',role:'player',room:'TEST',playerId:'p1'});await flush();assert.equal(s.ready,true);assert.equal(states.at(-1),'connected');
});

test('anything heard on the socket keeps it, and coming back to the page judges a silent one sooner',async t=>{
  const {ended,socket,pass}=await joined(t);
  for(let i=0;i<8;i++){pass(1);socket.frame({type:'state',room:{players:[]}});}
  assert.deepEqual(ended,[]);
  globalThis.dispatchEvent?.(new Event('online'));
  if(typeof globalThis.dispatchEvent==='function'){pass(2);assert.equal(ended.length,1);}
});

test('a host that never answers pings, and a game whose phones play directly, keep their socket',async t=>{
  const quiet=await joined(t,{answers:false});quiet.pass(12);assert.deepEqual(quiet.ended,[]);
  t.mock.timers.reset();
  const game=await joined(t,{role:'host'});let direct=true;game.s.playsDirectly=()=>direct;
  game.pass(12);assert.deepEqual(game.ended,[]);assert.equal(game.states.at(-1),'degraded');
  direct=false;game.pass(1);assert.equal(game.ended.length,1);
});
