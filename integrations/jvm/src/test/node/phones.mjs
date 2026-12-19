// Test driver: real SDK Session phones (the same client the browser controller uses) controlled by
// JSON lines on stdin; every observation goes back as a JSON line on stdout.
import readline from 'node:readline';
import { WebSocket } from 'ws';
import { Session } from '../../../../../src/client.mjs';

const phones = new Map();
const out = line => process.stdout.write(JSON.stringify(line) + '\n');
const state = (axes, buttons) => ({ axes: axes ?? [0, 0, 0, 0], buttons: Array.from({ length: 16 }, (_, i) => (buttons ?? []).includes(i) ? 1 : 0) });

async function run(c) {
  const p = phones.get(c.id);
  switch (c.cmd) {
    case 'join': {
      const session = Session.fromQR(c.join, { WebSocketImpl: WebSocket, reconnect: false, name: c.name, resume: c.resume ?? null, peer: false });
      phones.set(c.id, { session });
      session.on('view', f => out({ ev: 'view', id: c.id, view: f.view }));
      session.on('feedback', f => { out({ ev: 'feedback', id: c.id, frame: f }); if (f.id) session.event('feedback-result', { id: f.id, status: 'played' }); });
      session.on('error', e => out({ ev: 'error', id: c.id, code: e.code, message: e.message }));
      await session.connect();
      out({ ev: 'joined', id: c.id, playerId: session.playerId, resume: session.resume });
      return;
    }
    case 'input': p.session.input(state(c.axes, c.buttons), true); return;
    case 'release': p.session.input(state(), true); return;
    // Stop the held-state refresh without closing the socket: a network stall.
    case 'stall': { const k = p.session.pacer; k.clearTimer(k.refresh); k.refresh = null; return; }
    // Send the newest frame again, same sequence number: the phone's refresh after a stall.
    case 'refresh': { const k = p.session.pacer; k.sendFrame(k.sent, { repeat: true }); return; }
    case 'event': p.session.event(c.event, c.payload ?? {}); return;
    case 'drop': p.session.socket.terminate(); return; // an abrupt loss, no neutral frame first
    case 'leave': p.session.close(); return;           // a clean leave: neutral, then close
    case 'quit': for (const { session } of phones.values()) try { session.close(); } catch {} process.exit(0);
  }
}
let chain = Promise.resolve();
readline.createInterface({ input: process.stdin }).on('line', line => {
  chain = chain.then(() => run(JSON.parse(line))).then(() => out({ ev: 'ack' }), e => out({ ev: 'fail', message: String(e?.message ?? e) }));
}).on('close', () => { for (const { session } of phones.values()) try { session.close(); } catch {} setTimeout(() => process.exit(0), 100).unref(); });
