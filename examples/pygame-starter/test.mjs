import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { PNG } from 'pngjs';
import jsQR from 'jsqr';
import { findChrome, withControllerTest, waitFor } from '../../testing/index.mjs';

test('Pygame: two phones move, dash, receive feedback, leave/resume and stop cleanly', { timeout: 90000 }, async t => {
  if (!await findChrome()) return t.skip('Install Chrome or set CHROME_PATH.');
  const root = process.env.CONTROLLER_PLUS_PYTHON_TMP || process.env.CONTROLLER_PLUS_TEST_TMP || os.tmpdir();
  await fs.mkdir(root, { recursive: true });
  const out = await fs.mkdtemp(path.join(root, 'pygame-'));
  const port = Number(process.env.PYGAME_TEST_PORT || 49231);
  assert.ok(Number.isInteger(port) && port >= 49200 && port <= 49299);
  const game = spawn(process.env.PYTHON || 'python3', ['-B', '-u', path.join(import.meta.dirname, 'game.py'),
    '--headless', '--use-mock-keychain', '--password-store=basic', '--port', String(port), '--max-seconds', '75', '--capture-dir', out], {
    env: { ...process.env, TMPDIR: out, BIND_ADDRESS: '127.0.0.1', PUBLIC_ORIGIN: `http://127.0.0.1:${port}` },
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const lines = createInterface({ input: game.stdout });
  let errors = '', exited = false, stopping = false, stopped = false;
  const observations = [];
  const done = new Promise(resolve => {
    game.once('error', error => { exited = true; resolve({ error }); });
    game.once('close', (code, signal) => { exited = true; resolve({ code, signal }); });
  });
  const invitation = new Promise((resolve, reject) => {
    lines.on('line', line => {
      try {
        const record = JSON.parse(line);
        if (record.event === 'ready') resolve(record.joinURL);
        if (record.event === 'stopped') stopped = true;
      } catch { /* pygame or dependency startup text is not a game observation. */ }
    });
    game.once('error', reject);
    done.then(result => { if (!stopping) reject(Error(`Game exited before readiness: ${JSON.stringify(result)}\n${errors}`)); });
  });
  game.stderr.on('data', chunk => { errors = (errors + chunk).slice(-16000); });
  async function stop() {
    stopping = true;
    if (!exited) {
      game.kill('SIGTERM');
      await Promise.race([done, delay(9000, undefined, { ref: false })]);
      if (!exited) { game.kill('SIGKILL'); await done; }
    }
    lines.close();
    return done;
  }
  const until = (check, message) => waitFor(check, { message, timeoutMs: 12000 });
  try {
    let timer;
    const joinURL = await Promise.race([invitation, new Promise((_, reject) => {
      timer = setTimeout(() => reject(Error(`Game startup timed out\n${errors}`)), 20000);
    })]).finally(() => clearTimeout(timer));
    await withControllerTest({ tmpRoot: out, timeoutMs: 12000 }, async driver => {
      const first = await driver.openPhone(joinURL, { name: 'Ada', orientation: 'landscape' });
      const second = await driver.openPhone(joinURL, { name: 'Lin', orientation: 'portrait' });
      const a = await first.ready(), b = await second.ready();
      assert.notEqual(a.playerId, b.playerId);
      const state = async () => (await first.snapshot()).state;
      const player = async id => (await state())?.players.find(p => p.id === id);
      await until(async () => (await state())?.phase === 'playing' && (await state()).players.length === 2, 'two Python seats');
      assert.equal((await player(a.playerId)).name, 'Ada');
      assert.equal((await player(b.playerId)).name, 'Lin');
      assert.equal((await state()).qrReady, true);
      const screen = await until(async () => {
        try { return PNG.sync.read(await fs.readFile(path.join(out, 'game-playing.png'))); }
        catch { return null; }
      }, 'pygame screen capture');
      const qr = jsQR(new Uint8ClampedArray(screen.data), screen.width, screen.height);
      assert.equal(qr?.data, joinURL, 'the QR drawn in pygame decodes to this player invitation');
      observations.push({ check: 'on-screen QR', decodedPlayerInvitation: true });
      await until(async () => (await first.snapshot()).view?.instruments?.lcd?.[0] === 'STAR RUN', 'Python private view');
      const startA = await player(a.playerId), startB = await player(b.playerId);
      await first.stick(1, 0);
      try {
        await until(async () => (await player(a.playerId)).x > startA.x + 55 && (await player(a.playerId)).score >= 1,
          'native input moves first dot to its star');
      } finally { await first.release(); }
      assert.ok(Math.abs((await player(b.playerId)).x - startB.x) < 1);
      assert.ok(Math.abs((await player(b.playerId)).y - startB.y) < 1);
      await second.stick(0, 1);
      try { await until(async () => (await player(b.playerId)).y > startB.y + 25, 'second phone moves independently'); }
      finally { await second.release(); }
      await first.tap('face.south');
      await until(async () => (await player(a.playerId)).dashes === 1, 'Python press counter triggers one dash');
      await until(async () => (await first.feedback()).some(f => f.id?.startsWith('rumble-dash-') && f.result), 'targeted rumble receipt');
      await until(async () => (await state())?.feedbackResults >= 2, 'native feedback event reaches Python');
      const feedback = await first.feedback();
      assert.ok(feedback.some(f => f.frame.mode === 'cue' && f.id?.startsWith('dash-') && f.result));
      assert.ok(!(await second.feedback()).some(f => f.id?.includes('dash-')));
      assert.equal((await first.snapshot()).output.physicalVibration, false);
      await first.screenshot(path.join(out, 'phone-landscape.png'));
      await second.screenshot(path.join(out, 'phone-portrait.png'));
      observations.push({ check: 'movement, isolation, dash and feedback', a: await player(a.playerId), b: await player(b.playerId),
        receipts: feedback.map(f => ({ id: f.id, result: f.result })), physicalVibration: false });

      const score = (await player(a.playerId)).score;
      assert.equal((await first.reload()).playerId, a.playerId);
      await until(async () => (await first.snapshot()).view?.instruments?.lcd?.[1] === `STARS ${score}`, 'saved LCD after reload');
      assert.equal((await player(a.playerId)).score, score);
      await second.disconnect();
      await until(async () => (await state())?.phase === 'paused' && !(await player(b.playerId)).connected, 'leave pauses game');
      const paused = await player(b.playerId);
      await delay(250);
      assert.equal((await player(b.playerId)).y, paused.y);
      assert.equal((await second.reconnect()).playerId, b.playerId);
      await until(async () => (await state())?.phase === 'playing' && (await player(b.playerId)).resumes >= 1, 'same seat resumes');
      assert.equal((await player(a.playerId)).score, score);
      observations.push({ check: 'reload and leave/resume', a: await player(a.playerId), b: await player(b.playerId) });

      const extras = await driver.openPhones(joinURL, 2, { name: 'Guest', orientation: 'landscape' });
      for (const phone of extras) await phone.ready();
      await until(async () => (await state())?.players.filter(p => p.connected).length === 4, 'four-phone capacity');
      observations.push({ check: 'four-phone capacity', players: (await state()).players.map(p => p.id) });
      for (const phone of [first, second, ...extras]) {
        assert.deepEqual(phone.errors(), []);
        await phone.close();
      }
    });
    const result = await stop();
    assert.equal(result.code, 0, errors);
    assert.equal(result.signal, null);
    assert.equal(stopped, true);
    assert.equal(errors, '', errors);
    await until(() => new Promise(resolve => {
      const socket = net.connect({ host: '127.0.0.1', port });
      socket.once('connect', () => { socket.destroy(); resolve(false); });
      socket.once('error', error => { socket.destroy(); resolve(error.code === 'ECONNREFUSED'); });
    }), 'Node host closed its listening port');
    observations.push({ check: 'clean shutdown', exitCode: result.code, hostPortClosed: true });
  } finally {
    await stop();
    if (process.env.KEEP_PYGAME_EVIDENCE === '1') {
      await fs.writeFile(path.join(out, 'results.json'), JSON.stringify({ observations, stderr: errors }, null, 2));
      console.log(`Pygame evidence: ${out}`);
    } else {
      await fs.rm(out, { recursive: true, force: true });
    }
  }
});
