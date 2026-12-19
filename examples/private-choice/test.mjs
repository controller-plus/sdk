import test from 'node:test';
import assert from 'node:assert/strict';
import { withControllerTest } from '../../testing/index.mjs';
import { checkPrivateChoices } from '../testing/private-choice.test.mjs';
import { captureDirectory, capturePhones, captureGame, feedbackReceived, lifecycle, waitFor } from '../local-common/test.mjs';
import { startGame } from './server.mjs';

test('Quiz extends the original private-choice test: private pads, reveal, scores and stale actions', { timeout: 60000 }, async () => {
  const app = await startGame();
  try {
    const dir = await captureDirectory('private-choice');
    await withControllerTest({}, async driver => {
      const [first, second] = await driver.openPhones(app.joinURL, 2);
      const [a, b] = await checkPrivateChoices(app, first, second, { feedback: a => feedbackReceived(app, first, a.playerId) });
      assert.equal('answer' in app.host.publicState, false, 'Correct answer is absent before reveal');
      assert.equal(JSON.stringify(app.host.publicState).includes('You chose'), false);
      app.refresh();
      await waitFor(async () => (await first.controls()).some(c => c.id === 'reveal' && !c.disabled));
      await capturePhones(dir, [first, second]);
      await first.tap('reveal');
      await waitFor(() => app.host.publicState.revealed);
      assert.equal(app.players.get(a.playerId).score, 0); assert.equal(app.players.get(b.playerId).score, 1);
      assert.equal(app.host.publicState.answer, 'river');
      await waitFor(async () => (await second.controls()).some(c => c.id === 'next'));
      await second.tap('next');
      await waitFor(() => app.host.publicState.round === 1);
      assert.equal(app.answers.size, 0); assert.equal('answer' in app.host.publicState, false);
      // A malicious/stale client cannot replay last round's event.
      app.host.emit('event', { playerId: a.playerId, event: 'choice', payload: { target: 'forest', round: 0 } });
      assert.equal(app.answers.size, 0);
      await waitFor(async () => !(await first.controls()).find(c => c.id === 'forest')?.disabled);
      await first.tap('forest'); await second.tap('river');
      await waitFor(() => app.answers.size === 2);
      await lifecycle(app, first, second, a, b, () => app.players.get(a.playerId).score);
    });
    await captureGame(app, dir);
  } finally { await app.close(); }
});
