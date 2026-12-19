import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import {ControllerHost, serveControllerAssets} from '../adapters/node-host.mjs';
import {findChrome, withControllerTest, waitFor} from '../testing/index.mjs';

test('phone reports MENU mode choices and its current mode again after reconnect', {timeout: 45000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = http.createServer(async (req, res) => {
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(204).end();
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(49440, '127.0.0.1', resolve);});
  const host = new ControllerHost({server, origin: `http://127.0.0.1:${server.address().port}`});
  const changes = [];
  host.on('event', frame => {if (frame.event === 'controller-mode') changes.push(frame);});
  try {
    host.setDefaultView({kind: 'remote', title: 'Mode test', modes: ['remote', 'gamepad'], stick: true, buttons: [{id: 'face.south', label: 'Swing'}]});
    await withControllerTest({}, async driver => {
      const phone = await driver.openPhone(host.credentials().joinURL);
      const seat = await phone.ready();
      await waitFor(() => changes.some(f => f.playerId === seat.playerId && f.payload.mode === 'remote'));
      assert.deepEqual(changes.at(-1).payload,{mode:'remote',hand:'right'});
      await phone.setSetting('hand','left');
      await waitFor(()=>changes.at(-1)?.payload.hand==='left');
      const leftCount=changes.length;
      await phone.reload();await phone.ready();
      await waitFor(()=>changes.length>leftCount);
      assert.deepEqual(changes.at(-1).payload,{mode:'remote',hand:'left'});
      await phone.setSetting('mode', 'gamepad');
      await waitFor(() => changes.at(-1)?.payload.mode === 'gamepad');
      assert.equal(changes.at(-1).playerId, seat.playerId);
      assert.deepEqual(changes.at(-1).payload,{mode:'gamepad'});
      const gamepadCount=changes.length;
      await phone.setSetting('hand','right');
      assert.equal(changes.length,gamepadCount,'Hand changes outside Remote send no controller-mode');
      const before = changes.length;
      await phone.reload(); await phone.ready();
      await waitFor(() => changes.length > before);
      assert.equal(changes.at(-1).playerId, seat.playerId);
      assert.equal(changes.at(-1).payload.mode, (await phone.snapshot()).mode);
    });
  } finally {
    await host.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});

test('a dedicated Remote reports Hand on join, Hand changes, reconnect and reload without a modes list', {timeout: 45000}, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const server = http.createServer(async (req, res) => {
    if (await serveControllerAssets(req, res)) return;
    res.writeHead(204).end();
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(49440, '127.0.0.1', resolve);});
  const host = new ControllerHost({server, origin: `http://127.0.0.1:${server.address().port}`});
  const changes = [];
  host.on('event', frame => {if (frame.event === 'controller-mode') changes.push(frame);});
  host.setDefaultView({kind: 'remote', stick: false, buttons: [{id: 'face.south', label: 'Swing'}]});
  try {
    await withControllerTest({}, async driver => {
      const phone = await driver.openPhone(host.credentials().joinURL);
      const seat = await phone.ready();
      await waitFor(() => changes.length, {message: 'Dedicated Remote reports its mode on join'});
      assert.deepEqual(changes.at(-1).payload, {mode: 'remote', hand: 'right'});
      await phone.setSetting('hand', 'left');
      await waitFor(() => changes.at(-1)?.payload.hand === 'left');
      let before = changes.length;
      await phone.disconnect(); await phone.reconnect();
      await waitFor(() => changes.length > before);
      assert.deepEqual(changes.at(-1).payload, {mode: 'remote', hand: 'left'});
      before = changes.length;
      await phone.reload();
      await waitFor(() => changes.length > before);
      assert.deepEqual(changes.at(-1).payload, {mode: 'remote', hand: 'left'});
      assert.ok(changes.every(frame => frame.playerId === seat.playerId));
      // A plain gamepad still needs to opt in to controller-mode reports.
      host.setView(seat.playerId, {kind: 'gamepad'});
      await waitFor(async () => (await phone.snapshot()).viewKind === 'gamepad');
      before = changes.length;
      await phone.setSetting('mode', 'gamepad');
      await phone.setSetting('mode', 'remote');
      await phone.setSetting('hand', 'right');
      await phone.reload();
      assert.equal(changes.length, before, 'unlisted modes in a gamepad view do not report');
      host.setView(seat.playerId, {kind: 'gamepad', modes: ['gamepad']});
      await waitFor(() => changes.length > before);
      assert.deepEqual(changes.at(-1).payload, {mode: 'gamepad'});
      before = changes.length;
      await phone.setSetting('mode', 'remote');
      await phone.setSetting('hand', 'left');
      assert.equal(changes.length, before, 'a gamepad view reports only its listed modes');
      assert.deepEqual(phone.errors(), []);
    });
  } finally {
    await host.close(); server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
