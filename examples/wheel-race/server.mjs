import { createLocal, effect, simulation, isMain, run } from '../local-common/runtime.mjs';

export async function startGame(options = {}) {
  const app = await createLocal({ id: 'wheel-race', title: 'Wheel race', port: 49701,
    folder: new URL('./', import.meta.url), hint: 'Choose Wheel in MENU. Give gas, then tilt or drag to steer. Three laps; START races again.', ...options });
  const players = new Map(); app.players = players;
  const view = { kind: 'gamepad', title: 'Wheel race', completeControls: true, modes: ['wheel', 'gamepad'], motion: 'steering',
    hint: 'GAS: right pedal · BRAKE: left pedal · Drag or tilt to steer' };
  function readouts(p) {
    return { rpm: Math.round(p.speed / 240 * 10) / 10, shift: p.speed > 205,
      lcd: [`LAP ${Math.min(3, p.laps + 1)}/3`, `SPEED ${Math.round(p.speed)}`,
        p.laps >= 3 ? 'START TO RACE AGAIN' : 'GAS TO ACCELERATE'] };
  }
  app.host.setDefaultView(view);
  app.host.on('join', ({ playerId, resumed }) => {
    if (!resumed) players.set(playerId, { id: playerId, distance: 0, lane: players.size ? .3 : -.3, speed: 0, laps: 0, gas: false, start: false });
    app.host.setView(playerId, view);
    app.host.instruments(playerId, readouts(players.get(playerId))); publish();
  });
  app.host.on('leave', ({ playerId }) => { const p = players.get(playerId); if (p) p.speed = 0; });
  app.host.on('removed', ({ playerId }) => { players.delete(playerId); publish(); });
  app.host.on('input', ({ playerId, input }) => {
    const p = players.get(playerId); if (!p) return;
    const gas = Math.max(input.buttons[7], input.buttons[0]) > .1;
    if (gas && !p.gas && app.online.has(playerId)) effect(app, playerId, 'ui.confirm');
    p.gas = gas;
    if (input.buttons[9] > .5 && !p.start && p.laps >= 3) { p.distance = p.laps = p.speed = 0; }
    p.start = input.buttons[9] > .5;
  });
  function publish() {
    app.host.publish({ length: 600, players: [...players.values()].map(({ id, distance, lane, speed, laps }) => ({ id, distance, lane, speed, laps })) });
    for (const p of players.values()) {
      if (!app.online.has(p.id)) continue;
      app.host.instruments(p.id, readouts(p));
    }
  }
  simulation(app, dt => {
    for (const p of players.values()) {
      if (!app.online.has(p.id) || p.laps >= 3) { p.speed = 0; continue; }
      const input = app.inputs.get(p.id), gas = Math.max(input.buttons[7], input.buttons[0]), brake = input.buttons[6];
      p.speed += (gas * 240 * (1 - brake) - p.speed) * Math.min(1, dt * 4);
      p.lane = Math.max(-1, Math.min(1, p.lane + input.axes[0] * dt));
      p.distance += p.speed * dt;
      const laps = Math.min(3, Math.floor(p.distance / 600));
      if (laps > p.laps) { p.laps = laps; effect(app, p.id, laps === 3 ? 'game.win' : 'ui.confirm'); }
    }
  }, publish);
  publish(); return app;
}
if (isMain(import.meta.url)) await run(startGame);
