import test from 'node:test';
import assert from 'node:assert/strict';
import { RhythmJudge, audioTimeForHost } from '../examples/rhythm-timing/judge.mjs';
import { startRhythm } from '../examples/rhythm-timing/server.mjs';

test('audio mapping keeps host milliseconds, browser milliseconds and audio seconds distinct', () => {
  assert.equal(audioTimeForHost(1500, { offsetMs: 200, performanceMs: 1000, audioSeconds: 8 }), 8.3);
});

test('a late final tap is accepted until delivery grace ends, without accepting stale or future input', () => {
  const judge = new RhythmJudge([1000], { correction: 250 });
  assert.equal(judge.settle(1639), false);
  assert.equal(judge.press(1250, 1640), true);
  assert.equal(judge.settle(1640), true);
  assert.equal(judge.notes[0].result, 'Perfect');
  for (const [time, received] of [[1000, 1401], [1001, 1000], [NaN, 1000], [1000, Infinity]]) {
    assert.equal(new RhythmJudge([1000]).press(time, received), false);
  }
  const missed = new RhythmJudge([1000], { correction: 250 });
  assert.equal(missed.settle(1830), false); assert.equal(missed.settle(1831), true);
  assert.equal(missed.notes[0].result, 'Miss');
});

test('a delayed older miss settles before later hits, preserving the eight-hit multiplier', () => {
  const judge = new RhythmJudge(Array.from({ length: 10 }, (_, i) => 1000 + i * 300));
  for (let i = 1; i < 10; i++) {
    const time = 1000 + i * 300; assert.equal(judge.press(time, time + 100), true); judge.settle(time + 100);
  }
  judge.settle(5000);
  assert.equal(judge.notes[0].result, 'Miss'); assert.equal(judge.combo, 9); assert.equal(judge.score, 1000);
});

test('the local rhythm server serves the example, audio module, QR and a bounded chart', async t => {
  const game = await startRhythm({ port: 0 }); t.after(() => game.close());
  assert.match(await (await fetch(game.origin + '/')).text(), /Start the beat/);
  assert.match(await (await fetch(game.origin + '/client.mjs')).text(), /AudioContext/);
  assert.match(await (await fetch(game.origin + '/qr.svg')).text(), /<svg/);
  const clock = await (await fetch(game.origin + '/clock')).json(); assert.ok(Number.isFinite(clock.time));
  const state = await (await fetch(game.origin + '/start', { method: 'POST' })).json();
  assert.equal(state.beats.length, 16); assert.ok(state.beats[0] > clock.time);
  assert.equal((await fetch(game.origin + '/missing')).status, 404);
});
