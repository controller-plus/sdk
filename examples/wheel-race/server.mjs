import { createLocal, effect, simulation, isMain, run } from '../local-common/runtime.mjs';

const FROM = .2; // BOOST starts from this charge on: the ring turns blue, the display says READY and the car takes it.

export async function startGame(options = {}) {
  const app = await createLocal({ id: 'wheel-race', title: 'Wheel race', port: 49701,
    folder: new URL('./', import.meta.url), hint: 'Choose Wheel in MENU. Give gas, then tilt or drag to steer. Hold BOOST on the straights. Three laps; START races again.', ...options });
  const players = new Map(); app.players = players;
  const view = { kind: 'gamepad', title: 'Wheel race', completeControls: true, modes: ['wheel', 'gamepad'], motion: 'steering',
    // The one button this game has, large beside the gas. The ring round it is `charge` below.
    cockpit: { right: { button: 'face.south', label: 'BOOST', look: 'boost', needs: FROM } },
    // Gamepad and older phones print these names instead.
    faceLabels: { 'face.south': 'BOOST', 'face.east': 'A', 'face.west': 'Y', 'face.north': 'X' },
    hint: 'GAS: right pedal · BRAKE: left pedal · Drag or tilt to steer · BOOST: faster while it lasts' };
  function readouts(p) {
    return { rpm: Math.min(1, Math.round(p.speed / 240 * 10) / 10), shift: p.speed > 205,
      charge: { 'face.south': Math.floor(p.boost * 50) / 50 }, // rounded down: a ring never looks ready too early
      lcd: [`LAP ${Math.min(3, p.laps + 1)}/3  SPEED ${Math.round(p.speed)}`,
        p.laps >= 3 ? 'START TO RACE AGAIN' : p.boosting ? 'BOOST!' : p.speed < 20 ? 'GAS TO ACCELERATE' : p.boost < FROM ? 'BOOST FILLS UP' : 'BOOST READY'] };
  }
  app.host.setDefaultView(view);
  app.host.on('join', ({ playerId, resumed }) => {
    if (!resumed) players.set(playerId, { id: playerId, distance: 0, lane: players.size ? .3 : -.3, speed: 0, laps: 0, boost: 1, boosting: false, gas: false, start: false });
    app.host.setView(playerId, view);
    app.host.instruments(playerId, readouts(players.get(playerId))); publish();
  });
  app.host.on('leave', ({ playerId }) => { const p = players.get(playerId); if (p) p.speed = 0; });
  app.host.on('removed', ({ playerId }) => { players.delete(playerId); publish(); });
  app.host.on('input', ({ playerId, input }) => {
    const p = players.get(playerId); if (!p) return;
    const gas = input.buttons[7] > .1;
    if (gas && !p.gas && app.online.has(playerId)) effect(app, playerId, 'ui.confirm');
    p.gas = gas;
    if (input.buttons[9] > .5 && !p.start && p.laps >= 3) { p.distance = p.laps = p.speed = 0; }
    p.start = input.buttons[9] > .5;
  });
  function publish() {
    app.host.publish({ length: 600, players: [...players.values()].map(({ id, distance, lane, speed, laps, boosting }) => ({ id, distance, lane, speed, laps, boosting })) });
    for (const p of players.values()) {
      if (!app.online.has(p.id)) continue;
      app.host.instruments(p.id, readouts(p));
    }
  }
  simulation(app, dt => {
    for (const p of players.values()) {
      if (!app.online.has(p.id) || p.laps >= 3) { p.speed = 0; p.boosting = false; continue; }
      const input = app.inputs.get(p.id), gas = input.buttons[7], brake = input.buttons[6];
      // BOOST starts from a fifth of a charge, burns to the end and then fills up again.
      p.boosting = input.buttons[0] > .5 && (p.boosting ? p.boost > 0 : p.boost >= FROM);
      p.boost = Math.max(0, Math.min(1, p.boost + dt * (p.boosting ? -.5 : .12)));
      p.speed += (gas * (p.boosting ? 340 : 240) * (1 - brake) - p.speed) * Math.min(1, dt * 4);
      p.lane = Math.max(-1, Math.min(1, p.lane + input.axes[0] * dt));
      p.distance += p.speed * dt;
      const laps = Math.min(3, Math.floor(p.distance / 600));
      if (laps > p.laps) { p.laps = laps; effect(app, p.id, laps === 3 ? 'game.win' : 'ui.confirm'); }
    }
  }, publish);
  publish(); return app;
}
if (isMain(import.meta.url)) await run(startGame);
