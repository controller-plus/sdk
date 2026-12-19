import { movement } from '../../src/controls.mjs';
import { createLocal, effect, simulation, isMain, run } from '../local-common/runtime.mjs';

export async function startGame(options = {}) {
  const localPhaser = process.env.PHASER_FILE;
  const app = await createLocal({ id: 'phaser-arena', title: 'Phaser arena', port: 49700,
    folder: new URL('./', import.meta.url), hint: 'Move with the left stick. Press the bottom face button to dash. Collect the gold disc.',
    assets: localPhaser ? { '/phaser.js': localPhaser } : {}, meta: { localPhaser: !!localPhaser }, ...options });
  const players = new Map(); let coin = { x: 475, y: 280 }, collected = 0;
  app.players = players;
  const view = { kind: 'gamepad', title: 'Phaser arena', completeControls: true, labels: 'standard',
    modes: ['gamepad'], hint: 'Left stick: move · Bottom button: dash' };
  app.host.setDefaultView(view);
  app.host.on('join', ({ playerId, resumed }) => {
    if (!resumed) players.set(playerId, { id: playerId, x: 330 + players.size * 110, y: 280, score: 0, dashes: 0, boost: 0, down: false });
    app.host.setView(playerId, view); publish();
  });
  app.host.on('removed', ({ playerId }) => { players.delete(playerId); publish(); });
  app.host.on('input', ({ playerId, input }) => {
    const p = players.get(playerId); if (!p) return;
    const down = input.buttons[0] > .5;
    if (down && !p.down && app.online.has(playerId)) { p.boost = .3; p.dashes++; effect(app, playerId, 'ui.confirm'); }
    p.down = down;
  });
  function publish() {
    app.host.publish({ coin, players: [...players.values()].map(({ id, x, y, score, dashes }) => ({ id, x, y, score, dashes })) });
  }
  simulation(app, dt => {
    for (const p of players.values()) {
      if (!app.online.has(p.id)) continue;
      const [x, y] = movement(app.inputs.get(p.id));
      p.boost = Math.max(0, p.boost - dt);
      const speed = p.boost ? 420 : 180;
      p.x = Math.max(22, Math.min(878, p.x + x * speed * dt));
      p.y = Math.max(22, Math.min(538, p.y + y * speed * dt));
      if (Math.hypot(p.x - coin.x, p.y - coin.y) < 30) {
        p.score++; collected++; coin = { x: 80 + collected * 173 % 740, y: 80 + collected * 97 % 400 };
        effect(app, p.id, 'ui.confirm');
      }
    }
  }, publish);
  publish(); return app;
}
if (isMain(import.meta.url)) await run(startGame);
