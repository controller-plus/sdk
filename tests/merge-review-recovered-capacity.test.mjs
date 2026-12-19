import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {ControllerHost} from '../adapters/node-host.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {clock,Socket} from './merge-review-fixture.mjs';

for(const bound of ['entries','bytes']) test(`R1: a socket that drains at the ${bound} bound must remain connected`, async t=>{
  const h=new ControllerHost({server:http.createServer(),origin:'http://127.0.0.1:1'});
  t.after(()=>h.close());
  const slow=new Socket(),fast=new Socket();
  for(const socket of [slow,fast]){
    h.accept(socket);
    socket.receive({type:'hello',role:'host',room:h.room,token:h.hostToken});
  }
  const q=h.outputs.get(slow),c=clock({stop(){}});
  Object.assign(q,{later:c.setTimer,cancel:c.clearTimer});
  slow.sent.length=fast.sent.length=0;slow.bufferedAmount=262144;
  const count=bound==='entries'?512:1;
  const make=i=>bound==='entries'
    ?{type:'device-input',playerId:'p1',input:{...NEUTRAL(),buttons:[i%2,...Array(15).fill(0)]}}
    :{type:'state',game:{text:'x'.repeat(150000),i}};
  const offer=i=>bound==='bytes'?h.publish(make(i).game):h.hostFrame(make(i));
  for(let i=0;i<count;i++)offer(i);
  assert.equal(slow.readyState,1,'the queue fits the promised bound');
  assert.equal(q.pending.length,count);
  assert.equal(fast.sent.length,count,'the other recipient keeps receiving');
  slow.bufferedAmount=0; // The network recovers before the 50 ms retry fires.
  offer(count);
  console.log(JSON.stringify({bound,pending:q.pending.length,slowState:slow.readyState,slowSent:slow.sent.length,fastSent:fast.sent.length,timers:q.timer}));
  assert.equal(slow.readyState,1,'recovering before the next write must drain old work rather than disconnect');
  c.advance(50);
  assert.equal(slow.sent.length,count+1,'accepted queued frames and the new frame all arrive');
  assert.equal(fast.sent.length,count+1);
});
