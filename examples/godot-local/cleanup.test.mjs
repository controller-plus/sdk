import test from 'node:test';
import assert from 'node:assert/strict';
import net from 'node:net';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { startGame } from './server.mjs';

test('Godot scratch failure closes the HTTP host before rejecting', async () => {
  const scratch = await mkdtemp(path.join(tmpdir(), 'godot-cleanup-'));
  const file = path.join(scratch, 'regular-file');
  const previous = process.env.EXAMPLES_TMP;
  const port = Number(process.env.PORT || 49704);
  await writeFile(file, 'not a directory');
  process.env.EXAMPLES_TMP = file;
  try {
    await assert.rejects(startGame({ headless: true }), error => ['EEXIST', 'ENOTDIR'].includes(error.code));
    // Rebinding would fail with EADDRINUSE if the started HTTP host leaked.
    const probe = net.createServer();
    try {
      await new Promise((resolve, reject) => { probe.once('error', reject); probe.listen(port, '0.0.0.0', resolve); });
    } finally {
      if (probe.listening) await new Promise(resolve => probe.close(resolve));
    }
  } finally {
    if (previous === undefined) delete process.env.EXAMPLES_TMP;
    else process.env.EXAMPLES_TMP = previous;
    await rm(scratch, { recursive: true, force: true });
  }
});
