# relay-host reference

Create a game room from a browser or Node 22+. The helper handles roster changes, compact input, peer links and relay fallback. Import from `@controller-plus/sdk/relay-host` or your pinned `/sdk/src/relay-host.mjs` browser copy.

## Contents

- [createRoom](#createroom)
- [Room properties](#room-properties)
- [Show the QR on a canvas](#show-the-qr-on-a-canvas)
- [Room methods](#room-methods)
- [Keeping track of players](#keeping-track-of-players)
- [Events](#events)
- [Host extensions](#host-extensions)
- [Limits and reconnects](#limits-and-reconnects)
- [Keep a room across a page reload](#keep-a-room-across-a-page-reload)
- [Relays module](#relays-module)
- [Room example](#room-example)

## createRoom

`await createRoom(options = {}): Promise<RelayRoom>` creates and connects the host. `DEFAULT_RELAY` is `https://controller.plus`. A resolved promise means the host received `welcome`; it does not mean a phone has joined.

Without a `relay` option the room opens on the nearest relay that `https://controller.plus/api/relays` lists (today it has six: three in Europe, two in Canada and one in Singapore). The helper times each relay's `GET /relay/health` three times at once (the best answer counts, two-second timeout) and picks the fastest one that answers `200`; answers within 5 ms of the fastest, and a list where none answers, go to the list's default relay. Later rooms in the same page or program stay on that relay while it answers. It is timed again after it stops answering, and a faster relay becomes due for the next room after three checks, at most ten minutes apart, that find the one in use more than 60 ms slower. A room never moves. If the chosen relay cannot be reached when the room is created (no answer or a 5xx), the room goes to the best of the others once; a refusal, such as `invalid_game`, is final. In a browser the list and the choice are kept in `localStorage` (`controller-plus-relays`, `controller-plus-relay-choice`). The [relays module](#relays-module) has the details.


| Option | Default | Meaning |
| --- | --- | --- |
| `game: { id, name, requires? }` | Required | `id`: 1–48 lowercase letters, digits or dashes, starting with a letter/digit. `name`: nonempty string, at most 80 characters. |
| `maxPlayers: number` | 8 on the relay | Integer room seat limit, clamped by the service to 1–16. Disconnected reserved seats count. Local physical pads are not relay seats. |
| `relay: string` | The nearest listed relay | HTTP(S) service origin, used as it is: no list, no timing. A supplied path is discarded. |
| `relays: RelayChooser` | One per page or program | A chooser from `@controller-plus/sdk/relays` to share between hosts. Ignored with `relay`. |
| `allowedOrigins: string[]` | Omitted | Up to eight allowed game-page origins in the request. Use exact origins, not paths. The creating browser page's accepted origin is also allowed. |
| `WebSocketImpl` | `globalThis.WebSocket` | Browser-compatible WebSocket constructor. |
| `fetchImpl` | `globalThis.fetch` | Fetch function used for room creation. |
| `signal: AbortSignal` | Omitted | Cancel relay selection for this attempt, the room request or the opening WebSocket. Once the room opens, use `room.close()`. |
| `peer: boolean` | `true` | Enable peer links if a peer constructor is available. |
| `RTCPeerConnectionImpl` | `globalThis.RTCPeerConnection` | Browser WebRTC, or the [Node peer adapter](sdk-node-peer.md). Node does not provide this by default. |
| `localControllers: boolean` | `true` | Look for connected gamepads at startup and on `gamepadconnected`. If the browser blocks gamepad access, the room releases held physical controls and phone players can keep playing. |
| `requires` | `game.requires`, then none | `{ controller: '1.0.0' }` or `{ controller: { ios: '1.0.0', android: '1.0.0' } }`. Gates installed phone apps; browser/unspecified apps are not gated. |
| `features` | `FEATURES` | Optional extension allowlist for the game-to-relay connection. Use `[]` to simulate an earlier game. Inspect accepted names in `room.session.features`. |
| `signalFilter(frame, existing)` | Omitted | Additional synchronous signal validation before allocation, replacement, retirement or delivery to RTC. Return exactly `true` to accept; false or an exception rejects it. `existing` is the matching peer context, or null for a new link. |
| `inputFilter(frame)` | Omitted | Synchronous validation of JSON and decoded binary relay input before SDK history or `relay-input` delivery. Return exactly `true` to accept; false or an exception rejects it. The callback may normalize `frame.input`. |


Missing game strings throw `TypeError`. Invalid requirements throw `ProtocolError` with `code: 'invalid_requires'`. Network, URL and WebSocket errors propagate. HTTP refusal throws `Error` with the service's `code`, such as `invalid_game`, `invalid_game_origins`, `rate_limited`, `room_limit` or `service_unavailable`; a `room_limit` or `rate_limited` answer carries `Retry-After: 60` (see [rooms per network](#limits-and-reconnects)). Handle the initial rejection separately from later `error` events. Each room creation POST has eight seconds to return headers and a body. A timeout raises `room_timeout`. Automatic relay selection can try one other relay if the first does not respond. A named relay, an explicit cancellation or a 4xx refusal ends the attempt. Once the room exists, the initial WebSocket connection has its own eight-second timeout and is not automatically retried before the first successful welcome.

### Cancel pairing

Use a fresh `AbortController` for each attempt. A player can close the pairing panel even while the game waits for the relay to welcome it. Cancelling rejects the pending call with the signal’s reason and closes a pending socket. It leaves other rooms and their shared relay selection alone.

```js
async function pair(game, button) {
  const attempt = new AbortController()
  const { signal } = attempt
  const stop = () => attempt.abort()
  button.addEventListener('click', stop)
  try {
    return await createRoom({
      game, signal,
    })
  } catch (error) {
    if (signal.aborted) return null
    throw error
  } finally {
    button.removeEventListener(
      'click', stop,
    )
  }
}
```

If the relay already allocated a room before the game could connect, the unused room expires on the relay. To disconnect after pairing, call `room.close()`.

## Room properties


| Property | Value |
| --- | --- |
| `code: string` | The room's id on the relay. It is not for players to type: show `joinCode` for that. |
| `joinCode: string \| null` | Six characters a player can type under **ENTER CODE** on a phone instead of scanning, from letters and digits that cannot be mistaken for each other. Show it under the QR. `null` from a relay that registered none: then show the QR and the link only. |
| `relay: string \| null` | Origin of the relay the room lives on, such as `https://controller.plus`. |
| `joinURL: string` | Player invite to show as a link or encode as a QR. Keep it out of permanent logs. |
| `qrSVG: string` | [SVG image text](#show-the-qr-on-a-canvas) for `joinURL` with `&via=qr` added, a field phones ignore that counts the join as a QR scan in Controller+'s usage counts. This is a string property, not a function. |
| `expires: string` | ISO expiry time returned by the service. Rooms last at most six hours. A room nobody is connected to ends after 5 minutes, or after 30 while a phone that dropped out still has its seat kept. |
| `players: Map<string, Player>` | Current roster. Entries can remain with `connected: false` while their seats are reserved. |
| `lifecycle` | `open`, `closing` or `closed`; see the lifecycle tables below. `closed` is true from the start of shutdown. |
| `session: Session` | Authenticated host connection; use for advanced catalog/feedback commands. Never expose its host token to players. |


A phone Player is `{ id, name, connected, link, source: 'phone', app: { platform, version } \| null, network, route, roundTripMs }`. `network` is `wifi`, `cellular`, `ethernet`, `other` or `unknown`. `route` starts as `relay`; `roundTripMs` starts as `null`. Local pad entries use `id: 'pad' + (index + 1)`, `source: 'gamepad'`, `route: 'local'`, `network: 'unknown'` and `roundTripMs: null`. Unplugging sets `connected: false` and reserves the seat for five minutes. Returning in the same slot emits a resumed join. Delete progress only on `removed`; the browser slot is not a durable hardware identity.

Phone entries also have `features`, a Set of names agreed with the relay, and optional `motion: { tilt, receiving }`. The relay sends these fields only to clients that negotiated the extensions. Motion is unknown until reported on the current connection.

All entries also expose read-only `lifecycle`, `connection: { state, route, network, pingMs }` and `reservedUntil`. Connection routes use the shared `local`/`peer`/`turn`/`relay`/`developer`/`unknown` names. Ping starts at `null`. An older relay may not supply an exact reservation deadline (`null`). See [Connection quality and reconnects](connection-quality.md).

Phone entries have `capabilities` too: what the phone said it can do when it joined, or an empty list where the relay does not pass it on. `hasVolumeKeys(player)`, exported from here and from the package root, reads it and tells whether your game can use the phone's [volume buttons](input-api.md#volume-buttons).

### Show the QR on a canvas

![A game waiting for two players with a QR on the shared screen](images/duel-join.png)

The preview QR above opens the public downloads page. In a game, display the invitation at a size that a phone can scan. Leave white space on all four sides. Offer the short code too when `room.joinCode` is available.

The relay supplies a complete SVG document as text. A self-hosted Node game can get one from `await host.qrSVG()`. The image may have a `viewBox` alone or explicit dimensions too. Paths, stroke widths, quoting and margins can change. Give the image to the browser’s SVG decoder. Parsing path commands yourself can lose whole rows.

```js
async function drawInvite(canvas, svg) {
  if (typeof svg !== 'string' || !svg) return false
  const image = new Image()
  image.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg)
  try { await image.decode() } catch { return false }
  const ctx = canvas.getContext('2d')
  if (!ctx) return false
  canvas.width = canvas.height = 512
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, 512, 512)
  ctx.drawImage(image, 48, 48, 416, 416)
  return true
}
```

Call `await drawInvite(canvas, room.qrSVG)` once per new invite. Use a dedicated canvas. Hide it while waiting and on failure so a stale invitation never remains visible. If your page blocks data images or decoding fails, show the player link and any short code. Keep the host token and room links out of screenshots and logs.

## Room methods

All player IDs below are strings from the roster. Do not identify players by display name.


| Full signature | Return and behavior |
| --- | --- |
| `on(type, callback): () => boolean \| undefined` | Register `(payload) => void`; call the returned function to unsubscribe. A Set deduplicates the same callback. There is no `off()` method. Lifecycle operations finish their cleanup and then throw collected listener errors; see [host extensions](#host-extensions). |
| `view(playerId, view): void` | Validate a JSON private view, choose its surface/fallback and retain it for a present phone seat. Unknown, removal-pending and retired seats receive nothing. Invalid/oversize views throw locally. |
| `state(value): boolean` | Replace public JSON state for every phone. False means transport refusal or shutdown. Do not include roles, answers or tokens. Serialization can throw; size errors arrive asynchronously. |
| `feedback(playerId, cue, { id?, volume? } = {}): boolean` | Validate and send a built-in/catalog cue over a direct control channel when open, otherwise the host session. `true` means handed to transport, not played. Invalid cue IDs throw. `volume` is 0…1 (default 1). With `id`, the phone answers with a `feedback-result` event. Use `room.session.playFeedback` for a custom `pattern`. |
| `rumble(playerId, { low = 0.6, high = 0.3, durationMs = 150, id } = {}): boolean` | Low/high 0…1, duration 0…5000 ms, optional `id` for a `feedback-result`. Throws on invalid values; uses the direct path when possible. |
| `stopFeedback(playerId, channel = 'all'): boolean` | Stop `all`, `sound` or `vibration`. Tries the active peer first, then the relay if the peer refuses. Invalid channels throw. False means the caller must retain the stop for retry. |
| `instruments(playerId, patch): boolean` | Update a phone's game readouts (`lcd`, `attitude`, `rpm`, `shift`, `stall`, `charge`; `null` deletes a field) in its saved gamepad view; sent at most 20 times a second. `false` for an unknown player, a gamepad on this computer or a non-gamepad view. Invalid patches throw. See [game readouts](input-api.md#gamepad-wheel-flight-and-remote). |
| `patchSurface(playerId, patch): boolean` | Validate and merge display changes into the saved surface; coalesce per player to one send per 50 ms, including the final update. False for an unknown/non-phone seat, another surface or a closed room. Invalid fields/targets and over-budget merged views throw. Old relays or phones receive existing full-view updates. |
| `clock(playerId): { offsetMs, jitterMs, samples } \| null` | Estimate from phone stamps and game arrival times, never from the relay process's clock. Null until timed input; reset on seat resume and host reconnect. See [timing](protocol.md#input-time). |
| `remove(playerId): void` | A connected phone becomes inactive immediately. The room emits `leave` once and `trackPlayers` releases held controls. Input, signals, peers and private output are blocked. Retry the remove command until the roster confirms absence. A local pad is removed locally. There is no `kick()` alias. A relay room keeps its invitation: the removed phone's resume ticket stops working, but the same QR, link and code still admit a phone to a free seat. To keep someone out, open a new room and show its QR. (A `ControllerHost` issues a new invitation instead; see [host methods](sdk-node-host.md).) |
| `close({ keep } = {}): void` | Ends the room on the relay: its phones leave, its code is freed, and it stops counting against your network's open rooms at once. Then finishes polling, queue, peer and session cleanup, and throws an `AggregateError` if listeners or cleanup failed. Call it on game shutdown and on `pagehide`. `{ keep: true }` leaves the room open on the relay for a page that attaches to it again; see [keep a room across a page reload](#keep-a-room-across-a-page-reload). |


`new RelayRoom(created, WebSocketImpl, options = {})` is also exported. Its options include `peer = true`, `RTCPeerConnectionImpl = globalThis.RTCPeerConnection`, `localControllers = true`, `game`, `features = FEATURES`, `signalFilter` and `inputFilter`. Supply the creation response's `room`, `endpoint`, `hostToken` and `joinURL`; `joinCode`, `qrSVG` and `expires` are response metadata and remain absent (or `null`) if omitted. The constructor starts local watchers but does not connect: `await room.session.connect()` is still required. Prefer `createRoom` unless your backend already created the room.

## Keeping track of players

`trackPlayers(room, { create?, joined?, changed? })` keeps one record per seat, so a game does not repeat the bookkeeping of `join`, `disconnect`, `removed`, input and the page's own reconnects. It takes a room from `createRoom` or a `ControllerHost`, and is exported from here and from the package root.

```js
import { createRoom, movement, trackPlayers } from '@controller-plus/sdk/relay-host';
const room = await createRoom({ game: { id: 'dots', name: 'Dots' } });
const players = trackPlayers(room, {
  create: () => ({ x: 100, y: 100 }),          // the game's own fields for a new seat
  joined: (p) => room.view(p.id, controls),    // a phone took its seat or came back to it
  changed: (all) => drawRoster(all),           // who is here, or how, changed
});
for (const p of players.values()) { const [x, y] = movement(p.input); p.x += x; p.y += y; }
```

| Field or method | Meaning |
| --- | --- |
| `id`, `name`, `source` | The seat, the player's name, `phone` or `gamepad`. |
| `connected` | False when the phone is away or the host requests removal. Keep the record until `removed` confirms that the seat is gone. |
| `input` | The newest input; neutral whenever the phone is away or the page has lost the relay. |
| `capabilities` | What the phone said it can do when it joined, for example `input.touch`. `hasVolumeKeys(record)` tells whether your game can use its [volume buttons](input-api.md#volume-buttons). |
| `network`, `route` | As in [connection quality](connection-quality.md): `wifi`, `cellular`…; `local`, `peer`, `turn`, `relay`. |
| your fields | Whatever `create(player)` returned for the new seat. They stay through every return. |
| `players.online` | False while a room's page has lost its own connection to the relay; a ControllerHost is always online. |
| `players.close()` | Stop listening. |

`joined(record, { resumed })` also runs for phones already seated when tracking starts. `changed(players)` runs once at the start (before `trackPlayers` returns, so use its argument) and then whenever who is here or how they are connected changes, never for input.

## Events


| Event | Exact callback payload |
| --- | --- |
| `join` | Phone: `{ playerId, name, source: 'phone', app, capabilities, network, resumed }`. Local pad: `{ playerId, name, source: 'gamepad', resumed? }`. Fires again with `resumed: true` when a phone or local pad returns to its kept seat. |
| `leave` | `{ playerId, name }`. Input ended, including removal of a connected player. Preserve progress until `removed`. |
| `disconnect` | `{ playerId, name, reservedUntil }`. Reserved absence; pause this player. An older relay can leave the deadline null. |
| `player-connection` | `{ playerId, connection }`. Changed per-player state, route, network and ping; seat changes are immediate. |
| `removed` | `{ playerId, name, reason }`: `'removed'` after `remove(playerId)`, `'expired'` when a kept seat ran out. |
| `feedback-result` | `{ playerId, id, status }`: the phone's answer to feedback sent with an `id` (`played`, `fallback`, `unavailable`, `rate_limited`). Not proof of physical output. |
| `input` | `{ playerId, name, input, source: 'phone' \| 'gamepad', time, recovered? }`. Full normalized state and game-clock milliseconds, including neutral release. Local pads and untimed input use arrival time. A duplicate that restores stale-released input adds `recovered: true` and uses receipt time without another clock sample. |
| `event` | `{ playerId, event, payload }`. A custom phone action; verify the payload and game rules. |
| `route` | `{ playerId, route, roundTripMs }`. Phone routes: `lan`, `p2p`, `turn`, `relay`. Fired on route/peer RTT changes, not an initial snapshot. |
| `status` | `{ playerId, name, network }` for a network change, or `{ playerId, motion: { tilt, receiving } }` for a motion change. Check which field is present. |
| `view-result` | `{ playerId, id, status: 'shown' \| 'fallback' \| 'unsupported' }`. Phone-reported rendering diagnostic for a view with a top-level `id`. |
| `outdated` | `{ name, app, minimum, url }`. Refused old app; no player seat was assigned. |
| `connection` | Host connection metrics: `{ state, route, label, transport, secure, peer, pairing, roundTripMs, pingLabel }`; see [client](sdk-client.md#connection-metrics). This is the host socket, not each phone's route. |
| `error` | Protocol error frame `{ v: 1, type: 'error', code, message, ... }`, or retry error `{ message }`. |


State and welcome frames are available on `room.session`, not as room events. There is no room-level `state`, `view`, `disconnected` or `close` event. Subscribe to `room.session.on('disconnected', ...)` when needed. Event handlers added after connection do not replay earlier notifications; seed from `room.players` when attaching late.

## Host extensions

Engine and desktop adapters can wrap a room's peer input and signals. That API, with seat lifecycles and peer handoff, is on [Writing a host adapter](sdk-adapters.md). A game does not need it.

Use [surface patch fields](protocol.md#surface-patches) to change LCD title/text/sub, meter and flash fields, key labels, badges or selected/disabled states without replacing the controller. Omitted fields stay unchanged; null clears a field. A full `room.view` replaces previous patches, and resume gets the merged current view. Both this helper and the relay enforce the 50 ms pacing limit. Oversized unions drain in bounded packets. A phone or relay hop that did not accept `surface-patch` receives the whole view instead. `view-result` and motion reports remain on the authenticated relay connection even when input uses WebRTC.

## Limits and reconnects

The relay bounds every connection and room: frame size and structure, bytes and messages per second, how often public state is broadcast, game connections per room, connections and rooms per network address, and what all connections of one network send together. The numbers are in the [protocol limits](protocol.md#host-specific-budgets); an honest game stays far inside them.

**Rooms per network.** One network address (a home, an office, a school; an IPv6 address counts by its /64) may hold 24 open relay rooms and create 30 rooms in ten minutes. A room counts until it ends. `close()` ends it at once; a page closed without it, or one that crashed, leaves its room counting for 5 minutes, or 30 while a phone that dropped out still has its seat kept. A refused creation throws `room_limit` or `rate_limited`, and the answer carries `Retry-After: 60`. While you develop, call `room.close()` on `pagehide`, so reloads free their rooms.

`player-connection` emits `{ playerId, connection }`, coalesced to one changed report per two seconds per player; seat transitions are immediate. `disconnect` emits `{ playerId, name, reservedUntil }` while a seat remains reserved. Keep the player's game state on this event. `removed` is final. Legacy `leave`, `route`, `status` and host-socket `connection` keep their meanings.

Private views and public relay state each have a 14,000-byte JSON budget. A message has a 16,384-byte total budget, and a game may send 600 a second. Budget the command envelope too. Do not send views every render frame: [send only what changed](shipping.md#send-only-what-changed). See [surface limits](custom-controllers.md#limits) for controller-tree limits.

Phone seats are reserved for five minutes after disconnect. A valid rotating resume ticket keeps the `playerId`. The SDK releases stale held binary input after 1.2 seconds, checked every 250 ms. Clear your stored input on `leave` and host disconnect too. Initial input is event-driven, not a continuous 60 Hz stream. Host reconnection restores the roster; your game owns its simulation state and should resend current private views when needed.

### Let a player give up a seat

When a player deliberately disconnects from a game, the browser controller tries to send `controller-leave` before closing its connection. A game that wants to make that seat available immediately can opt in.

```js
room.on('event', ({ playerId, event }) => {
  if (event === 'controller-leave') room.remove(playerId)
})
```

Use the sender ID supplied by the relay. Ignore any seat mentioned in a payload. An interrupted connection can lose the event. A dropped signal, a page reload and older clients may send only the usual disconnect. Keep your normal reservation and reconnect handling for them. If your game always reserves seats, you can ignore the event.

## Keep a room across a page reload

A reload normally opens a new room, and every phone has to scan again. To keep the room, save its creation details in `sessionStorage` (one tab's storage, gone when the tab closes) and attach to it again with `RelayRoom`:

```js
import { createRoom, RelayRoom } from '@controller-plus/sdk/relay-host';

const KEY = 'my-game-room';
async function openRoom() {
  const saved = JSON.parse(sessionStorage.getItem(KEY) || 'null');
  if (saved && Date.parse(saved.expires) > Date.now() + 60000) {
    const room = new RelayRoom(saved, WebSocket);
    try { await room.session.connect(); return room; } catch { room.close(); }
  }
  const room = await createRoom({ game: { id: 'my-game', name: 'My game' } });
  sessionStorage.setItem(KEY, JSON.stringify({ room: room.code, endpoint: room.session.endpoint,
    hostToken: room.session.token, joinURL: room.joinURL, joinCode: room.joinCode,
    qrSVG: room.qrSVG, expires: room.expires }));
  return room;
}
const room = await openRoom();
addEventListener('pagehide', () => room.close({ keep: true }));
```

The saved `hostToken` controls the room: keep it in `sessionStorage`, never in a link, a log or storage that other pages share. Phones keep their seats across the reload (each is kept for five minutes), but your game's own state is yours to restore. A room that ended meanwhile refuses with `room_expired`, and the code above opens a new one.

## Relays module

`@controller-plus/sdk/relays` (`/sdk/src/relays.mjs`) is how every part of the kit learns which relays exist. `GET https://controller.plus/api/relays` returns `{ v: 1, relays: [{ id, region, name, origin }], default, maxAgeSeconds }`. An `origin` is `https://` plus a host and an optional port, nothing else; its socket is `wss://<host>/relay/ws` and its health check `GET <origin>/relay/health`. Entries that break these rules, repeated ids or origins, entries after the 64th, unknown fields and any `v` other than 1 are ignored.

- `RelayDirectory({ fetchImpl, storage })` keeps the list. `isTrusted(origin)` is true for `https://controller.plus` and every origin of the latest list fetched from that one address over HTTPS, never from a QR code, a game or another relay. `refresh()` fetches the list when the saved copy is older than `maxAgeSeconds` (six hours by default); `trust(origin)` fetches it at once, at most once a minute, for an origin it does not know yet. A failed fetch (five-second timeout) keeps the saved copy. `storage` is `{ read(), write(text) }`; `browserRelayStorage()` and `memoryRelayStorage()` are provided.
- `RelayChooser({ directory, storage })` is the host side: `choose()`, `failed(origin)`, `answered(origin)` and `check()` implement the choice described under [createRoom](#createroom). `due` names a faster relay a host may move an empty room to.
- `sharedRelayDirectory()` and `sharedRelayChooser()` are the instances `Session` and `createRoom` use by default.

A relay can answer a phone's `hello` with `{"type":"relay-moved","origin":"https://<other relay>"}` when the room lives elsewhere. `Session` follows it once per connection attempt when the list has that relay, keeps the new address for later reconnects and emits `relay-moved` `{ origin, endpoint, previous }`; otherwise it fails as a relay without the room does (close code 4003). Pass `relayMove: (origin) => boolean | Promise<boolean>` to decide yourself, or `relayMove: false` to never follow.

## Room example

<!-- example: relay-room -->
```js
import { createRoom, movement, NEUTRAL } from '@controller-plus/sdk/relay-host';

export const room = await createRoom({
  game: { id: 'docs-room', name: 'Controller room' }, maxPlayers: 8,
  localControllers: false,
});
export const players = new Map();
room.on('join', ({ playerId, name }) => {
  const player = players.get(playerId) || { input: NEUTRAL(), score: 0 };
  Object.assign(player, { name, connected: true });
  players.set(playerId, player);
  room.view(playerId, { kind: 'gamepad', title: 'Controller room', completeControls: true });
  room.state({ players: [...players].map(([id, p]) => ({ id, name: p.name })) });
});
room.on('input', ({ playerId, input }) => {
  const p = players.get(playerId);
  if (p) { p.input = input; p.move = movement(input); }
});
room.on('disconnect', ({ playerId }) => {
  const p = players.get(playerId);
  if (p) { p.connected = false; p.input = NEUTRAL(); p.move = [0, 0]; }
});
room.session.on('disconnected', () => {
  for (const p of players.values()) { p.input = NEUTRAL(); p.move = [0, 0]; }
});
room.on('removed', ({ playerId }) => players.delete(playerId));
room.on('error', ({ code, message }) => console.error(code || 'connection', message));
const unsubscribe = room.on('route', ({ playerId, route }) => console.log(playerId, route));
export function reward(playerId) {
  room.feedback(playerId, 'game.win');
  room.rumble(playerId, { low: 0.4, high: 0.2, durationMs: 120 });
}
export function kick(playerId) { room.remove(playerId); }
export function stop() { unsubscribe(); room.close(); }
// Render room.qrSVG, room.joinURL and room.code in your game's lobby.
```

`movement`, `BUTTONS` and `NEUTRAL` are re-exported from [controls](sdk-controls.md). Their signatures and behavior are unchanged.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
