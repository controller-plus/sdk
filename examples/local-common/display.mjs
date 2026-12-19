export const colors = ['#78e2c5', '#ffb492'];
export const count = (value, word, plural = word + 's') => `${value} ${value === 1 ? word : plural}`;
export async function display(render) {
  const meta = await (await fetch('/meta.json')).json();
  document.title = meta.title;
  document.querySelector('#title').textContent = meta.title;
  document.querySelector('#hint').textContent = meta.hint;
  let revision = -1;
  async function update() {
    try {
      const state = await (await fetch('/state.json')).json();
      if (revision !== state.revision) {
        revision = state.revision;
        document.querySelector('#qr').src = '/qr.svg?v=' + revision;
        document.querySelector('#join').href = state.joinURL;
      }
      document.querySelector('#roster').replaceChildren(...state.room.players.map(p => {
        const li = document.createElement('li');
        li.textContent = `${p.id} · ${p.name} · ${p.connected ? 'connected' : 'seat kept'}`; return li;
      }));
      render(state.game, state);
      document.documentElement.dataset.ready = 'true';
    } catch { document.querySelector('#score').textContent = 'Connection lost. Keep the game server running.'; }
    setTimeout(update, 100);
  }
  await update();
  return meta;
}

export function canvas() {
  return document.querySelector('#game').getContext('2d');
}
export function label(ctx, text, x, y, size = 20, color = '#e5edf6') {
  ctx.fillStyle = color; ctx.font = `${size}px system-ui`; ctx.fillText(text, x, y);
}
