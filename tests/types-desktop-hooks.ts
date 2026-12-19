import { RelayRoom, createRoom, type RelayPeerExtension, type RelayPeerLink, type RelayRoomLifecycle, type RelaySeatLifecycle } from '@controller-plus/sdk/relay-host';
declare const room: RelayRoom;
const signalFilter = (_frame: { data: Record<string, unknown> }, existing: RelayPeerExtension | null) => {
  const extensions: ReadonlySet<string> | null | undefined = existing?.extensions;
  void extensions;
  return true;
};
void createRoom({ game: { id: 'typed', name: 'Typed' }, signalFilter, inputFilter: frame => {
  frame.input = { axes: [0, 0, 0, 0], buttons: Array(16).fill(0) };
  return frame.wire === 1;
} });
room.on('peer', context => {
  const peer: RelayPeerLink = context.link;
  const input = peer.onInput;
  peer.onInput = (bytes, source) => { const reliable: boolean = source.reliable; void reliable; input(bytes, source); };
  const active: boolean = context.isActive();
  const activated: boolean = context.activateLegacy();
  void [active, activated];
});
room.on('active-link', ({ previous, current }) => { const peer: RelayPeerExtension | null = current ?? previous; void peer; });
room.on('relay-input', frame => { const seq: number | undefined = frame.seq; void seq; });
room.on('reconnect', ({ previousLink, link }) => { const id: number | undefined = link ?? previousLink; void id; });
const stopped: boolean = room.stopFeedback('p1', 'vibration');
void stopped;
const lifecycle: RelayRoomLifecycle = room.lifecycle;
const seatLifecycle: RelaySeatLifecycle | undefined = room.players.get('p1')?.lifecycle;
const closed: boolean = room.closed;
void [lifecycle, seatLifecycle, closed];
// @ts-expect-error lifecycle is read-only
room.lifecycle = 'open';
// @ts-expect-error unsupported stop channel
room.stopFeedback('p1', 'music');
