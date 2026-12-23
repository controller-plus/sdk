import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import net from 'node:net';
import { randomBytes } from 'node:crypto';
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

// What a stranger on the network can send to the game's port. Node leaves an upgrade's errors to
// its listeners: one thrown or emitted there without a handler would end the game's process, and
// the test runner reports it as a failure of the file.
test('malformed and reset WebSocket requests never end the game', { timeout: 5000 }, async (t) => {
  const server = http.createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address();
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}` });
  const sockets = [];
  t.after(async () => { for (const s of sockets) s.destroy(); await host.close(); await new Promise((r) => server.close(r)); });
  const ask = (address, reset) => new Promise((resolve) => {
    let answer = '';
    const socket = net.connect(port, '127.0.0.1', () => {
      socket.write(`GET ${address} HTTP/1.1\r\nHost: x\r\nConnection: Upgrade\r\nUpgrade: websocket\r\n`
        + `Sec-WebSocket-Version: 13\r\nSec-WebSocket-Key: ${randomBytes(16).toString('base64')}\r\n\r\n`);
      if (reset) setTimeout(() => { socket.resetAndDestroy(); }, 60);
    });
    sockets.push(socket);
    socket.on('data', (data) => { answer += data; });
    socket.on('error', () => {});
    socket.on('close', () => setTimeout(() => resolve(answer.split('\r\n')[0]), 40));
  });
  for (const address of ['//', '//[', '/other']) assert.equal(await ask(address), 'HTTP/1.1 404 Not Found', address);
  // With a second WebSocket service on the server, other addresses are left to it.
  const seen = [];
  server.on('upgrade', (req) => { seen.push(req.url); });
  for (const address of ['//', '/other']) assert.equal(await ask(address, true), '', address);
  assert.deepEqual(seen, ['//', '/other']);
  // The controller's own address still works.
  const phone = Session.fromQR(host.credentials().joinURL, { WebSocketImpl: WebSocket, reconnect: false });
  t.after(() => phone.close());
  await phone.connect();
  assert.equal(host.players.size, 1);
});
