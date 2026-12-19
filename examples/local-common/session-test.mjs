import assert from 'node:assert/strict';
import { Session } from '../../src/client.mjs';
import { parseJoinURL } from '../../src/protocol.mjs';
import { NEUTRAL } from '../../src/controls.mjs';
import { WebSocket } from 'ws';
import { writeFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import { withControllerTest, waitFor } from '../../testing/index.mjs';
import { captureDirectory, capturePhones, captureGame } from './test.mjs';

/** Engines run with two real SDK Sessions, never a second browser or Godot. */
export async function engineGame(name, start, { qr = false } = {}) {
  const app = await start(), phones = [], frames = new Map();
  let dir;
  async function phone(name, resume) {
    const session = new Session({ ...parseJoinURL(app.joinURL), name, resume, peer: false, reconnect: false, WebSocketImpl: WebSocket });
    phones.push(session); frames.set(session, []);
    session.on('feedback', frame => {
      frames.get(session).push(frame);
      // A protocol phone has no speaker or motor; acknowledge this honestly.
      if (frame.id) session.event('feedback-result', { id: frame.id, status: 'unavailable' });
    });
    await session.connect(); return session;
  }
  const state = () => app.host.publicState;
  const player = id => state()?.players.find(p => p.id === id);
  try {
    dir = await captureDirectory(name);
    const first = await phone('Ada'), second = await phone('Bo');
    await waitFor(() => player(first.playerId) && player(second.playerId), { timeoutMs: 15000,
      message: `${name} must receive both seats. Engine stderr: ${app.task.errors}` });
    if (qr) {
      await waitFor(() => state().qrLoaded && state().qrWidth === 320, { message: 'Godot must decode the invitation into a QR texture' });
      if (process.platform === 'linux') assert.equal(await realpath(path.join(app.project, 'userdata')),
        path.join(await realpath(app.project), 'userdata'), 'Godot creates user data inside scratch');
    }
    const a = first.playerId, b = second.playerId, initial = structuredClone(player(a)), other = structuredClone(player(b));
    const input = { axes: [.8, -.6, -.7, .5], buttons: [1, ...Array(15).fill(0)] };
    first.input(input, true);
    await waitFor(() => player(a).x > initial.x + 1 && player(a).y < initial.y && player(a).aimX < -.5 && player(a).aimY > .3 && player(a).score === 1);
    first.input(NEUTRAL(), true);
    await waitFor(() => player(a).aimX === 0 && player(a).aimY === 0);
    assert.equal(player(b).x, other.x); assert.equal(player(b).y, other.y);
    await waitFor(() => frames.get(first).some(f => f.mode === 'cue') && frames.get(first).some(f => f.mode === 'rumble'));
    await waitFor(() => app.receipts.filter(r => r.playerId === a).length >= 2);
    assert.equal(frames.get(second).length, 0, 'Feedback targets only the scoring phone');
    second.input({ ...NEUTRAL(), axes: [-.8, .6, .5, -.5], buttons: [1, ...Array(15).fill(0)] }, true);
    await waitFor(() => player(b).x < other.x - 1 && player(b).score === 1);
    second.input(NEUTRAL(), true);
    const score = player(a).score, resume = first.resume;
    first.close(); await waitFor(() => !app.online.has(a));
    const returning = await phone('Ada', resume);
    assert.equal(returning.playerId, a);
    await waitFor(() => app.events.some(e => e.type === 'join' && e.playerId === a && e.resumed));
    assert.equal(player(a).score, score);
    const invitation = app.joinURL, qrBefore = await app.host.qrPNG();
    second.close(); await waitFor(() => !app.online.has(b));
    app.host.remove(b); await waitFor(() => !player(b));
    assert.notEqual(app.joinURL, invitation); assert.notDeepEqual(await app.host.qrPNG(), qrBefore);
    assert.ok(app.events.some(e => e.type === 'removed' && e.playerId === b));
    assert.ok(app.events.some(e => e.type === 'invitation'));
    if (qr) await waitFor(() => state().qrRevision >= 1 && state().qrLoaded);
    const fresh = await phone('Cy'); await waitFor(() => player(fresh.playerId));
    fresh.input({ ...NEUTRAL(), buttons: [1, ...Array(15).fill(0)] }, true);
    await waitFor(() => player(fresh.playerId).score === 1);
    fresh.input(NEUTRAL(), true);

    // Freeze the actual engine state before optional captures. Godot and Chrome never overlap.
    for (const p of phones) p.close();
    await app.task.stop();
    assert.equal(app.task.exited, true, 'Engine stopped');
    assert.doesNotMatch(app.task.errors, /ERROR:/);
    if (dir) {
      await captureGame(app, dir);
      // Phone rendering is a separate pass, using the same gamepad view from this host.
      for (const id of [...app.host.players.keys()]) app.host.remove(id);
      app.host.setDefaultView({ kind: 'gamepad', title: name === 'godot-local' ? 'Godot local' : 'Native C', completeControls: true,
        hint: 'Left stick: move · Right stick: aim · Bottom button: score' });
      await withControllerTest({}, async driver => {
        const pages = await driver.openPhones(app.joinURL, 2);
        await Promise.all(pages.map(p => p.ready()));
        await capturePhones(dir, pages);
      });
    }
  } finally {
    for (const p of phones) p.close();
    await app.close();
    if (dir) await writeFile(path.join(dir, 'engine-stderr.log'), app.task.errors);
  }
  assert.equal(app.server.listening, false);
}
