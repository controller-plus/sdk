import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame } from './server.mjs';
import { browserGame, feedbackReceived, waitFor } from '../local-common/test.mjs';

test('Wheel: two touch drivers, steering, laps, real RPM, feedback and resume', { timeout: 60000 }, async () => {
  await browserGame('wheel-race', startGame, async (app, [first, second], [a, b], dir) => {
    assert.equal((await first.snapshot()).mode, 'wheel');
    const p = app.players.get(a.playerId), q = app.players.get(b.playerId), lane = p.lane;
    await first.press('trigger.right'); await first.stick(.8, 0);
    await waitFor(() => p.lane > lane + .2 && p.distance > 25); await first.release();
    assert.equal(q.distance, 0);
    await feedbackReceived(app, first, a.playerId);
    await first.slide('trigger.right', 1);
    await waitFor(async () => (await first.snapshot()).view.instruments.rpm > .8 && (await first.snapshot()).view.instruments.shift,
      { message: 'Held GAS must reach high RPM and light the shift indicator' }).catch(async error => {
      throw new Error(error.message + ': ' + JSON.stringify({ speed: p.speed, input: app.inputs.get(a.playerId), view: (await first.snapshot()).view }));
    });
    if (dir) await first.screenshot(dir + '/phone-rpm.png');
    // BOOST beside the gas: faster than full gas alone, and its ring empties and fills again.
    assert.deepEqual((await first.controls()).map(c => c.id).filter(id => /^(face|dpad|shoulder|menu)/.test(id)), ['menu.start', 'face.south'], 'one big button, no arrows and no small ones');
    await first.press('face.south');
    await waitFor(() => p.speed > 260 && p.boost < .8); assert.equal(q.boosting, false);
    await waitFor(async () => (await first.snapshot()).view.instruments.charge['face.south'] < .8);
    await first.release('face.south'); await waitFor(() => !p.boosting && p.speed < 250);
    await second.press('trigger.right'); await second.stick(-.7, 0);
    await waitFor(() => q.distance > 25 && q.lane < 0); await second.release();
    await feedbackReceived(app, second, b.playerId);
    await waitFor(() => p.laps >= 1, { timeoutMs: 8000, message: 'A lap must follow driven distance' });
    await first.release('trigger.right');
    await waitFor(() => p.speed < 1);
  }, { mode: 'wheel', orientation: 'landscape' });
});
