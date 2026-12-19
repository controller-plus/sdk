import { surface, column, lcd, keys } from '../../src/surface.mjs';
import { createLocal, isMain, run } from '../local-common/runtime.mjs';

// Answers stay on the server until reveal. Each action carries its question ID.
const questions = [
  { text: 'Which usually flows downhill?', answer: 'river' },
  { text: 'Where do trees grow together?', answer: 'forest' },
];
export async function startGame(options = {}) {
  const app = await createLocal({ id: 'private-choice', title: 'Private quiz', port: 49703,
    folder: new URL('./', import.meta.url), hint: 'Choose on your phone. Answers stay private until everyone has chosen and someone taps REVEAL. Correct answers earn one point.', ...options });
  const answers = new Map(), players = new Map(); let round = 0, revealed = false;
  Object.assign(app, { answers, players });
  function view(playerId) {
    const answer = answers.get(playerId), score = players.get(playerId)?.score || 0;
    return surface({ id: `quiz-${round}`, root: column([
      lcd({ size: 110, title: revealed ? 'Answer revealed' : answer ? 'Choice received' : 'Choose privately',
        text: revealed ? `Answer: ${questions[round % 2].answer}` : answer ? `You chose ${answer}` : questions[round % 2].text,
        lines: [`Score: ${score}`, `Question ${round + 1}`] }),
      keys(['forest', 'river'].map(target => ({ id: target, label: target === 'forest' ? 'Forest' : 'River',
        event: 'choice', payload: { target, round }, disabled: revealed || !!answer })), { shape: 'tile', columns: 2 }),
      keys([{ id: revealed ? 'next' : 'reveal', label: revealed ? 'NEXT' : 'REVEAL', event: revealed ? 'next' : 'reveal', payload: { round },
        disabled: !revealed && (!answer || [...app.online].some(id => !answers.has(id))) }], { shape: 'tile', size: 64 }),
    ]) });
  }
  function publish() {
    app.host.publish({ answered: answers.size, round, question: questions[round % 2].text, revealed,
      ...(revealed ? { answer: questions[round % 2].answer } : {}),
      players: [...players.values()].map(({ id, score }) => ({ id, score })) });
  }
  function refresh() { for (const id of players.keys()) app.host.setView(id, view(id)); publish(); }
  app.refresh = refresh;
  app.host.setDefaultView(view(null));
  app.host.on('join', ({ playerId, resumed }) => {
    if (!resumed) players.set(playerId, { id: playerId, score: 0 });
    refresh();
  });
  app.host.on('leave', refresh);
  app.host.on('removed', ({ playerId }) => { players.delete(playerId); answers.delete(playerId); refresh(); });
  app.host.on('event', ({ playerId, event, payload }) => {
    if (!app.online.has(playerId) || payload?.round !== round) return;
    if (event === 'choice') {
      if (revealed || answers.has(playerId) || !['forest', 'river'].includes(payload.target)) return;
      answers.set(playerId, payload.target);
      // Keep the original route-choice test's receipt ID for the first question.
      const id = round ? `choice-${round}-${playerId}` : `choice-${playerId}`;
      app.host.playFeedback(playerId, 'ui.confirm', { id });
      app.host.rumble(playerId, { id: `${id}-rumble`, low: .25, high: .1, durationMs: 80 });
    } else if (event === 'reveal') {
      if (revealed || !app.online.size || [...app.online].some(id => !answers.has(id))) return;
      revealed = true;
      for (const [id, answer] of answers) if (answer === questions[round % 2].answer) players.get(id).score++;
    } else if (event === 'next') {
      if (!revealed) return;
      round++; revealed = false; answers.clear();
    } else return;
    refresh();
  });
  publish(); return app;
}
if (isMain(import.meta.url)) await run(startGame);
