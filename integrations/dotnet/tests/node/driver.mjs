// Test driver: a real ControllerHost plus simulated phones that use the SDK's own Session client.
// Credentials leave only on stdout, which the parent test process owns. Commands arrive as JSON lines
// on stdin and each is answered with {"ack": id, ...}. Phone-side frames are reported as {"phone": name, ...}.
import http from 'node:http';
import fs from 'node:fs';
import { ControllerHost } from '../../../../adapters/node-host.mjs';
import { Session } from '../../../../src/client.mjs';
import { parseJoinURL } from '../../../../src/protocol.mjs';

const port = Number(process.env.CONTROLLER_PLUS_DOTNET_TEST_PORT || 49050);
if (!Number.isInteger(port) || port < 49050 || port > 49059) throw Error('Use a test port in 49050-49059.');
const capture = process.env.CONTROLLER_PLUS_CAPTURE_FILE ? fs.createWriteStream(process.env.CONTROLLER_PLUS_CAPTURE_FILE) : null;

const server = http.createServer();
const host = new ControllerHost({ server, origin: `http://127.0.0.1:${port}`, maxPlayers: 4 });
if (capture) { // what the real host sent to the game's socket (host token never appears in frames)
  const original = host.sendOwned.bind(host);
  host.sendOwned = (socket, frame) => { if (socket.role === 'host' && !(frame instanceof Uint8Array)) capture.write(JSON.stringify({ t: Math.round(performance.now()), frame }) + '\n'); return original(socket, frame); };
}
const out = value => process.stdout.write(JSON.stringify(value) + '\n');
const phones = new Map();

function startPhone(name, displayName, resume) {
  const credentials = host.credentials();
  const joinURL = new URL(credentials.joinURL);
  const join = parseJoinURL(credentials.joinURL);
  const session = new Session({ endpoint: credentials.endpoint, room: credentials.room, token: join.token, name: displayName || name,
    role: 'player', resume, peer: false, pairingMethod: 'link' });
  const phone = { session, resume: null, playerId: null };
  phones.set(name, phone);
  for (const type of ['welcome', 'view', 'feedback', 'error', 'disconnected', 'surface-patch'])
    session.on(type, frame => {
      if (type === 'welcome') { phone.resume = frame.resume; phone.playerId = frame.playerId; }
      out({ phone: name, type, frame: type === 'welcome' ? { playerId: frame.playerId, resumed: !!resume } : frame });
    });
  session.connect();
  return phone;
}

const commands = {
  phone: ({ name, displayName, resume }) => { startPhone(name, displayName, resume ? phones.get(name)?.resume : undefined); return {}; },
  input: ({ name, buttons = {}, axes = [0, 0, 0, 0], force = true }) => {
    const b = Array(16).fill(0); for (const [i, v] of Object.entries(buttons)) b[Number(i)] = v;
    phones.get(name).session.input({ axes, buttons: b }, force); return {};
  },
  event: ({ name, event, payload = {} }) => { phones.get(name).session.event(event, payload); return {}; },
  viewResult: ({ name, viewId, status }) => ({ sent: phones.get(name).session.viewResult(viewId, status) }),
  // Abrupt loss: the socket dies without a neutral frame first, like a phone leaving the Wi-Fi.
  lose: ({ name }) => { const { session } = phones.get(name); session.reconnect = false; session.socket?.close(); return {}; },
  // Orderly close: the Session sends a neutral input, then closes.
  close: ({ name }) => { phones.get(name).session.close(); return {}; },
  resume: ({ name }) => { const old = phones.get(name); startPhone(name, old.session.name, old.resume); return {}; },
  // Drop only the game's host connection(s); phones stay seated on the host.
  dropHost: () => { let n = 0; for (const ws of host.hosts) { ws.terminate(); n++; } return { dropped: n }; },
  roster: () => ({ players: [...host.players.values()].map(p => ({ id: p.id, name: p.name, connected: !!p.socket })), hosts: host.hosts.size }),
  invitation: () => ({ joinURL: host.credentials().joinURL }),
  rotate: () => ({ joinURL: host.rotateInvitation() }),
};

let closing;
async function shutdown() {
  closing ||= (async () => {
    for (const { session } of phones.values()) { session.reconnect = false; try { session.close(); } catch {} }
    await host.close(); server.closeAllConnections(); capture?.end();
    if (server.listening) await new Promise(r => server.close(r));
  })();
  return closing;
}
process.once('SIGINT', () => shutdown().then(() => process.exit(0))); process.once('SIGTERM', () => shutdown().then(() => process.exit(0)));

await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, '127.0.0.1', resolve); });
out({ ready: true, credentials: host.credentials() });

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', async chunk => {
  buffer += chunk;
  let i;
  while ((i = buffer.indexOf('\n')) >= 0) {
    const line = buffer.slice(0, i); buffer = buffer.slice(i + 1);
    if (!line.trim()) continue;
    const { id, cmd, ...args } = JSON.parse(line);
    try {
      if (cmd === 'quit') { await shutdown(); out({ ack: id }); process.exit(0); }
      out({ ack: id, ...await commands[cmd](args) });
    } catch (error) { out({ ack: id, error: String(error?.message || error) }); }
  }
});
process.stdin.on('end', () => shutdown().then(() => process.exit(0)));
