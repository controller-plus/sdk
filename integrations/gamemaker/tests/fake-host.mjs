import { WebSocketServer } from 'ws';

/** SYNTHETIC: a scripted host that speaks the host wire, for cases the real host will not
 * produce on demand (recovered frames, oversize and malformed frames, host errors). */
export async function fakeHost(port) {
  const wss = new WebSocketServer({ host: '127.0.0.1', port, path: '/ws', maxPayload: 1 << 20 });
  const state = { sockets: new Set(), hellos: [], connections: 0, pings: 0 };
  wss.on('connection', socket => {
    state.sockets.add(socket); state.connections++;
    socket.on('close', () => state.sockets.delete(socket));
    socket.on('message', raw => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'hello') { state.hellos.push(frame); state.onHello?.(socket, frame); }
      if (frame.type === 'ping') state.pings++;
    });
  });
  await new Promise(resolve => wss.once('listening', resolve));
  const roster = (...players) => ({ v: 1, type: 'state', room: { id: 'R', name: 'fake', players }, game: {}, tier: 'free' });
  return Object.assign(state, {
    roster,
    welcome: (socket, features = ['surface-patch']) => socket.send(JSON.stringify({ v: 1, type: 'welcome', role: 'host', room: 'R', features })),
    send: (socket, frame) => socket.send(JSON.stringify(frame)),
    input: (id, buttons = [], axes = [0, 0, 0, 0], extra = {}) => ({ v: 1, type: 'device-input', playerId: id, name: id, input: { axes, buttons: Array.from({ length: 16 }, (_, i) => (buttons.includes(i) ? 1 : 0)) }, time: 1, ...extra }),
    async close() { for (const socket of state.sockets) socket.terminate(); await new Promise(resolve => wss.close(resolve)); },
  });
}
