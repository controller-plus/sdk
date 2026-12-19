// A throwing signal wrapper must not leave RTC peers open after shutdown (third hooks review).
import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture } from './review-hooks-fixture.mjs';

test('a throwing public signal wrapper cannot strand RTC during room shutdown', async t => {
  const c = fixture(t);
  const failure = Error('extension bye callback failed');
  c.room.on('peer', ({ link }) => {
    const signal = link.signal;
    link.signal = data => {
      const result = signal(data);
      if (data.bye) throw failure;
      return result;
    };
  });
  const first = await c.offer('first001');
  assert.equal(first.activateLegacy(), true);
  const pending = await c.offer('second01', ['path-handoff']);
  assert.throws(() => c.room.close(), error => error instanceof AggregateError && error.errors.includes(failure));
  c.room.close();
  assert.deepEqual({ lifecycle: c.room.lifecycle, session: c.room.session.closed,
    active: { peer: first.link.closed, rtc: c.pcs[0].closed },
    pending: { peer: pending.link.closed, rtc: c.pcs[1].closed } },
    { lifecycle: 'closed', session: true, active: { peer: true, rtc: true }, pending: { peer: true, rtc: true } },
    'shutdown must close every transport before propagating extension errors');
});
