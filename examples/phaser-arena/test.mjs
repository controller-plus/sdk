import test from 'node:test';
import assert from 'node:assert/strict';
import { startGame } from './server.mjs';
import { browserGame, feedbackReceived, waitFor } from '../local-common/test.mjs';

test('Phaser: two real touch controllers, disc, dash, output, resume and teardown', { timeout: 60000 }, async () => {
  await browserGame('phaser-arena', startGame, async (app, [first, second], [a, b]) => {
    const p = app.players.get(a.playerId), q = app.players.get(b.playerId), originalX = q.x, originalY = q.y;
    await first.stick(.9, 0);
    await waitFor(() => p.score >= 1, { message: 'Real stick touches collect the disc' });
    await first.release();
    await first.tap('face.south');
    assert.ok(p.x > 400); assert.equal(p.dashes, 1);
    await feedbackReceived(app, first, a.playerId);
    assert.equal((await second.feedback()).length, 0, 'Output is private');
    await second.stick(0, -.8);
    await waitFor(() => q.y < originalY - 25); await second.release();
    assert.equal(q.x, originalX);
    await second.tap('face.south'); await feedbackReceived(app, second, b.playerId);
  });
});
