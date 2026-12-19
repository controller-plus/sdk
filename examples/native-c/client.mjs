import { display, count } from '/display.mjs';
const terminal = document.createElement('pre'); terminal.setAttribute('aria-label', 'Native C terminal output');
document.querySelector('#stage').replaceChildren(terminal);
await display(state => {
  terminal.textContent = state?.screen || 'Waiting for the C game…';
  document.querySelector('#score').textContent = state?.players.map(p => `${p.id}: ${count(p.score, 'point')} · aim ${p.aimX.toFixed(2)}, ${p.aimY.toFixed(2)}`).join('   |   ') || '';
});
