// A game may change the controller in a player's hands: a Remote becomes a wheel, a wheel becomes a flight stick.
// Motion the player allowed once stays on, and the new controller starts from the hold it is made for.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { findChrome, withControllerTest, waitFor } from '../testing/index.mjs';

const chrome = await findChrome();
const browser = { skip: !chrome && 'Chrome is not installed', timeout: 90000 };
const REMOTE = { id: 'remote', kind: 'remote', buttons: [{ id: 'face.south', label: 'Fire' }], stick: false };
const as = mode => ({ id: mode, kind: 'gamepad', completeControls: true, modes: [mode] });
// Repeats one pose, as a sensor does. In landscape, beta is the turn to the right and gamma -90 a vertical screen.
const hold = (phone, beta, gamma) => phone.evaluate(`(() => { window.pose = { alpha: 0, beta: ${beta}, gamma: ${gamma} };
  window.poseTimer ||= setInterval(() => { controllerPlusTest.orientation(window.pose);
    controllerPlusTest.motion({ rotationRate: { alpha: 0, beta: 0, gamma: 0 }, acceleration: { x: 0, y: 0, z: 0 }, accelerationIncludingGravity: { x: 0, y: 0, z: 9.8 }, interval: 16 }); }, 40); })()`);

test('motion stays on when a game changes the controller, and turning it off by hand counts', browser, async t => {
  const server = http.createServer(async (req, res) => { if (!await serveControllerAssets(req, res)) res.writeHead(404).end(); });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${server.address().port}` });
  t.after(async () => { await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  let input; host.on('input', e => { input = e.input; });
  await withControllerTest({ chromePath: chrome }, async driver => {
    const phone = await driver.openPhone(host.credentials().joinURL, { name: 'Ada' }), { playerId } = await phone.ready();
    const motion = () => host.players.get(playerId).motion, shows = async mode => { host.setView(playerId, mode === 'remote' ? REMOTE : as(mode)); await waitFor(async () => (await phone.snapshot()).view?.id === mode); };
    await shows('remote'); await hold(phone, 10, 0); await phone.setSetting('tilt', true);
    await waitFor(() => motion()?.tilt === 'on' && motion().receiving, { message: 'the Remote reads motion' });
    // From here on, asking again would fail, as it does on an iPhone without a tap.
    await phone.evaluate(`(() => { window.asked = 0; for (const api of [DeviceOrientationEvent, DeviceMotionEvent]) api.requestPermission = async () => { window.asked++; throw new Error('needs a tap'); }; return true; })()`);

    await shows('wheel');
    await waitFor(() => motion().tilt === 'on' && motion().receiving, { message: 'the wheel starts with tilt on' });
    assert.equal(input?.axes[0] ?? 0, 0, 'the wheel stays straight while the phone still points at the screen');
    await phone.rotate('landscape'); await hold(phone, 0, -80); await new Promise(resolve => setTimeout(resolve, 250));
    await hold(phone, 22, -80); await waitFor(() => input?.axes[0] > .4, { message: 'held like a wheel, it steers' });

    // The flight stick appears while the phone stands upright on its long edge, as a light gun is held.
    await hold(phone, 0, -90); await shows('flight'); await new Promise(resolve => setTimeout(resolve, 700));
    assert.deepEqual(input.axes.slice(0, 2), [0, 0], 'the stick rests until the phone is held to fly');
    await hold(phone, 0, -50); await new Promise(resolve => setTimeout(resolve, 900));
    assert.ok(Math.abs(input.axes[1]) < .05, 'that hold is level: ' + input.axes[1]);
    await hold(phone, 0, -70); await waitFor(() => input.axes[1] > .35, { message: 'tipping the top toward you climbs' });
    await hold(phone, 0, -30); await waitFor(() => input.axes[1] < -.35, { message: 'tipping it away dives' });
    assert.equal(await phone.evaluate('window.asked'), 0, 'nobody was asked again');

    await phone.setSetting('tilt', false); await waitFor(() => motion().tilt !== 'on');
    await shows('wheel'); await new Promise(resolve => setTimeout(resolve, 400));
    assert.notEqual(motion().tilt, 'on', 'tilt that the player turned off stays off');
    assert.deepEqual(phone.errors(), []);
  });
});
