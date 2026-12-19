import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {once} from 'node:events';
import {WebSocket,WebSocketServer} from 'ws';
import {Session} from '../src/client.mjs';
import {FakeRTC} from './network-transport-fixture.mjs';
import {clock} from './merge-review-fixture.mjs';

test('R2: Session.close must cancel notice retries while a real WebSocket close handshake is pending',async t=>{
  const server=http.createServer();await new Promise(r=>server.listen(0,'127.0.0.1',r));
  const wss=new WebSocketServer({server});let remote;
  wss.on('connection',ws=>{
    remote=ws;
    ws.on('message',raw=>{
      const f=JSON.parse(raw.toString());
      if(f.type==='hello')ws.send(JSON.stringify({v:1,type:'welcome',role:'player',room:'NET123',playerId:'p1',peer:{ice:[]},connection:{route:'relay'}}));
    });
  });
  const s=new Session({endpoint:`ws://127.0.0.1:${server.address().port}`,room:'NET123',token:'example',WebSocketImpl:WebSocket,RTCPeerConnectionImpl:FakeRTC,reconnect:false});
  t.after(async()=>{
    remote?._socket.resume();s.socket?.terminate();remote?.terminate();
    s.notices.close();s.close();
    await new Promise(r=>wss.close(r));await new Promise(r=>server.close(r));
  });
  await s.connect();assert.ok(s.probe,'normal welcome starts a peer check');
  clearInterval(s.pingTimer);remote._socket.pause();
  const c=clock(s.pacer);s.notices.close();Object.assign(s.notices,{later:c.setTimer,cancel:c.clearTimer});
  Object.defineProperty(s.socket,'bufferedAmount',{configurable:true,get:()=>262144});
  let attempts=0;const originalSend=s.send.bind(s);s.send=f=>{attempts++;return originalSend(f);};
  s.close();assert.equal(s.socket.readyState,WebSocket.CLOSING);
  Object.defineProperty(s.socket,'bufferedAmount',{configurable:true,get:()=>0});
  c.advance(10000);
  console.log(JSON.stringify({closed:s.closed,ready:s.ready,socketState:s.socket.readyState,pending:s.notices.pending.length,timer:s.notices.timer,attempts}));
  assert.equal(s.notices.pending.length,0,'close must discard a bye that can no longer be sent');
  assert.equal(s.notices.timer,null,'closed Sessions must not keep a 20 Hz retry loop');
});
