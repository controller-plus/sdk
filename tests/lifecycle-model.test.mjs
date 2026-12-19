import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, settle } from './review-hooks-fixture.mjs';
import { encodeInput, encodeRelayed } from '../src/wire.mjs';

const actions = ['remove', 'close', 'throw', 'reconnect'];
const held = { axes: [0, 0, 0, 0], buttons: [1, ...Array(15).fill(0)] };

test('random callbacks preserve seat and room invariants across rosters, promotions and shutdown', async t => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const coverage = {}, seeds = process.env.HOOK_LIFECYCLE_SEED ? [+process.env.HOOK_LIFECYCLE_SEED] : Array.from({ length: 128 }, (_, i) => i + 1);
  let checks = 0;
  for (const seed of seeds) {
    let state = seed, c, wire, armed, serial = 0;
    const trace = [], snapshots = new Set(), denied = new Set();
    const random = n => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return (state >>> 0) % n; };
    const emitRoster = () => c.room.session.emit('state', { room: { players: [...wire.values()].map(p => ({ ...p })) } });
    const check = () => {
      checks++;
      const room = c.room, current = new Set(room.players.values());
      assert.ok(['open', 'closed'].includes(room.lifecycle));
      for (const player of current) {
        snapshots.add(player);
        assert.equal(player.lifecycle, room.closed ? 'retired' : denied.has(player) ? 'removal-pending' : 'present');
      }
      for (const player of snapshots) if (!current.has(player)) assert.equal(player.lifecycle, 'retired');
      for (const [id, entry] of [...room.links, ...room.pendingLinks]) {
        assert.equal(room.lifecycle, 'open');
        assert.equal(room.players.get(id).lifecycle, 'present');
        assert.equal(room.players.get(id).connected, true);
        assert.equal(entry.link.closed, false);
      }
      for (const context of c.contexts) assert.equal(context.isActive(),
        !room.closed && room.players.get(context.playerId)?.lifecycle === 'present' &&
        room.players.get(context.playerId)?.connected === true && !context.link.closed && room.links.get(context.playerId)?.context === context);
      if (room.closed) {
        assert.ok(c.pcs.every(pc => pc.closed));
        assert.equal(room.session.closed, true);
        for (const map of [room.links, room.pendingLinks, room.tracks, room.views, room.sentViews,
          room.connectionUpdates.entries, room.instrumentUpdates.entries, room.surfaceUpdates.pending]) assert.equal(map.size, 0);
        assert.equal(room.viewUpdates.timer, null);
        assert.equal(room.removalUpdates.timer, null);
      }
    };
    const run = async (label, callback) => {
      trace.push(label);
      try { await callback(); }
      catch (error) {
        const errors = error instanceof AggregateError ? error.errors : [error];
        assert.ok(errors.length && errors.every(value => /^model listener /.test(value.message)), 'unexpected callback failure: ' + error.stack);
      }
      await settle();
      armed = null;
      check();
      t.mock.timers.tick(50);
      check();
    };
    const start = () => {
      c = fixture(t);
      wire = new Map([['p1', { id: 'p1', name: 'First', connected: true, link: 1 }]]);
      c.room.session.command = (command, payload) => {
        if (command === 'remove') return false; // Keep the refusal window open.
        if (payload.playerId && ['signal', 'view', 'surface-patch', 'feedback'].includes(command)) {
          assert.equal(c.room.lifecycle, 'open');
          assert.equal(c.room.players.get(payload.playerId)?.lifecycle, 'present');
        }
        return true;
      };
      for (const hook of ['join', 'reconnect', 'player-connection', 'peer', 'active-link', 'relay-input', 'input', 'removed']) c.room.on(hook, value => {
        const player = c.room.players.get(value.playerId);
        if (player) snapshots.add(player);
        if (['join', 'reconnect', 'peer', 'relay-input', 'input'].includes(hook) || hook === 'active-link' && value.current) {
          assert.equal(c.room.lifecycle, 'open');
          assert.equal(player?.lifecycle, 'present');
        }
        if (hook === 'active-link' && value.current) assert.equal(value.current.isActive(), true);
        if (!armed || armed.hook !== hook) return;
        const { phase, action } = armed;
        armed = null; // Nested callbacks get the state change, not another random action.
        coverage[phase + '/' + action] = (coverage[phase + '/' + action] || 0) + 1;
        trace.push(hook + ':' + action + ':' + value.playerId);
        if (action === 'throw') throw Error('model listener ' + seed);
        if (action === 'close') return c.room.close();
        if (action === 'remove') {
          if (player?.lifecycle === 'present' && !c.room.closed) denied.add(player);
          return c.room.remove(value.playerId);
        }
        const row = wire.get(value.playerId);
        if (row) { row.link++; row.connected = true; }
        emitRoster();
      });
      check();
    };
    const ensureSeat = async id => {
      if (c.room.closed) start();
      if (c.room.players.get(id)?.lifecycle === 'removal-pending') {
        wire.delete(id);
        await run('ack removal ' + id, emitRoster);
      }
      wire.set(id, { id, name: id, connected: true, link: (wire.get(id)?.link ?? 0) + 1 });
      await run('seat ' + id, emitRoster);
    };
    const offer = async (id, seamless) => {
      await run('offer ' + id, () => c.room.session.emit('signal', { playerId: id, link: 'link' + (++serial).toString().padStart(4, '0'),
        data: { description: { type: 'offer', sdp: 'model' }, extensions: seamless ? ['path-handoff'] : [] } }));
      return c.room.pendingLinks.get(id)?.context;
    };
    const promote = context => {
      if (!context) return;
      if (!context.extensions?.has('path-handoff')) return context.activateLegacy();
      const pc = c.pcs[c.contexts.indexOf(context)];
      c.control(pc, { type: 'path-probe' });
      c.room.session.emit('player-event', { playerId: context.playerId, event: 'sdk-path-drain', payload: { link: context.linkId } });
      c.control(pc, { type: 'path-active' });
    };
    try {
      start();
      const hook = ['join', 'reconnect', 'player-connection'][random(3)];
      armed = { phase: 'roster', hook, action: actions[random(4)] };
      wire.get('p1').link++;
      for (const id of ['p2', 'p3']) wire.set(id, { id, name: id, connected: true, link: 1 });
      await run('roster', emitRoster);
      if (!c.room.closed) for (const id of ['p2', 'p3']) assert.equal(c.room.players.has(id), true, 'unrelated roster row was lost');

      await ensureSeat('p1');
      const first = await offer('p1', false);
      await run('first promotion', () => promote(first));
      const next = await offer('p1', random(2) === 0);
      armed = { phase: 'promotion', hook: 'active-link', action: actions[random(4)] };
      await run('replacement promotion', () => promote(next));
      await run('late packets and output', () => {
        for (const id of ['p1', 'p2', 'p3', 'absent']) {
          const admitted = !c.room.closed && c.room.players.get(id)?.lifecycle === 'present';
          const before = c.room.tracks.get(id);
          c.room.session.emit('device-input', { playerId: id, seq: 900, input: held });
          c.room.session.emit('binary', { path: 'socket', bytes: encodeRelayed(id, encodeInput(held, 901)) });
          c.room.view(id, { kind: 'gamepad', title: 'Model' });
          if (!admitted) {
            assert.equal(c.room.tracks.get(id), before);
            assert.equal(c.room.views.has(id), false);
            assert.equal(c.room.stopFeedback(id), false);
          }
        }
      });

      for (const id of ['p1', 'p2']) {
        await ensureSeat(id);
        const context = await offer(id, false);
        await run('shutdown owner ' + id, () => promote(context));
      }
      await offer('p1', true); // Shutdown owns pending peers as well as active ones.
      armed = { phase: 'shutdown', hook: 'active-link', action: actions[random(4)] };
      await run('shutdown', () => c.room.close());
      await run('repeat shutdown', () => c.room.close());
    } catch (error) {
      error.message += `\nHOOK_LIFECYCLE_SEED=${seed}\n${trace.join('\n')}`;
      throw error;
    } finally { armed = null; c.room.close(); }
  }
  if (!process.env.HOOK_LIFECYCLE_SEED) for (const phase of ['roster', 'promotion', 'shutdown']) for (const action of actions)
    assert.ok(coverage[phase + '/' + action] > 0, 'missing generated callback: ' + phase + '/' + action);
  t.diagnostic(JSON.stringify({ seeds: seeds.length, invariantChecks: checks, callbacks: coverage }));
});
