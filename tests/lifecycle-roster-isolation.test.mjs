import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-hooks-fixture.mjs';

test('removing one player from join does not discard the rest of the roster', t => {
  const c=fixture(t),joined=[];
  c.room.on('join',({playerId})=>{
    if(playerId==='p2')c.room.remove(playerId);
    else joined.push(playerId);
  });
  c.room.session.emit('state',{room:{players:[
    {id:'p1',name:'Existing',connected:true,link:1},
    {id:'p2',name:'Rejected',connected:true,link:1},
    {id:'p3',name:'Allowed',connected:true,link:1},
  ]}});
  const input=[];
  c.room.on('input',f=>input.push(f.playerId));
  c.room.session.emit('device-input',{playerId:'p3',seq:1,input:{axes:[0,0,0,0],buttons:[1,...Array(15).fill(0)]}});
  assert.deepEqual({known:c.room.players.has('p3'),joined,input},
    {known:true,joined:['p3'],input:['p3']},
    'a callback retiring one seat must not hide an unrelated phone from this room');
});
