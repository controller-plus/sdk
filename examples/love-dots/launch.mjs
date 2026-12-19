// Starts the local Controller+ host (phone page, QR, WebSocket) and then your Lua game.
//   node examples/love-dots/launch.mjs            runs `love` on this folder
//   node examples/love-dots/launch.mjs --origin http://192.168.1.20:49040 --bind 0.0.0.0   (phones on your Wi-Fi)
//   node examples/love-dots/launch.mjs --command "luajit examples/love-dots/tests/headless.lua"
// The host credentials (private) go to the game through its standard input, never argv or env.
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ControllerHost, serveControllerAssets } from '../../adapters/node-host.mjs';

export async function startHost({ port = 49040, origin, bind = '127.0.0.1' } = {}) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('Use a port from 1024 to 65535.');
  origin ||= `http://127.0.0.1:${port}`;
  let host;
  const server = http.createServer(async (req, res) => {
    try {
      if (await serveControllerAssets(req, res)) return;
      if (req.method === 'GET' && req.url === '/qr.png') {
        res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
        return res.end(await host.qrPNG());
      }
      res.writeHead(404); res.end();
    } catch { res.writeHead(500); res.end(); }
  });
  host = new ControllerHost({ server, origin, maxPlayers: 4,
    game: { id: 'love-dot-dash', name: 'Dot Dash', controls: { primary: 'Dash' } } });
  host.setDefaultView({ kind: 'gamepad', completeControls: true });
  host.on('error', error => console.error(error.message));
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, bind, resolve); });
  let closing;
  const close = () => closing ||= (async () => {
    await host.close();
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  })();
  // The endpoint stays on loopback for the game; joinURL uses `origin`, which phones can reach.
  const credentials = () => ({ ...host.credentials(), endpoint: `ws://127.0.0.1:${port}/ws` });
  return { host, server, credentials, close };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const option = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
  const port = Number(option('--port') || process.env.PORT || 49040);
  const folder = fileURLToPath(new URL('./', import.meta.url));
  const command = option('--command');
  const [program, ...rest] = command ? command.split(' ') : ['love', folder];
  const app = await startHost({ port, origin: option('--origin') || process.env.PUBLIC_ORIGIN,
    bind: option('--bind') || process.env.BIND_ADDRESS || '127.0.0.1' });
  const joinURL = app.credentials().joinURL;
  console.log(`Players scan the QR in the game window, or open: ${joinURL}`);
  const child = spawn(program, rest, { stdio: ['pipe', 'inherit', 'inherit'] });
  child.stdin.on('error', () => {});
  child.stdin.write(JSON.stringify(app.credentials()) + '\n');
  let code = 0;
  const stop = async () => { child.kill('SIGTERM'); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
  await new Promise(resolve => {
    child.once('error', error => { console.error(`Could not start ${program}: ${error.message}`); code = 1; resolve(); });
    child.once('close', c => { code ||= c || 0; resolve(); });
  });
  await app.close();
  process.exit(code);
}
