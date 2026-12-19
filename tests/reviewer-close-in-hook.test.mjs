import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-hooks-fixture.mjs';
import { encodeInput,encodeRelayed } from '../src/wire.mjs';
const input={axes:[0,0,0,0],buttons:[1,...Array(15).fill(0)]};
for(const path of ['JSON','binary'])test(`closing the room in relay-input stops ${path} before SDK input delivery`,t=>{
  const c=fixture(t),seen=[];
  c.room.on('relay-input',()=>c.room.close());
  c.room.on('input',frame=>seen.push(frame));
  if(path==='JSON')c.room.session.emit('device-input',{playerId:'p1',seq:1,input});
  else c.room.session.emit('binary',{path:'socket',bytes:encodeRelayed('p1',encodeInput(input,1))});
  assert.deepEqual(seen,[],'a close from the packet hook must stop the in-flight packet from delivering held input after shutdown');
});
test('closing the room at implicit legacy promotion stops its activating input',async t=>{
  const c=fixture(t),seen=[];
  c.room.on('active-link',({current})=>{if(current)c.room.close();});
  c.room.on('input',frame=>seen.push(frame));
  const peer=await c.offer('first001');
  c.pcs[0].channels.input.onmessage({data:encodeInput(input,1)});
  assert.equal(peer.isActive(),false);assert.equal(peer.link.closed,true);
  assert.deepEqual(seen,[],'a promotion callback that closes the room must prevent the activating packet from reaching game input');
});
test('closing only the promoted peer also rejects its in-flight activating input',async t=>{
  const c=fixture(t),seen=[];
  c.room.on('active-link',({current})=>current?.link.close(false));
  c.room.on('input',frame=>seen.push(frame));
  const peer=await c.offer('first001');
  c.pcs[0].channels.input.onmessage({data:encodeInput(input,1)});
  assert.equal(peer.isActive(),false);assert.equal(peer.link.closed,true);
  assert.deepEqual(seen,[],'a link retired by a supported callback cannot deliver its activating input afterward');
});
