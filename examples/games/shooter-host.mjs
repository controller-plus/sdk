// Loopback preview and integration-test host. Uses only the public SDK and game contract.
import http from 'node:http';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {ControllerHost, serveControllerAssets} from '../../adapters/node-host.mjs';
import {NEUTRAL} from '../../src/controls.mjs';
import * as shooter from './shooter.mjs';

/** `game`: the module to host, Shooter Demo unless another is given (Run and Gun Demo shares
 *  this host and its page). */
export async function startShooterHost({port = 49230, manual = false, game: module = shooter} = {}) {
  if (!Number.isInteger(port) || port < 49200 || port > 49299) throw new RangeError('Use ports 49200–49299.');
  let game, binding, host, closing;
  const inputs = new Map(), events = [], receipts = [], errors = [];
  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/') return res.writeHead(302, {Location: '/sdk/examples/games/shooter.html'}).end();
      if (req.url === '/frame') return res.writeHead(200, {'Content-Type': 'application/json', 'Cache-Control': 'no-store'}).end(JSON.stringify(game.public));
      if (req.url === '/invite.svg') return res.writeHead(200, {'Content-Type': 'image/svg+xml', 'Cache-Control': 'no-store'}).end(await host.qrSVG());
      if (req.url === '/keyboard' && req.method === 'POST') {
        if (req.headers.origin && req.headers.origin !== origin) return res.writeHead(403).end();
        let raw = ''; for await (const chunk of req) {raw += chunk; if (raw.length > 2048) return res.writeHead(413).end();}
        const data = JSON.parse(raw), input = NEUTRAL();
        const keys = Array.isArray(data.keys) ? data.keys : [];
        for (const [key, index] of Object.entries({ArrowUp: 12, ArrowDown: 13, ArrowLeft: 14, ArrowRight: 15, ' ': 0, Shift: 1, x: 2, X: 2, Enter: 9})) if (keys.includes(key)) input.buttons[index] = 1;
        if (game.public.players[0].id === 'keyboard') binding.inputs.keyboard = input;
        return res.writeHead(204).end();
      }
      if (req.url === '/api/events' || req.url === '/favicon.ico') return res.writeHead(204).end();
      if (await serveControllerAssets(req, res)) return;
      res.writeHead(404).end('Not found.');
    } catch {res.writeHead(400).end('Request could not be read.');}
  });
  await new Promise((resolve, reject) => {server.once('error', reject); server.listen(port, '127.0.0.1', () => {server.off('error', reject); resolve();});});
  const origin = `http://127.0.0.1:${server.address().port}`;
  host = new ControllerHost({server, origin, game: module.definition, maxPlayers: 1});
  function start(player = {id: 'keyboard', name: 'You'}, mode = 'remote') {
    binding?.close(); game = module.create([player], 117, {mode});
    binding = module.connect(host, game, {autoStart: false});
    if (player.id === 'keyboard') {game.public.connected = true; binding.inputs.keyboard = NEUTRAL();}
    return game;
  }
  host.on('join', ({playerId, name}) => {if (game.public.players[0].id !== playerId) start({id: playerId, name}, 'remote');});
  host.on('input', e => inputs.set(e.playerId, e.input));
  host.on('event', e => {events.push(e); if (events.length > 128) events.shift();});
  host.on('feedback-result', e => receipts.push(e)); host.on('error', e => errors.push(e.message));
  start(undefined, 'keyboard');
  const advance = (seconds = 1 / 60) => {for (let left = seconds; left > 1e-9; left -= 1 / 60) binding.tick(Math.min(left, 1 / 60));};
  const timer = manual ? null : setInterval(() => advance(), 1000 / 60);
  return {origin, host, server, inputs, events, receipts, errors, start, advance,
    get game() {return game;}, get binding() {return binding;},
    close() {return closing ||= (async () => {clearInterval(timer); binding.close(); await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));})();},
  };
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const app = await startShooterHost({port: Number(process.env.PORT || 49230)});
  console.log(`Shooter Demo: ${app.origin}/`);
  console.log(`Browser phone: ${app.host.credentials().joinURL}`);
  const close = async () => {await app.close(); process.exit(0);};
  process.on('SIGINT', close); process.on('SIGTERM', close);
}
