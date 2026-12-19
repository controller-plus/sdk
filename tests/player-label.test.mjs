import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {validatePlayerLabel} from '../src/protocol.mjs';
import {privateView} from '../src/instruments.mjs';
import {ControllerHost,serveControllerAssets} from '../adapters/node-host.mjs';
import {withControllerTest,waitFor} from '../testing/index.mjs';

// An outside review (15 Nov 2026): a four-player game needs to tell each phone which player it is,
// and the only lasting way (instruments.lcd) hid the route and ping.
test('playerLabel is up to 16 printable ASCII characters, checked when a view is sent', () => {
  for (const ok of ['', 'P1', 'P1 RED', 'x'.repeat(16), '~ !09Az']) assert.equal(validatePlayerLabel(ok), ok);
  for (const bad of ['x'.repeat(17), 'é', 'P1\nRED', '\x7f', 1, null, ['P1']])
    assert.throws(() => validatePlayerLabel(bad), {code: 'invalid_view'}, JSON.stringify(bad));
  assert.equal(privateView({kind: 'gamepad', playerLabel: 'P1 RED'}).playerLabel, 'P1 RED');
  assert.throws(() => privateView({kind: 'gamepad', playerLabel: 'PLAYER ONE IN RED'}), {code: 'invalid_view'});
});

test("the browser controller shows a game's playerLabel in place of the typed name, with the route under it", {timeout: 40000}, async () => {
  const server = http.createServer(async (req, res) => { if (await serveControllerAssets(req, res)) return; res.writeHead(204).end(); });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const host = new ControllerHost({server, origin: 'http://127.0.0.1:' + server.address().port, game: {id: 'label-test', name: 'Label test'}});
  host.setDefaultView({kind: 'gamepad'});
  try {
    await withControllerTest({}, async driver => {
      const phone = await driver.openPhone(host.credentials().joinURL, {name: 'Kaan', mode: 'gamepad'});
      const seat = await phone.ready();
      // The gamepad's accessible line says what its screen shows: label, name, route, hint.
      const status = () => phone.evaluate("document.getElementById('pad-status').textContent");
      await waitFor(async () => (await status()).startsWith('Kaan · '), {message: 'the typed name first'});
      host.setView(seat.playerId, {kind: 'gamepad', playerLabel: 'P1 RED'});
      await waitFor(async () => (await status()).startsWith('P1 RED · Kaan · '), {message: 'the label first'});
      const route = (await status()).split(' · ')[2];
      assert.ok(route && route !== 'NOT CONNECTED', 'the route stays on the screen: ' + await status());
      // Game lines (instruments.lcd) keep the label, and a player joining does not cover them.
      host.setView(seat.playerId, {kind: 'gamepad', playerLabel: 'P1 RED', instruments: {lcd: ['LAP 2/3']}});
      await waitFor(async () => (await phone.evaluate("document.getElementById('pad-readout').textContent")) === 'Game screen: LAP 2/3');
      const other = await driver.openPhone(host.credentials().joinURL, {name: 'Bo', mode: 'gamepad'});
      await other.ready();
      await waitFor(async () => (await phone.snapshot()).details.some(d => /Bo joined/.test(d.text || d)), {message: 'the join is in Connection details'});
      assert.ok(!/Bo joined/.test((await phone.snapshot()).status?.text || ''), 'the join notice does not cover the game lines');
      await other.close?.();
      // A label the protocol refuses (a host that skips the check) is not drawn.
      [...host.players.values()].find(p => p.id === seat.playerId).socket.send(JSON.stringify({v: 1, type: 'view', view: {kind: 'gamepad', playerLabel: 'TOO LONG FOR THE SCREEN'}}));
      await waitFor(async () => (await status()).startsWith('Kaan · '), {message: 'an invalid label is not drawn'});
      // Taking the label away shows the typed name again.
      host.setView(seat.playerId, {kind: 'gamepad', playerLabel: 'P1'});
      await waitFor(async () => (await status()).startsWith('P1 · Kaan'));
      host.setView(seat.playerId, {kind: 'gamepad'});
      await waitFor(async () => (await status()).startsWith('Kaan · '), {message: 'no label: the typed name'});
      assert.equal((await phone.snapshot()).error, null);
    });
  } finally { await host.close(); server.closeAllConnections(); await new Promise(r => server.close(r)); }
});
