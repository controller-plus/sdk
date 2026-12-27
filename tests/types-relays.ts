import {Session} from '@controller-plus/sdk';
import {createRoom, type RelayRoom} from '@controller-plus/sdk/relay-host';
import {
  BUILT_IN_RELAY, RELAY_DIRECTORY_URL, RELAY_TIMING, RelayChooser, RelayDirectory, memoryRelayStorage, browserRelayStorage,
  parseRelayDirectory, pickRelay, relayOrigin, relaySocketURL, sharedRelayChooser, sharedRelayDirectory, type RelayEntry,
} from '@controller-plus/sdk/relays';

const listed = parseRelayDirectory({v: 1, relays: [], default: null});
const entries: readonly RelayEntry[] = listed?.relays ?? [];
const origin: string | null = relayOrigin(BUILT_IN_RELAY);
const socket: string = relaySocketURL(BUILT_IN_RELAY);
const url: 'https://controller.plus/api/relays' = RELAY_DIRECTORY_URL;
const tie: number = RELAY_TIMING.tieMs;
const directory = new RelayDirectory({storage: browserRelayStorage(), timeoutMs: 5000});
const chooser = new RelayChooser({directory, storage: memoryRelayStorage(), timing: {recheckMs: 600000}});
export async function relayTypes(): Promise<RelayRoom> {
  const trusted: boolean = await directory.trust('https://na1.controller.plus');
  const next: string = await chooser.choose({exclude: BUILT_IN_RELAY});
  const due: string | null = await chooser.check();
  const pick: string = pickRelay(entries, new Map([[BUILT_IN_RELAY, 12]]), BUILT_IN_RELAY);
  void [trusted, next, due, pick, origin, socket, url, tie, sharedRelayDirectory().isTrusted(BUILT_IN_RELAY), sharedRelayChooser().current];
  const phone = new Session({endpoint: 'wss://controller.plus/relay/ws', room: 'ABCD', token: 'token-token-token-token', relayMove: o => directory.trust(o)});
  phone.on('relay-moved', ({origin, endpoint, previous}) => { const text: string = origin + endpoint + previous; void text; });
  new Session({endpoint: 'wss://controller.plus/relay/ws', room: 'ABCD', token: 'token-token-token-token', relayMove: false});
  const room = await createRoom({game: {id: 'typed', name: 'Typed'}, relays: chooser, signal: new AbortController().signal});
  const where: string | null = room.relay;
  void where;
  return createRoom({game: {id: 'typed', name: 'Typed'}, relay: BUILT_IN_RELAY});
}
