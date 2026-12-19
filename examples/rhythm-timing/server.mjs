import http from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { ControllerHost, serveControllerAssets } from '../../adapters/node-host.mjs';
import { RhythmJudge } from './judge.mjs';

export async function startRhythm({ port = 49820, origin = process.env.PUBLIC_ORIGIN } = {}) {
  let beats = [], generation = 0;
  const judges = new Map(), held = new Set();
  const state = () => ({ generation, beats, players: [...host.players.values()].map(p => ({
    id: p.id, name: p.name, score: judges.get(p.id)?.score ?? 0,
    combo: judges.get(p.id)?.combo ?? 0, results: judges.get(p.id)?.notes.map(n => n.result) ?? [],
  })) });
  const files = { '/': ['index.html', 'text/html'], '/client.mjs': ['client.mjs', 'text/javascript'], '/judge.mjs': ['judge.mjs', 'text/javascript'] };
  const server = http.createServer(async (req, res) => {
    try {
      if (await serveControllerAssets(req, res)) return;
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname === '/qr.svg') return res.writeHead(200, { 'Content-Type': 'image/svg+xml' }).end(await host.qrSVG());
      if (url.pathname === '/clock') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify({ time: performance.now() }));
      if (url.pathname === '/start' && req.method === 'POST') {
        const value = Number(url.searchParams.get('correction') || 0), correction = Number.isFinite(value) ? value : 0;
        const start = performance.now() + 2000;
        beats = Array.from({ length: 16 }, (_, i) => start + i * 500);
        judges.clear(); held.clear(); generation++;
        for (const p of host.players.values()) if (p.socket) judges.set(p.id, new RhythmJudge(beats, { correction }));
        return res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(state()));
      }
      if (url.pathname === '/state') return res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(state()));
      const file = files[url.pathname];
      if (req.method !== 'GET' || !file) return res.writeHead(404).end();
      res.writeHead(200, { 'Content-Type': file[1] }).end(await readFile(new URL(file[0], import.meta.url)));
    } catch { res.writeHead(500).end('Could not load the example.'); }
  });
  await new Promise(resolve => server.listen(port, '0.0.0.0', resolve));
  const localOrigin = `http://127.0.0.1:${server.address().port}`;
  const host = new ControllerHost({ server, origin: origin || localOrigin, game: { id: 'rhythm-timing', name: 'Tap with the beat' } });
  host.setDefaultView({ kind: 'gamepad', layout: 'compact', move: 'stick', buttons: [{ id: 'face.south', label: 'Tap' }], instruments: { lcd: ['TAP WITH THE BEAT'] } });
  host.on('input', ({ playerId, input, time }) => {
    const down = input.buttons[0] >= .5, edge = down && !held.has(playerId);
    if (down) held.add(playerId); else held.delete(playerId);
    if (edge) judges.get(playerId)?.press(time, performance.now());
  });
  host.on('leave', ({ playerId }) => held.delete(playerId));
  host.on('removed', ({ playerId }) => judges.delete(playerId));
  host.on('join', ({ playerId, resumed }) => {
    held.delete(playerId);
    // A returning phone waits for the next song and calibrates again if its setup changed.
    if (resumed) judges.delete(playerId);
  });
  const timer = setInterval(() => {
    for (const [id, judge] of judges) {
      const previous = judge.cursor; judge.settle(performance.now());
      if (judge.cursor !== previous) host.instruments(id, { lcd: [`SCORE ${judge.score}`, `COMBO ${judge.combo}`, judge.notes[judge.cursor - 1].result.toUpperCase()] });
    }
  }, 25);
  return { host, origin: localOrigin, close: async () => {
    clearInterval(timer); await host.close(); server.closeAllConnections(); await new Promise(resolve => server.close(resolve));
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const game = await startRhythm(); console.log(`Open ${game.origin}/ then scan its QR.`);
  const stop = () => game.close(); process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
