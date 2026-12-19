// The phone-facing half of a JVM game: serves the controller page, QR and WebSocket for phones.
// The game process connects to it as the host. Credentials (including the private host token) are
// printed once, as one JSON line on stdout: read them over a pipe, never log or store them.
//
//   PORT=49030 node host.mjs            local only (127.0.0.1)
//   PORT=49030 BIND_ADDRESS=0.0.0.0 PUBLIC_ORIGIN=http://192.168.1.20:49030 node host.mjs   for phones on your Wi-Fi
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs';
import { ControllerHost, serveControllerAssets } from '../../../adapters/node-host.mjs';

const port = Number(process.env.PORT || 8080);
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw Error('PORT must be 1024 to 65535.');
const bind = process.env.BIND_ADDRESS || '127.0.0.1';
const origin = process.env.PUBLIC_ORIGIN || `${process.env.TLS_PFX ? 'https' : 'http'}://127.0.0.1:${port}`;
// TLS_PFX (a PKCS12 file) and TLS_PASS serve https/wss, for example behind a certificate your phones trust.
const tls = process.env.TLS_PFX ? { pfx: fs.readFileSync(process.env.TLS_PFX), passphrase: process.env.TLS_PASS } : null;
const server = (tls ? https : http).createServer(tls ?? {}, async (req, res) => {
  try {
    if (await serveControllerAssets(req, res)) return;
    if (req.url === '/qr.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store' });
      res.end(await host.qrSVG());
      return;
    }
    res.writeHead(404); res.end();
  } catch {
    res.writeHead(500); res.end();
  }
});
const host = new ControllerHost({
  server, origin, maxPlayers: Number(process.env.MAX_PLAYERS || 4),
  game: { id: 'jvm-dots', name: process.env.GAME_NAME || 'Phone Dots', controls: { primary: 'Dash' } },
  ...(process.env.CONTROLLER_PLUS_TEST_FEATURES === 'none' ? { features: [] } : {}),
});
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
process.stdin.once('end', close); // the game closing its pipe stops this host
await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, bind, resolve); });
console.log(JSON.stringify(host.credentials()));
