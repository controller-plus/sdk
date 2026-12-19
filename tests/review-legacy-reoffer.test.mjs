import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle } from './review-hooks-fixture.mjs';

test('legacy activation refuses a pending link after a handoff reoffer is accepted', async t => {
  const c = fixture(t);
  const context = await c.offer('first001');
  assert.equal(context.isActive(), false);
  c.room.session.emit('signal', { playerId: 'p1', link: 'first001', data: {
    description: { type: 'offer', sdp: 'updated-offer' }, extensions: ['path-handoff'],
  } });
  await settle();
  assert.equal(context.extensions.has('path-handoff'), true,
    'the new description has completed capability negotiation');
  assert.equal(context.isActive(), false, 'the negotiated candidate has not drained');
  assert.equal(context.activateLegacy(), false, 'legacy activation must not bypass the negotiated path drain');
});
