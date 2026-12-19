import { display, canvas, label, colors, count } from '/display.mjs';
const ctx = canvas();
await display(state => {
  ctx.fillStyle = '#172b3a'; ctx.fillRect(0, 0, 900, 560);
  label(ctx, `QUESTION ${state.round + 1}`, 50, 65, 20, '#7edbc5');
  label(ctx, state.question, 50, 145, 31);
  label(ctx, state.revealed ? `Answer: ${state.answer}` : `${count(state.answered, 'answer')} locked`, 50, 205, 24, '#ffce8e');
  label(ctx, state.revealed ? 'Tap NEXT on a phone for another question.' : 'Choose privately, then tap REVEAL on a phone.', 50, 260, 20, '#adbecd');
  state.players.forEach((p, i) => {
    ctx.fillStyle = '#213d4d'; ctx.fillRect(50 + i * 390, 330, 350, 150);
    label(ctx, p.id, 75 + i * 390, 375, 24, colors[i % 2]);
    label(ctx, count(p.score, 'point'), 75 + i * 390, 435, 32);
  });
  document.querySelector('#score').textContent = 'Each phone sees only its own answer until reveal.';
});
