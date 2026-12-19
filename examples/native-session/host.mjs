// Starts your own ControllerHost, shows the QR code and the join link, and runs the C game with the
// host credentials on its private stdin pipe (never on the command line or in the environment).
import http from 'node:http';
import { spawn, execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
import { mkdtemp } from 'node:fs/promises';
import { ControllerHost, serveControllerAssets } from '../../adapters/node-host.mjs';

const here = fileURLToPath(new URL('./', import.meta.url));

export async function build(directory) {
  const run = promisify(execFile);
  await run('cmake', ['-S', here, '-B', directory, '-DCMAKE_BUILD_TYPE=Release']);
  await run('cmake', ['--build', directory, '--parallel', '1', '--target', 'dot_catch']);
  return path.join(directory, 'dot_catch');
}

/** Returns { host, joinURL, stop() }. Exported so tests can drive the same entry point. */
export async function start({ port = Number(process.env.PORT || 49025), origin = process.env.PUBLIC_ORIGIN, executable = process.env.NATIVE_SESSION_EXE, quiet = false } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('PORT must be 1024-65535.');
  const server = http.createServer(async (req, res) => {
    try { if (await serveControllerAssets(req, res)) return; } catch {}
    res.writeHead(404); res.end('Not found.');
  });
  const bind = origin ? '0.0.0.0' : '127.0.0.1';
  const host = new ControllerHost({ server, origin: origin || `http://127.0.0.1:${port}`, maxPlayers: 8,
    game: { id: 'dot-catch', name: 'Dot Catch', controls: { primary: 'grab', move: ['stick.left'] } } });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, bind, resolve); });
  executable ||= await build(await mkdtemp(path.join(process.env.NATIVE_BUILD_PARENT || os.tmpdir(), 'dot-catch-')));
  const child = spawn(executable, [], { stdio: ['pipe', quiet ? 'ignore' : 'inherit', 'inherit'] });
  child.stdin.on('error', () => {});
  child.stdin.end(JSON.stringify(host.credentials()) + '\n');
  let stopped = false;
  const exited = new Promise(resolve => child.once('exit', resolve));
  async function stop() {
    if (stopped) return; stopped = true;
    if (child.exitCode === null) { child.kill('SIGTERM'); await Promise.race([exited, new Promise(r => setTimeout(r, 4000))]); if (child.exitCode === null) child.kill('SIGKILL'); }
    await host.close(); server.closeAllConnections?.();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  }
  exited.then(() => { if (!stopped) stop(); });
  return { host, server, child, joinURL: host.credentials().joinURL, stop, exited };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const app = await start();
  console.log('Scan with the Controller+ app or your phone camera (or open the link in a browser):\n');
  console.log(await app.host.qrText({ small: true }));
  console.log(app.joinURL + '\n');
  for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => app.stop().then(() => process.exit(0)));
  await app.exited;
}
