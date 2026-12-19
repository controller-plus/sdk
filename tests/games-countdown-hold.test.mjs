import test from 'node:test';
import assert from 'node:assert/strict';
import {GAMES, createGame} from '../examples/games/index.mjs';
import {NEUTRAL} from '../src/controls.mjs';
import {phonePhase} from '../examples/games/common.mjs';

// Every controller (browser, iOS and Android) lets go of all held keys when its view's phase
// changes. These games ask the player to keep a key held through GO: GAS through the lights for a
// rocket start (Bumper Circuit), flying and firing during the 3-2-1 (Orbit Crew), the throttle
// set during the count (Sky Slalom). So from the count into play the phone's view must not change
// at all: same phase, and nothing else that would make the binding send a new view.
for (const id of ['bumper-circuit', 'orbit-crew', 'sky-slalom']) {
  test(`${GAMES[id].definition.name}: a key held at GO stays held`, () => {
    const game = GAMES[id], {state: g} = createGame(id, [{id: 'me', name: 'Kaan', source: 'phone'}], 3);
    assert.equal(g.public.phase, 'countdown');
    const {instruments: lcdBefore, ...before} = game.view(g, 'me');
    for (let t = 0; t < 4 && g.public.phase === 'countdown'; t += 1 / 30) game.step(g, {me: NEUTRAL()}, 1 / 30);
    assert.equal(g.public.phase, 'play');
    const {instruments: lcdAfter, ...after} = game.view(g, 'me');
    assert.deepEqual(after, before, 'the view the phone keeps is the same at GO; only the LCD changes');
    assert.notDeepEqual(lcdAfter, lcdBefore);
  });
}

test('only the count joins the phase after it: the end of a round and other phases reach the phone as they are', () => {
  assert.equal(phonePhase('countdown'), 'play');
  for (const phase of ['play', 'end', 'lobby', 'day', 'night', 'reveal', undefined]) assert.equal(phonePhase(phase), phase);
});
