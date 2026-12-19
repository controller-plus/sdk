import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-hooks-fixture.mjs';
import { encodeInput, encodeRelayed } from '../src/wire.mjs';

const held={axes:[0,0,0,0],buttons:[1,...Array(15).fill(0)]};
for(const binary of [false,true])test(`removal from inputFilter also blocks later ${binary?'binary':'JSON'} packets while removal is pending`,t=>{
  const c=fixture(t,undefined,()=>{c.room.remove('p1');return true;}),seen=[];
  c.room.session.command=()=>false;
  c.room.on('input',f=>seen.push(f.input));
  const send=seq=>binary
    ?c.room.session.emit('binary',{path:'socket',bytes:encodeRelayed('p1',encodeInput(held,seq))})
    :c.room.session.emit('device-input',{playerId:'p1',seq,input:held});
  send(1);assert.deepEqual(seen,[],'the triggering packet is rejected');
  send(2);
  assert.deepEqual(seen,[],'a second packet cannot revive a seat that this host has removed');
});

test('a pending remove from signalFilter also blocks a later offer',async t=>{
  const c=fixture(t,()=>{c.room.remove('p1');return true;});
  c.room.session.command=()=>false;
  await c.offer('first001');
  assert.equal(c.contexts.length,0);
  await c.offer('second01');
  assert.equal(c.contexts.length,0,'a new peer cannot allocate for a seat pending removal');
});
