import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame } from './server.mjs';
import { browserGame, feedbackReceived, waitFor } from '../local-common/test.mjs';

test('Flight: throttle, roll, pitch, LEVEL, two phones, output and resume', { timeout: 60000 }, async () => {
  await browserGame('flight', startGame, async (app, [first, second], [a, b]) => {
    assert.equal((await first.snapshot()).mode, 'flight');
    const p = app.players.get(a.playerId), q = app.players.get(b.playerId), original = [p.x, p.y], other = [q.x, q.y];
    await first.slide('throttle', .9);
    await waitFor(() => app.inputs.get(a.playerId).axes[3] < -.8);
    await first.stick(.7, -.6);
    await waitFor(() => p.x > original[0] + 20 && p.y < original[1] - 15);
    await first.release();
    assert.deepEqual([q.x, q.y], other, 'Roll and pitch stay with the correct plane');
    await first.tap('calibrate');
    await waitFor(() => app.inputs.get(a.playerId).axes.slice(0, 2).every(v => v === 0));
    await first.tap('face.south'); await feedbackReceived(app, first, a.playerId);
    await second.slide('throttle', .8); await second.stick(-.6, .4);
    await waitFor(() => q.x < other[0] - 20 && q.y > other[1] + 12); await second.release();
    await second.tap('face.south'); await feedbackReceived(app, second, b.playerId);
    await waitFor(() => p.distance >= 100 && p.rings >= 1, { timeoutMs: 8000 });
    await first.slide('throttle', 0); await waitFor(async () => (await first.snapshot()).view.instruments.stall === true);
  }, { mode: 'flight', orientation: 'landscape' });
});
