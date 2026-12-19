import { display, count } from '/display.mjs';
const image = document.createElement('img'); image.alt = 'Scene drawn by the Godot game';
document.querySelector('#stage').replaceChildren(image);
await display(state => {
  if (!state?.svg) { document.querySelector('#score').textContent = 'Waiting for Godot…'; return; }
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(state.svg);
  document.querySelector('#score').textContent = state.players.map(p => `${p.id}: ${count(p.score, 'point')}`).join('   |   ');
});
