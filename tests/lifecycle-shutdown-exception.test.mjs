import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle } from './review-hooks-fixture.mjs';

test('a throwing active-link retirement listener cannot leave room shutdown unfinished', async t => {
  const c = fixture(t), first = await c.offer('first001');
  first.activateLegacy();
  c.room.session.emit('state', { room: { players: [
    { id:'p1', name:'First', connected:true, link:1 },
    { id:'p2', name:'Second', connected:true, link:1 },
  ] } });
  c.room.session.emit('signal', { playerId:'p2', link:'second01', data:{
    description:{type:'offer', sdp:'fixture-second'}, extensions:[],
  } });
  await settle();
  const second = c.contexts.at(-1);
  assert.equal(second.activateLegacy(), true);
  let sessionCloses=0;
  const close=c.room.session.close.bind(c.room.session);
  c.room.session.close=()=>{sessionCloses++;close();};
  c.room.on('active-link', ({current}) => { if(current===null) throw Error('extension cleanup failed'); });
  // Listener errors may propagate; transport cleanup must still finish.
  try { c.room.close(); } catch(error) { assert.match(error.message,/extension cleanup failed/); }
  c.room.close();
  assert.deepEqual({firstClosed:first.link.closed,secondClosed:second.link.closed,sessionCloses},
    {firstClosed:true,secondClosed:true,sessionCloses:1},
    'shutdown must close every peer and its relay session even when a public listener throws');
});
