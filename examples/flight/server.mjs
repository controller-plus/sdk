import { createLocal, effect, simulation, isMain, run } from '../local-common/runtime.mjs';

export async function startGame(options = {}) {
  const app = await createLocal({ id: 'flight', title: 'Flight', port: 49702,
    folder: new URL('./', import.meta.url), hint: 'Choose Flight in MENU. Raise the throttle. Tilt or drag to fly through the rings. LEVEL resets your hold.', ...options });
  const players = new Map(); app.players = players;
  const view = stall => ({ kind: 'gamepad', title: 'Flight', completeControls: true, modes: ['flight', 'gamepad'], motion: 'flight',
    // The one button this game has, large under the right thumb. Gamepad and older phones print `faceLabels` instead.
    cockpit: { right: { button: 'face.south', label: 'SIGNAL', look: 'fire' } },
    faceLabels: { 'face.south': 'SIGNAL', 'face.east': 'A', 'face.west': 'Y', 'face.north': 'X' },
    hint: 'Throttle: lever or R2 · Roll and pitch: tilt, drag or left stick · SIGNAL: a sound and a shake', instruments: { stall } });
  app.host.setDefaultView(view(false));
  app.host.on('join', ({ playerId, resumed }) => {
    if (!resumed) players.set(playerId, { id: playerId, x: 300 + players.size * 170, y: 330, distance: 0, rings: 0, next: 100, fire: false, stall: null });
    app.host.setView(playerId, view(players.get(playerId).stall ?? false)); publish();
  });
  app.host.on('removed', ({ playerId }) => { players.delete(playerId); publish(); });
  app.host.on('input', ({ playerId, input }) => {
    const p = players.get(playerId); if (!p) return;
    const fire = input.buttons[0] > .5;
    if (fire && !p.fire && app.online.has(playerId)) effect(app, playerId, 'ui.confirm');
    p.fire = fire;
  });
  function publish() {
    app.host.publish({ players: [...players.values()].map(({ id, x, y, distance, rings, next, stall }) => ({ id, x, y, distance, rings, next, stall })) });
  }
  simulation(app, dt => {
    for (const p of players.values()) {
      if (!app.online.has(p.id)) continue;
      const input = app.inputs.get(p.id), throttle = Math.max(0, -input.axes[3], input.buttons[7]);
      p.x = Math.max(50, Math.min(850, p.x + input.axes[0] * 180 * dt));
      p.y = Math.max(80, Math.min(480, p.y + input.axes[1] * 180 * dt));
      p.distance += throttle * 80 * dt;
      const stall = throttle < .15;
      if (p.stall !== stall) { p.stall = stall; app.host.setView(p.id, view(stall)); }
      if (p.distance >= p.next) {
        // A broad central ring makes this a small starter rather than a flight simulator.
        if (Math.hypot((p.x - 450) / 2, p.y - 280) < 160) { p.rings++; effect(app, p.id, 'ui.confirm'); }
        p.next += 100;
      }
    }
  }, publish);
  publish(); return app;
}
if (isMain(import.meta.url)) await run(startGame);
