import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { RelayRoom } from '../src/relay-host.mjs';
import { Session } from '../src/client.mjs';
import { waitFor } from '../testing/index.mjs';

test('Remote views, notices and reserved gestures pass through ControllerHost and RelayRoom locally',async t=>{
  const server=http.createServer();await new Promise(resolve=>server.listen(49611,'127.0.0.1',resolve));
  const host=new ControllerHost({server,origin:'http://127.0.0.1:49611'}),c=host.credentials();
  const room=new RelayRoom(c,WebSocket,{peer:false,localControllers:false});
  const phone=Session.fromQR(c.joinURL,{WebSocketImpl:WebSocket,peer:false,reconnect:false});
  t.after(async()=>{phone.close();room.close();await host.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));});
  await room.session.connect();await phone.connect();await waitFor(()=>room.players.has(phone.playerId));
  const views=[],hostEvents=[],roomEvents=[],errors=[];phone.on('view',f=>views.push(f.view));phone.on('error',f=>errors.push(f));host.on('event',f=>hostEvents.push(f));room.on('event',f=>roomEvents.push(f));
  const view={id:'remote',kind:'remote',hand:'left',stick:true,buttons:[{id:'face.south',label:'Swing'}],notice:{code:'D1',text:'Allow keys on the computer.',level:'warning'}};
  room.view(phone.playerId,view);await waitFor(()=>views.some(v=>v.id==='remote'));assert.deepEqual(views.at(-1),view);
  const events=[{event:'swing',payload:{power:.5,speed:7.5,dir:'forehand',hand:'left',t:100}},{event:'flick',payload:{power:.5,dir:'up',t:200}},{event:'remote-center',payload:{t:300}}];
  for(const e of events)phone.event(e.event,e.payload);
  await waitFor(()=>roomEvents.length===3);assert.deepEqual(hostEvents.map(({event,payload})=>({event,payload})),events);assert.deepEqual(roomEvents.map(({event,payload})=>({event,payload})),events);
  phone.send({type:'event',event:'swing',payload:{power:5}});await waitFor(()=>errors.some(e=>e.code==='invalid_remote_event'));assert.equal(hostEvents.length,3);assert.equal(roomEvents.length,3);
  assert.throws(()=>room.view(phone.playerId,{...view,stick:1}));assert.throws(()=>host.setView(phone.playerId,{...view,notice:{code:'X999',text:'Bad',level:'info'}}));
  room.session.emit('player-event',{playerId:phone.playerId,event:'flick',payload:{power:NaN,dir:'up',t:1}});assert.equal(roomEvents.length,3);
});
