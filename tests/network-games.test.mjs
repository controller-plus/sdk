import test from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { GAMES } from '../examples/games/index.mjs';
import { NEUTRAL } from '../src/controls.mjs';

for (const [id, entities] of [['bumper-circuit', 'cars'], ['orbit-crew', 'ships']]) test(`${id} pauses one reserved player and keeps progress on resume`, () => {
  const api = new EventEmitter();
  const report = { state: 'connected', route: 'peer', network: 'cellular', pingMs: 65 };
  api.players = new Map([['p1', { id: 'p1', name: 'Ada', connection: report, reservedUntil: null }], ['p2', { id: 'p2', name: 'Bo', connection: report, reservedUntil: null }]]);
  const game = GAMES[id], state = game.create([...api.players.values()], 42), inputs = {};
  state.public.phase = 'play';
  const stop = game.connections(state, api, inputs), [p1, p2] = state.public[entities];
  p1.score = 42;
  // Steer and hold the right trigger: Bumper Circuit's cars need gas to move (Orbit Crew reads it as fire).
  const held = () => { const input = { ...NEUTRAL(), axes: [1, 0, 0, 0] }; input.buttons = [...input.buttons]; input.buttons[7] = 1; return input; };
  inputs.p1 = held(); inputs.p2 = held();
  const before = [p1.x, p1.y], other = [p2.x, p2.y];
  api.players.get('p1').connection = { ...report, state: 'reconnecting', pingMs: null };
  api.players.get('p1').reservedUntil = Date.now() + 300000;
  api.emit('disconnect', { playerId: 'p1', reservedUntil: api.players.get('p1').reservedUntil });
  game.step(state, inputs, .1);
  assert.deepEqual([p1.x, p1.y], before); assert.notDeepEqual([p2.x, p2.y], other);
  assert.equal(p1.score, 42); assert.equal(p1.connection.state, 'reconnecting');
  assert.ok(inputs.p1.buttons.every(v => v === 0));
  api.players.get('p1').connection = { ...report, network: 'wifi', pingMs: 12 };
  api.players.get('p1').reservedUntil = null;
  api.emit('join', { playerId: 'p1', name: 'Ada', resumed: true });
  assert.equal(state.public[entities][0], p1); assert.equal(p1.score, 42);
  assert.equal(p1.connection.network, 'wifi'); assert.equal(p1.connection.pingMs, 12);
  assert.equal(p1.reservedUntil, null);
  api.emit('removed', { playerId: 'p1', reason: 'expired' });
  assert.equal(state.public[entities].some(p => p.id === 'p1'), false);
  assert.equal(state.public.players.some(p => p.id === 'p1'), false);
  assert.equal(inputs.p1, undefined);
  stop(); assert.equal(api.listenerCount('disconnect'), 0);
});
