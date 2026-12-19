import http from 'node:http';
import { WebSocket } from 'ws';
import { setTimeout as delay } from 'node:timers/promises';
import { ControllerHost } from '../../../adapters/node-host.mjs';
import { Session } from '../../../src/client.mjs';
import { parseJoinURL } from '../../../src/protocol.mjs';

export const sleep = delay;
export async function waitFor(check, { timeoutMs = 8000, message = 'Condition was not met' } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error(message);
    await delay(15);
  }
}

/** A real ControllerHost on a loopback HTTP server, in this lane's port range. */
export async function startHost(port) {
  const server = http.createServer((req, res) => { res.writeHead(404); res.end(); });
  const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}`, game: { id: 'gamemaker-test', name: 'GameMaker test', controls: {} }, maxPlayers: 4 });
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
  const phones = [];
  return {
    host, server, port, phones,
    credentials: () => host.credentials(),
    async phone(name, resume) {
      const session = new Session({ ...parseJoinURL(host.credentials().joinURL), name, resume, peer: false, reconnect: false, WebSocketImpl: WebSocket });
      session.received = [];
      session.on('feedback', frame => { session.received.push(frame); if (frame.id) session.event('feedback-result', { id: frame.id, status: 'unavailable' }); });
      session.on('view', frame => session.received.push({ view: frame }));
      phones.push(session);
      await session.connect();
      return session;
    },
    async close() {
      for (const phone of phones) phone.close();
      for (const socket of host.hosts) socket.terminate();
      await host.close();
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    },
  };
}

/** Thin wrapper over a route: the same calls a GML script would make. */
export class Bridge {
  constructor(route) { this.route = route; this.events = []; this.handle = 0; }
  call(fn, ...args) { return this.route.call(fn, this.handle, ...args); }
  async create(credentials) {
    this.handle = await this.route.call('cpgm_create', credentials.endpoint, credentials.room, credentials.hostToken);
    return this.handle;
  }
  async pump() {
    const waiting = await this.call('cpgm_update');
    for (let i = 0; i < waiting; i++) {
      const text = await this.call('cpgm_next_event');
      if (text) this.events.push(JSON.parse(text));
    }
    return waiting;
  }
  /** Pump until the check passes, like a game's Step event would. */
  async until(check, message) {
    return waitFor(async () => { await this.pump(); return check(); }, { message: message + ' Events: ' + JSON.stringify(this.events.slice(-8)) });
  }
  seen(type, match = {}) { return this.events.filter(e => e.type === type && Object.entries(match).every(([k, v]) => e[k] === v)); }
}
