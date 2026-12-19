import test from 'node:test';
import assert from 'node:assert/strict';
import {GAMES, createGame} from '../examples/games/index.mjs';

// A canvas context that records every call and property write.
function recorder() {
  const calls = [];
  const ctx = new Proxy({canvas: {width: 1280, height: 720}}, {
    get: (target, key) => key in target ? target[key] : () => {calls.push(String(key));},
    set: (target, key, value) => {calls.push('set ' + String(key)); target[key] = value; return true;},
  });
  return {ctx, calls};
}
const players = n => Array.from({length: n}, (_, i) => ({id: 'p' + i, name: 'Player ' + (i + 1)}));

// controller.plus/play and other hosts built on createScene draw the scene's composed frame
// first, then call the game's render() with an fx hook whose 'top' layer copies that frame.
// A render() that drew the game again under the copy would draw every frame twice.
for (const [id, game] of Object.entries(GAMES)) {
  // The Racket Demo has no scene renderer: the scene cannot draw it, so its render() is its one draw.
  if (id === 'racket-demo') continue;
  test(`${game.definition.name}: a host with the scene's frame gets one blit, never a second drawing`, () => {
    for (const n of [game.definition.minPlayers, Math.min(game.definition.maxPlayers, 4)]) {
      const {state} = createGame(id, players(n), 7), {ctx, calls} = recorder(), layers = [];
      game.render(ctx, state.public, {time: 1, fx: {draw: (layer, c) => {layers.push(layer); assert.equal(c, ctx);}}});
      assert.deepEqual(layers, ['top'], `${n} players: only the composed frame is drawn`);
      assert.deepEqual(calls, [], `${n} players: nothing else touches the canvas`);
    }
  });
}
