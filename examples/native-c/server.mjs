import { createInterface } from 'node:readline';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { Session } from '../../src/client.mjs';
import { WebSocket } from 'ws';
import { createLocal, scratch, isMain, run } from '../local-common/runtime.mjs';
import { childTask } from '../local-common/process.mjs';

export async function build(directory) {
  const execute = promisify(execFile), source = fileURLToPath(new URL('./', import.meta.url));
  await execute('cmake', ['-S', source, '-B', directory, '-DCMAKE_BUILD_TYPE=Release']);
  await execute('cmake', ['--build', directory, '--parallel', '2']);
  return path.join(directory, 'native_local');
}
export async function startGame(options = {}) {
  const app = await createLocal({ id: 'native-c', title: 'Native C', port: 49705, folder: new URL('./', import.meta.url),
    hint: 'Left stick moves your number. Right stick aims. Press the bottom face button to score and receive feedback.', ...options });
  try {
    const directory = process.env.NATIVE_BUILD_DIR || await scratch('native-build');
    const executable = process.env.NATIVE_EXE || await build(directory);
    const task = childTask(executable, [], { cwd: directory }); app.task = task;
    app.defer(() => task.stop());
    task.done.then(result => {
      if (!task.stopping) {
        if (result.error || result.code) console.error(task.errors || result.error?.message || 'Native game exited.');
        void app.close();
      }
    });
    const credentials = app.host.credentials();
    const session = new Session({ endpoint: credentials.endpoint, room: credentials.room, token: credentials.hostToken,
      role: 'host', peer: false, wire: false, reconnect: false, WebSocketImpl: WebSocket });
    app.session = session; app.defer(() => session.close());
    const lines = createInterface({ input: task.child.stdout }); app.defer(() => lines.close());
    lines.on('line', line => {
      try {
        const frame = JSON.parse(line);
        if (frame.type === 'command') session.command(frame.command, frame.payload);
      } catch (error) { console.error('Invalid C output:', error.message); }
    });
    const forward = frame => {
      if (task.child.stdin.writable && !task.exited) task.child.stdin.write(JSON.stringify(frame) + '\n');
    };
    task.child.stdin.on('error', error => { if (error.code !== 'EPIPE') console.error(error.message); });
    for (const event of ['welcome', 'state', 'device-input', 'device-left', 'player-event', 'join-token', 'status', 'view-result']) session.on(event, forward);
    session.on('disconnected', () => {
      // This starter stops on host loss; never let a native game retain held input.
      task.child.stdin.end();
    });
    await session.connect();
    return app;
  } catch (error) { await app.close(); throw error; }
}
if (isMain(import.meta.url)) {
  const app = await run(startGame);
  const timer = setInterval(() => {
    const state = app.host.publicState;
    if (process.stdout.isTTY && state?.screen) {
      process.stdout.write('\x1b[2J\x1b[H' + state.screen + '\n' + state.players.map(p => `${p.id}: ${p.score} points · aim ${p.aimX}, ${p.aimY}`).join('\n') + `\nQR: ${app.origin}/\nCtrl+C stops. Type remove p1 to free a seat.\n`);
    }
  }, 200);
  app.defer(() => clearInterval(timer));
}
