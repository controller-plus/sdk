// The game owns this child. Credentials leave only through its anonymous pipe.
import http from 'node:http';
import { ControllerHost, serveControllerAssets } from '../../adapters/node-host.mjs';

const port = Number(process.env.PORT || 49230);
if (!Number.isInteger(port) || port < 49200 || port > 49299) throw Error('Use a port in 49200–49299.');
const origin = process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`;
const server = http.createServer(async (req, res) => {
  try {
    if (await serveControllerAssets(req, res)) return;
    if (req.url === '/qr.png') {
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(await host.qrPNG());
      return;
    }
    res.writeHead(404); res.end();
  } catch {
    res.writeHead(500); res.end();
  }
});
const host = new ControllerHost({ server, origin, maxPlayers: 4,
  game: { id: 'pygame-starter', name: 'Star Run', controls: { primary: 'Dash' } } });
host.setDefaultView({ kind: 'gamepad', completeControls: true });
host.on('error', error => console.error(error.message));
let closing;
function close() {
  return closing ||= (async () => {
    await host.close();
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  })();
}
process.once('SIGINT', close);
process.once('SIGTERM', close);
process.stdin.resume();
process.stdin.once('end', close);
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, process.env.BIND_ADDRESS || '0.0.0.0', resolve);
  });
  // endpoint is local to Python; joinURL uses the phone-reachable PUBLIC_ORIGIN.
  console.log(JSON.stringify({ ...host.credentials(), endpoint: `ws://127.0.0.1:${port}/ws` }));
} catch (error) {
  await close();
  throw error;
}
