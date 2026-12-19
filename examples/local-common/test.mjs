import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir } from 'node:fs/promises';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { withControllerTest, waitFor } from '../../testing/index.mjs';

export { waitFor };
const execute = promisify(execFile);
export async function captureDirectory(name) {
  if (!process.env.EXAMPLE_CAPTURE_DIR) return null;
  const dir = path.join(process.env.EXAMPLE_CAPTURE_DIR, name);
  await mkdir(dir, { recursive: true }); return dir;
}
export async function capturePhones(dir, phones) {
  if (dir) for (const [i, phone] of phones.entries()) await phone.screenshot(path.join(dir, `phone-${i + 1}.png`));
}
export async function captureGame(app, dir) {
  // Run only after withControllerTest (and Godot, for that starter) has closed.
  if (!dir) return;
  if (!process.env.RENDER_PAGE) throw new Error('Set RENDER_PAGE to the installed render-page CLI to capture the game.');
  await execute(process.env.RENDER_PAGE, [app.origin + '/', path.join(dir, 'game.png'), '1280', '900'], { timeout: 30000 });
}
export async function feedbackReceived(app, phone, playerId) {
  const entries = await waitFor(async () => {
    const frames = await phone.feedback();
    return frames.some(f => f.frame.mode === 'cue' && f.result) && frames.some(f => f.frame.mode === 'rumble' && f.result) && frames;
  }, { message: 'Cue and rumble must both reach the actual phone page' });
  const entry = entries.find(f => f.frame.mode === 'cue' && f.result);
  await waitFor(() => app.receipts.some(r => r.playerId === playerId && r.id === entry.id));
  assert.equal(entry.output.physicalSound, false);
  assert.equal(entry.output.physicalVibration, false);
}
export async function lifecycle(app, first, second, a, b, progress = () => null) {
  const before = progress();
  assert.equal((await first.reload()).playerId, a.playerId);
  await waitFor(() => app.events.some(e => e.type === 'join' && e.playerId === a.playerId && e.resumed));
  assert.deepEqual(progress(), before, 'Resume keeps game progress');
  const previous = app.joinURL, qr = await app.host.qrSVG();
  await second.close();
  await waitFor(() => !app.online.has(b.playerId));
  assert.ok(app.inputs.get(b.playerId).axes.every(v => v === 0));
  assert.ok(app.inputs.get(b.playerId).buttons.every(v => v === 0));
  assert.equal(app.host.players.size, 2);
  app.host.remove(b.playerId);
  assert.ok(app.events.some(e => e.type === 'leave' && e.playerId === b.playerId));
  assert.ok(app.events.some(e => e.type === 'removed' && e.playerId === b.playerId && e.reason === 'removed'));
  assert.ok(app.events.some(e => e.type === 'invitation'));
  assert.notEqual(app.joinURL, previous); assert.notEqual(await app.host.qrSVG(), qr);
  assert.equal(app.host.players.has(b.playerId), false);
  const publicState = JSON.stringify(await (await fetch(app.origin + '/state.json')).json());
  assert.equal(publicState.includes(app.host.credentials().hostToken), false);
  assert.deepEqual(first.errors(), []); assert.deepEqual(second.errors(), []);
}
export async function browserGame(name, start, exercise, phoneOptions = {}) {
  const app = await start({ origin: undefined });
  let pid, profile;
  try {
    const dir = await captureDirectory(name);
    await withControllerTest({}, async driver => {
      pid = driver.processId; profile = driver.profilePath;
      const phones = await driver.openPhones(app.joinURL, 2, phoneOptions);
      const seats = await Promise.all(phones.map(p => p.ready()));
      assert.notEqual(seats[0].playerId, seats[1].playerId);
      await exercise(app, phones, seats, dir);
      await capturePhones(dir, phones);
      await lifecycle(app, ...phones, ...seats, () => app.players.get(seats[0].playerId).score ?? app.players.get(seats[0].playerId).rings ?? app.players.get(seats[0].playerId).laps);
    });
    assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' }, 'Chrome stopped');
    const { access } = await import('node:fs/promises');
    await assert.rejects(access(profile), { code: 'ENOENT' }, 'Chrome profile removed');
    await captureGame(app, dir);
  } finally { await app.close(); }
  assert.equal(app.server.listening, false);
}
