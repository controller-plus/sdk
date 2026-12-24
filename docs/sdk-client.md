# client reference

Use `Session` for a custom phone interface or an engine connection with host authority. Import `Session` and `PACING` from `@controller-plus/sdk`, or import `/sdk/src/client.mjs` in a browser. There is no `@controller-plus/sdk/client` subpath.

## Contents

- [Session constructor](#session-constructor)
- [Connection and input methods](#connection-and-input-methods)
- [Feedback methods](#feedback-methods)
- [Events and frames](#events-and-frames)
- [Connection metrics](#connection-metrics)
- [Pacing and limits](#pacing-and-limits)
- [Custom phone example](#custom-phone-example)

## Session constructor

`new Session(options)` creates a disconnected connection. `Session.fromQR(qr, options = {}): Session` parses a complete player join URL, then applies your option overrides. Invalid QR input throws `ProtocolError('invalid_qr', message)`.


| Option | Default | Meaning |
| --- | --- | --- |
| `endpoint`, `room`, `token` | Required | WebSocket URL and credentials. Prefer `fromQR` for player invites. |
| `role` | `'player'` | `player`, `host`, or `spectator`; endpoint support differs. `ControllerHost` accepts player/host only. |
| `name` | `'Player'` | Display name, at most 24 characters at the protocol boundary. |
| `capabilities` | `['input.touch']` | Up to 24 strings of at most 48 characters each. Advertise only implemented features. |
| `resume` | `null` | Last rotating resume ticket for this seat. Store the new value after every welcome. |
| `WebSocketImpl` | `globalThis.WebSocket` | Constructor implementing browser WebSocket events. |
| `reconnect` | `true` | Retry after a previously established connection drops. Does not retry the first failed join. |
| `pairingMethod` | `'link'` | Informational connection-metrics label; use `'qr'` for a scan. |
| `wire` | `true` | Request wire format 1; use JSON input if the server does not negotiate it. |
| `features` | `FEATURES` | Request optional protocol extensions; unknown names are ignored. Pass `[]` to retain the earlier contract. |
| `peer` | `true` | Offer WebRTC support when the constructor below exists. |
| `RTCPeerConnectionImpl` | `globalThis.RTCPeerConnection` | Peer implementation. |
| `app` | `null` | `{ platform, version }`; valid platforms are `ios`, `android`, `web`, `desktop`. Version is plain `major.minor.patch`. |
| `pathCheckIntervalMs` | `30000` | Slow path recheck while on relay/TURN and visible. Network, online and foreground events also trigger a check. |


## Connection and input methods


| Full signature | Return, defaults and errors |
| --- | --- |
| `connect(): Promise<WelcomeFrame>` | Open a new socket and authenticate. Eight-second timeout. Rejects on initial protocol/network failure. Resets input on welcome. Calling again replaces the socket. |
| `on(event, callback): () => boolean \| undefined` | Subscribe; returned function unsubscribes. No `off()` alias. |
| `emit(event, value): void` | Invoke local listeners synchronously. Does not send a message; callback errors propagate. |
| `send(frame): boolean` | Send JSON `{ v: 1, ...frame }` if ready and within the byte budget. Readout commands are validated and coalesced; full views are validated. True means sent or queued. Other backed-up sends return false. JSON serialization may throw. |
| `sendBinary(bytes): boolean` | Send bytes on the socket if ready; otherwise `false`. Does not negotiate or validate the bytes. |
| `input(input, force = false, { at = performance.now() } = {}): void` | Quantize and pace a complete state. With `input-time`, retain this touch time through coalescing and repeats. `at` must be finite nonnegative monotonic milliseconds; convert epoch-based event times first. Without agreement no timestamp is sent. `force` flushes immediately. Invalid array shapes can throw. |
| `reportMotion({ tilt, receiving }): boolean` | Validate and cache the motion state; send a changed state only with `motion-state`. Replay the cached state after each negotiated welcome. True means sent or retained for retry; false also covers an unchanged, unsupported or disconnected report. |
| `viewResult(id, status): boolean` | After drawing, report `shown`, `fallback` or `unsupported`, only with `view-result`. ID is 1–64 characters. Returns whether sent. |
| `neutralize(): void` | Player: send a forced neutral input. Host: clear only local `lastState`. |
| `event(event, payload = {}): boolean` | Send a player event. False leaves retry responsibility with the caller. Name must match `[a-z][a-z0-9_.-]{0,47}`; payload must be an object. Reserved Remote events validate locally; the server validates ordinary events. |
| `command(command, payload = {}): boolean` | Send or queue a host command through `send()`. The server enforces the role. |
| `ping(): void` | Probe current path if ready. Automatic probes already run. |
| `checkPath(): boolean` | Try a better direct route while the current path keeps working. False when unavailable, already checking, inside the two-second retry limit or using a working legacy peer. Does not reconnect or release input. |
| `setNetwork(network): void` | Store network, update negotiated connection reports, request a path check and send legacy status when the server advertises `status: 1`. Values: `wifi`, `cellular`, `ethernet`, `other`, `unknown`. An explicit `unknown` clears a mobile-data warning. |
| `reportSettings(rows): void` | Store and, when `settings: 1` is advertised, send controller-setting rows; repeat after reconnect. Rows are `{ id, title, value, options: [[value, title], ...], help? }`. Incoming `settings.set` must be handled by your UI. This does not grant desktop-control authority. |
| `pacingFor(path = this.inputPath, route = this.peer?.route): object` | Get current pacing policy; only `path: 'peer'` uses peer pacing. |
| `updateConnection(change): void` | Recompute and emit metrics using supplied metric fields; normally managed internally. |
| `close(): void` | Neutralize, stop retries/pacing/pings, close peer/socket, set `ready = false`. |


Useful properties: `ready`, `playerId`, `resume`, `lastState`, `metrics`, `endpoint`, `room`, `role`, `name`, `capabilities`, `app`, `network`, `route`, `tier`, `inputPath` (`socket` or `peer`), `wire` (negotiated boolean), `pairingCode` when provided by the endpoint. `socket` and `peer` are transport objects; do not rely on them for game state.

`features` is a Set of known extensions accepted in the last welcome, intersected with those requested. It is empty before connection and cleared when reconnecting. Use `session.features.has('surface-patch')` to inspect support; the methods already gate their outgoing frames. Custom UIs should request only extensions they implement.

After an established connection fails, the wait before each retry starts at 400 ms and grows by half, up to 5000 ms. Up to half of each wait is left out at random, so phones and games do not all come back in the same instant after a relay update. Refused credentials, revoked pairing, closed/full rooms, removed/moved seats, incompatible versions and refused approval stop retries. Close codes 4001, 4003, 4004, 4005 and 1009 also stop retries. Terminal failures report `disconnected`, or `moved` for codes 4001/4005. Start a new Session with a current invitation when appropriate; see [status codes](status-codes.md) for player guidance.

## Feedback methods

These require host authority. All return a boolean send result and throw on invalid feedback/catalog data before sending.


| Signature | Behavior |
| --- | --- |
| `registerFeedbackCatalog(entries): boolean` | Normalize against the session endpoint origin and send a catalog command. |
| `playFeedback(playerId, cue, options = {}): boolean` | Options: `id?`, `volume = 1`, `pattern?`. |
| `rumble(playerId, options): boolean` | Required `low`, `high`, `durationMs`; optional `id`. Unlike `RelayRoom.rumble`, no strength/duration defaults. |
| `stopFeedback(playerId, channel = 'all'): boolean` | `all`, `sound`, or `vibration`. |


See [feedback validation and budgets](sdk-feedback.md).

## Events and frames

A frame's `v` is 1. Except for welcome and internally handled ping/peer messages, incoming JSON is emitted both under its `type` and under `message`. Extra endpoint-specific fields are preserved. `Session` parses envelopes, not every payload schema.


| Event | Payload |
| --- | --- |
| `welcome` | `{ v, type: 'welcome', role, room, playerId?, resume?, pairingCode?, manifest?, tier?, wire?, peer?, connection?, status?, settings? }`. `peer` may contain `{ ice }`; `connection` may contain `{ route }`. Host welcomes omit player fields. |
| `approval` | `{ pairingCode? }` while waiting for the computer. Emitted for an approval frame or pending/approval_required/waiting_approval error. The join stays pending beyond its normal connection timeout. Display the code for matching; keep it out of logs and reports. |
| `state` | `{ v, type: 'state', room: { id, name, host?, players: [{ id, name, connected, ... }] }, game, tier, ... }`. Relay `room.host` is a boolean: false means the game host is absent while the phone can still reach the relay. Missing means unknown. Relay roster entries can also carry `app`, `network`, `link`. |
| `view` | `{ v, type: 'view', view }`, for this phone. |
| `surface-patch` | The validated **patch itself**, `{ surface, parts?, keys? }`; no v/type envelope. Emitted only after agreement. `message` receives the original frame with the clean patch. The UI owns applying it to the matching surface while keeping local input state. |
| `view-result` | Host: `{ v, type: 'view-result', playerId, id, status }`. |
| `status` | Host: `{ v, type: 'status', playerId, motion?, connection?, network? }`. Motion and connection reports require their negotiated features; see [connection reports](protocol.md#connection-reports-and-seat-lifecycle). |
| `feedback-catalog` | `{ v, type: 'feedback-catalog', entries }`. |
| `feedback` | `{ v, type: 'feedback', ...validatedFeedback }`. A peer feedback event does not also emit `message`. |
| `device-input` | Host: `{ v, type: 'device-input', playerId, name, input }`. Binary relay input instead arrives through `binary`. |
| `device-left` | Host: `{ v, type: 'device-left', playerId, reason?, reservedUntil? }`. With `seat-lifecycle`, `reason` is `reserved` or `removed`; the deadline is Unix milliseconds or null. |
| `player-event` | Host: `{ v, type: 'player-event', playerId, event, payload }`. |
| `update-required` | Player: `{ v, type: 'update-required', minimum, current, platform, game, url }`. Sent before refusal when an app must update. |
| `player-outdated` | Relay host: `{ v, type: 'player-outdated', name, app, minimum, url }`. |
| `signal` | Host signaling frame: `{ v, type: 'signal', playerId, link, data }`. Player signaling is handled internally. |
| `settings` | `{ v, type: 'settings', set: { [id]: value } }` from a supporting desktop host. |
| `error` | `{ v, type: 'error', code, message, ... }`, or reconnect failure `{ code?, message }`. |
| `disconnected` | `{ code, reason }`, the WebSocket close code and reason (empty string when absent). |
| `step` | `{ step: 'connecting' \| 'open' \| 'joined' \| 'retry', attempt, delayMs? }`. Attempt numbers start at 1; retry includes its planned delay. |
| `path-check` | `{ phase: 'checking' \| 'upgraded', route? }`. A route check preserves the seat and current input. |
| `connection`, `route` | Connection metrics below. `route` fires when the input path changes. |
| `binary` | `{ bytes: Uint8Array, path: 'socket' \| 'peer' }`, excluding handled ping/pong. |
| `message` | The unmodified dispatched JSON frame; no separate envelope. |


Other JSON types, such as `haptic` and `capability-request`, are forwarded under their type and `message`; the UI owns interpretation and permission handling. Welcome is emitted before `connect()` resolves. Register listeners before connecting.

## Connection metrics

See [Connection quality and reconnects](connection-quality.md) for path upgrades and per-player reports. `connection-info` reports `{ route, network, pingMs }` to a supporting host. `seat-lifecycle` adds `reason`/`reservedUntil` to `device-left` and reservation deadlines to roster entries. A path upgrade preserves held input; a real reconnect resets it. The diagnostic `path-check` event is `{ phase: 'checking' | 'upgraded', route? }`.

Peer offer/answer data exchanges `extensions: ['path-handoff']` independently of the relay feature list. A supporting or unknown candidate closes if its probe reply takes longer than 700 ms; the working route remains in use. First-link compatibility requires a received legacy answer without that extension. Supporting peers activate only after the old input stream drains. Cancelling a drain closes the candidate and replays queued input; active-peer failure also schedules a fresh check after the two-second retry limit. See the [peer contract](protocol.md#peer-handoff).

On an active-peer interruption, channel closure or send failure, the phone first sends the next fallback state to refresh the relay watchdog. It then sends the existing `bye` signal and an `sdk-path-return` player event for the current peer and any previous peer, repeats that same state, and sends the rest of the queue before refreshing the latest input. Retaining the previous link ID protects JSON replay when socket fallback reaches the game before candidate activation. A failed replay send keeps its frame and remaining queue on the socket; failed adoption never reports a peer upgrade. An updated game consumes the return event even if signaling is rate limited, retires its matching active link or pending candidate, and ignores late activation and input from that link. Older games still need an accepted `bye` or observed RTC closure for JSON fallback. Recovery uses a fresh peer check. See the [return ordering and compatibility limits](protocol.md#peer-handoff).

`{ state, route, label, transport, secure, peer, pairing, roundTripMs, pingLabel }`:

- `state`: `disconnected`, `connecting`, `connected`, `reconnecting`, `degraded` or `moved`. `degraded` means two ping intervals passed with nothing heard; see [Connection quality](connection-quality.md).
- `route`: `local`, `developer`, `peer`, `turn` or `relay`; labels are human-readable. Room per-player events instead use `lan`/`p2p` for the first two peer routes.
- `transport`: `WebSocket`, `Secure WebSocket` or `WebRTC`; `secure` is a boolean.
- `peer`: endpoint host including port, not a player's identity. `pairing`: the pairing-method string.
- `roundTripMs`: smoothed RTT or `null`; `pingLabel`: `—`, `<1 ms` or rounded milliseconds. No ping value promises total game latency.

## Pacing and limits

`PACING` is the exported policy table. All durations are milliseconds. Button edges go immediately; intervals apply to analog changes.


| Key | `minIntervalMs` | `repeatsMs` | `refreshMs` | `pingMs` | `settleMs` | `reliableEdges` |
| --- | --- | --- | --- | --- | --- | --- |
| `socket` | 16 | `[]` | 400 | 2000 | 50 | absent |
| `socketPro` | 8 | `[]` | 400 | 2000 | 40 | absent |
| `lan` | 8 | `[30]` | 400 | 2000 | 30 | absent |
| `p2p` | 8 | `[40]` | 400 | 2000 | 30 | absent |
| `turn` | 40 | `[]` | 450 | 4000 | absent; pacer uses 100 | true |
| `turnPro` | 8 | `[]` | 400 | 2000 | absent; pacer uses 100 | true |


`premium` selects `socketPro` on the socket and `turnPro` on a TURN peer route. Direct `lan`/`p2p` policies stay the same. See [one Pro player in a room](shipping.md#one-pro-player-in-a-room).

Release copies use the [wire policy](sdk-wire.md#inputpacer). Input is bounded to four axes and sixteen buttons. JSON client frames must fit 16,384 bytes, including event payloads. The client accepts incoming JSON text up to `MAX_FRAME_BYTES * 16` characters, but host-side view/state limits are smaller. There is no arbitrary media channel.

Readout commands merge by player before sending: at most 20 per second per player and 100 in total. The queue holds at most 32 players, retains each final patch during backpressure, and clears on reconnect or close. Full views and removal discard that player's pending readout patch. `send()` and `command()` return true when sent or queued, and false when disconnected or over budget. Invalid views and readout patches throw before transmission.

Socket and peer sends include the proposed message in a 256 KiB buffer limit. Normal traffic leaves 16 KiB for input, pongs and feedback stops. Other backed-up sends return false; readout patches retry when space returns.

## Custom phone example

This complete page takes a player invitation in the URL fragment: `custom.html#join=` followed by `encodeURIComponent(joinURL)`. The invitation already contains a player token. A query parameter would send it in the HTTP request URL. Read the fragment and remove it before connecting. If the custom UI is hosted on a different origin, include that exact origin in the room creator's `allowedOrigins` (or the direct host's `allowedOrigins`). Serve this page and the matching SDK files from your own HTTP(S) origin. The button sends held input; releasing, cancellation, blur and backgrounding clear it. Add your own visible status styling.

<!-- example: custom-phone -->
```html
<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Custom controller</title>
<p id="status">Connecting…</p><button id="fire" style="touch-action:none" disabled>Fire</button>
<script type="module">
import { Session } from '/sdk/src/client.mjs';
import { NEUTRAL } from '/sdk/src/controls.mjs';
const status = document.querySelector('#status');
const fire = document.querySelector('#fire');
const invite = new URLSearchParams(location.hash.slice(1)).get('join');
history.replaceState(null, '', location.pathname + location.search);
let session;
try {
  session = Session.fromQR(invite, { name: 'Pilot', peer: true, features: [] });
  session.on('connection', m => { status.textContent = m.state + ' · ' + m.pingLabel; });
  session.on('error', e => { status.textContent = e.message; });
  session.on('disconnected', () => { fire.disabled = true; });
  session.on('welcome', () => { fire.disabled = false; });
  session.on('view', ({ view }) => { document.title = view.title || 'Custom controller'; });
  const release = () => session.neutralize();
  fire.onpointerdown = e => {
    fire.setPointerCapture(e.pointerId);
    const input = NEUTRAL(); input.buttons[0] = 1; session.input(input);
  };
  fire.onpointerup = release; fire.onpointercancel = release;
  fire.onlostpointercapture = release;
  addEventListener('blur', release);
  document.addEventListener('visibilitychange', () => { if (document.hidden) release(); });
  addEventListener('pagehide', () => session.close());
  await session.connect();
} catch (error) { status.textContent = 'Could not join: ' + error.message; session?.close(); }
</script>
```

This UI supplies only a fire button and requests no optional extensions. It does not retain the invitation after scrubbing, so reload requires the link again. A full replacement controller must implement its advertised views and feedback, retain the latest resume ticket if it survives page reload, validate host requests, and ask for sensor permissions from a user gesture. Prefer the included controller when you need all built-in parts.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
