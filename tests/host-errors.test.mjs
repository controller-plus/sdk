import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { WebSocket } from 'ws';
import { ControllerHost } from '../adapters/node-host.mjs';
import { Session } from '../src/client.mjs';
import { NEUTRAL } from '../src/controls.mjs';

// A bug in the game's own listener stays in the game: the phone sees nothing (no private
// diagnostics), stays connected, and the error reaches the host's 'error' listeners.
test('game callback exceptions do not reach or disconnect the controller', async (t) => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); await new Promise((r) => server.close(r)); });
  const errors = [];
  host.on('error', (error) => errors.push(error.message));
  host.on('input', (frame) => { if (frame.input.buttons[0]) throw Error('private-internal-diagnostic'); });
  host.on('join', () => { throw Error('join-listener-bug'); });
  const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => phone.close());
  const phoneErrors = [];
  phone.on('error', (e) => phoneErrors.push(e));
  await phone.connect();
  const input = NEUTRAL();
  input.buttons[0] = 1;
  phone.input(input, true);
  for (let i = 0; i < 100 && errors.length < 2; i++) await new Promise((r) => setTimeout(r, 10));
  assert.deepEqual([...new Set(errors)].sort(), ['join-listener-bug', 'private-internal-diagnostic']);
  // Still connected: the next input arrives.
  const next = new Promise((resolve) => host.once('input', resolve));
  phone.input({ ...NEUTRAL(), buttons: NEUTRAL().buttons.map((_, i) => (i === 1 ? 1 : 0)) }, true);
  assert.equal((await next).input.buttons[1], 1);
  assert.equal(phoneErrors.length, 0);
  assert.equal(host.players.size, 1);
});
