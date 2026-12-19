import {GAMES, type Player} from '../examples/games/index.js';
import type {ControllerHost} from '../adapters/node-host.js';

declare const host: ControllerHost;
const player: Player = {id: 'keyboard', name: 'Player', source: 'keyboard', controllerMode: 'keyboard'};
for (const id of ['rally-court', 'racket-demo', 'plane-demo', 'car-demo', 'gamepad-demo'] as const) {
  const module = GAMES[id], state = module.create([player], 1);
  module.view(state, player.id, {mode: 'keyboard', source: player.source, motion: {tilt: 'off', receiving: false}});
  const binding = module.connect(host, state, {autoStart: false, modes: {[player.id]: 'keyboard'}});
  binding.setMode?.(player.id, 'remote', {hand: 'left'});
  // @ts-expect-error Hand is left or right.
  binding.setMode?.(player.id, 'remote', {hand: 'other'});
  binding.close();
}
