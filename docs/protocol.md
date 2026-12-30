# Wire protocol v1

See [release compatibility](compatibility.md) for old/new clients, update gates, unknown data and motion revisions.
The default transport is WebSocket with UTF-8 JSON messages. Each message has `v: 1` and a `type`. Client frames are bounded to 16,384 bytes. Server state has a separate bounded budget; do not assume an unlimited message channel.

## Contents

- [Join links](#join-links)
- [Authenticate before sending input](#authenticate-before-sending-input)
- [Input and events](#input-and-events)
- [Wire format 1: binary input](#wire-format-1-binary-input)
- [Peer links](#peer-links)
- [Public state and private views](#public-state-and-private-views)
- [Ping and reconnect](#ping-and-reconnect)
- [Errors and extensions](#errors-and-extensions)
- [Frame catalog](#frame-catalog)
- [Host-specific budgets](#host-specific-budgets)
- [Optional features](#optional-features)
- [Input time](#input-time)
- [Surface patches](#surface-patches)
- [Motion state and view results](#motion-state-and-view-results)
- [Remote views and events](#remote-views-and-events)
- [Status notices](#status-notices)
- [Connection reports and seat lifecycle](#connection-reports-and-seat-lifecycle)
- [Peer handoff](#peer-handoff)

## Join links

A join URL keeps its room credentials in the fragment:

```text
https://game.example/join#v=1&room=ABC123&token=PLAYER_TOKEN_FROM_THE_HOST
```

The actual token is a random URL-safe credential, not the placeholder above. The controller opens `/ws` on the same origin. An optional `path` fragment field selects another validated path on that same origin. Duplicate credential/path fields, unsafe schemes and cross-origin path tricks are rejected.

The fragment avoids putting credentials in ordinary HTTP request logs. It still needs to be treated as a credential: do not publish a live join link in permanent documentation.

A Controller+ computer's QR code may carry its address in the fragment instead, so that phones with the app open it in the app: `https://controller.plus/j#v=1&local=192.168.1.20:47123&room=…&token=…`. Such a link means exactly its local link, `http://192.168.1.20:47123/join#v=1&room=…&token=…`, and is checked and joined the same way ([parseJoinURL](sdk-protocol.md#join-urls-and-manifests)). `local` is read only on `https://controller.plus/j` links, and must be an IPv4 address or host name with a port. Games keep building ordinary join links.

## Authenticate before sending input

```json
{"v":1,"type":"hello","role":"player","room":"ABC123","token":"PLAYER_TOKEN_FROM_THE_HOST","name":"Player","capabilities":["input.touch","view.private"]}
```

The server replies with `welcome`, including the assigned player ID and a reconnect ticket. A host uses separate host authority. The showcase service also supports a separate spectator token; the developer-host adapter accepts game-host and player roles.

## Input and events

An input frame has a monotonically increasing `seq`. `axes` and `buttons` may be sent as deltas, but when present they contain the complete four- or sixteen-value array. Values must be finite and within range. Optional motion contains bounded acceleration, gyroscope and quaternion fields.

Use an `event` frame for game-specific actions such as a guess or vote:

```json
{"v":1,"type":"event","event":"vote","payload":{"target":"p2"}}
```

The game must check that the action is valid for that player and phase. Authentication does not make a player's claimed answer or vote result authoritative.

## Wire format 1: binary input

A client adds `"wire": 1` to its `hello`. When the other side answers `welcome` with `"wire": 1`, input, ping and pong may travel as small binary messages; everything else stays JSON. Binary messages never start with `{`, so a receiver can tell them apart on any channel. Numbers are little-endian.


| Frame | Bytes |
| --- | --- |
| Input | `1`, seq (uint16, wraps), flags, buttons (uint16, bit *i* = standard button *i* ≥ 0.5), then by flag: sticks (4 × int8, value × 127), analog triggers for buttons 6 and 7 (2 × uint8, value × 255), gyro and accel (3 × int16, value × 327), orientation (4 × int16, value × 32767) |
| Ping | `2`, id (uint16), the sender's smoothed round trip in ms (uint16, 65535 = unknown) |
| Pong | `3`, id (uint16) |
| Relayed input | `4`, player id length (uint8), player id (UTF-8), input frame — sent by a relay to a game that asked for wire format 1 |


Flags: 1 sticks, 2 analog triggers, 4 gyro, 8 accel, 16 orientation. After negotiating `input-time`, flag 32 adds a uint32 timestamp after all other optional fields. Every other bit must be zero. Without time, a buttons-only state is 6 bytes, with sticks 10, with analog triggers 12; time adds four bytes.

Every input frame carries the complete state, so a lost frame is healed by the next one. The receiver applies a frame when its sequence number is newer (serial-number arithmetic on 16 bits). A repeat of the newest frame refreshes liveness and can restore input after a synthetic stale release, emitting `recovered: true` without another timing sample. When the next consecutive sample after a safety release still holds buttons from the previous sample and presses no new buttons, it also carries `recovered: true`. When that sample also includes new presses, the host first emits a recovered state with only the continuing buttons, then the complete input without the flag. The two events share one time and update the input clock once. If a sequence number is missing, the host cannot tell whether the player released and pressed again, so it treats the newer sample as fresh. Binary sequences wrap from 65535 to 0.

Clients send input when it changes, coalesce analog movement, hold back one-step jitter, and refresh a held (non-neutral) state at least every 450 ms. RelayRoom releases held input after 1.2 s without refresh; the direct Node host uses one second. Both check on a 250 ms sweep. An unchanged neutral phone sends no recurring input.

## Peer links

When a game supports WebRTC it adds `"peer": ["webrtc"]` to its `hello`, and so does a phone. The relay then offers the phone a link in its `welcome` (or later, in a `peer` frame) with STUN servers only:

```json
{"v":1,"type":"peer","ice":[{"urls":["stun:stun.cloudflare.com:3478"]}]}
```

The phone always offers and the game always answers. Signaling travels through the existing connection as `{"type":"signal","link":"k3x9q2","data":{...}}` from the phone and as the host command `signal` with `{ playerId, link, data }` from the game. `data` is one of `{ description: { type, sdp }, extensions?: string[] }`, `{ candidate: { candidate, sdpMid, sdpMLineIndex } }` or `{ bye: true }`. The optional description extension list names peer capabilities, independently of relay hello/welcome features. A new `link` id starts a new peer connection; the same id continues it, for example through an ICE restart.

Both sides create two pre-negotiated data channels: id 0 `input` (unordered, no retransmits) for binary input, ping and pong, and id 1 `control` (reliable) for JSON feedback and reliable button changes on TURN routes. After handoff agreement, all input uses this ordered channel. Supporting peers verify and drain the input path before moving to a new link; see [peer handoff](#peer-handoff). Input returns to the original connection when a link is interrupted. Legacy peers keep their first-link behavior.

If no direct path is found, the phone sends `{"type":"ice"}` once. The service answers `{"type":"ice","relay":"own"|"cloudflare"|"none","iceServers":[...]}`: an empty list means "stay on the current route"; otherwise the phone retries with the TURN servers given. While on TURN, a phone reports its traffic with `{"type":"usage","turnBytes":N}` so the service can keep paid relays inside their budget.

## Public state and private views

`state` is explicitly public. `view` is sent to one player. The game host receives `device-input`, `device-left` and `player-event` from the developer adapter. Host-only commands can publish public state or choose a player's private view.

Gamepad views may carry `instruments: { rpm, shift, stall, lcd, attitude, charge }`. `lcd` is up to three printable ASCII strings of at most 20 characters each. `attitude` has finite degree values: `roll` −180…180 and `pitch` −90…90. Positive roll banks right; positive pitch raises the nose. `charge` maps up to four of the seven [big button](input-api.md#big-buttons-beside-the-pedals) ids to a level from 0 to 1. Null or missing values restore the local display. Older clients ignore these fields. See [gamepad instruments](input-api.md#gamepad-wheel-flight-and-remote).

The SDK's `instruments(playerId, patch)` merges into the saved private view and sends the existing `view` frame at most once every 50 ms per player. Null deletes a field. The final pending value is sent, and a reconnect receives the saved view. No new frame type is needed. A full view replaces all its previous instruments.

Keep secret roles, answers and code fragments in a separate server-side object. Serialize that separation explicitly instead of copying the entire game object into a broadcast.

A Controller+ relay may answer a phone's `hello` with `{"v":1,"type":"relay-moved","origin":"https://<other relay>"}` when the room lives on another relay. The phone reconnects once, with the same hello, to `wss://<that host>/relay/ws`, but only when `https://controller.plus/api/relays` lists that relay; otherwise it treats the answer as a relay that does not hold the room (close 4003). One move per connection attempt; a second one fails the same way.

## Ping and reconnect

Echo a `ping` message's `at` field in a `pong` frame (or a binary ping's id in a binary pong). Each side measures its own round trip; clocks do not need to agree.

A reconnect uses the previous resume ticket. On success the server rotates it and neutralizes the seat. The old socket loses authority. The relay closes a connection it has not heard from for about eight seconds with `4010` (Connection timed out) and keeps the seat for five minutes, so reconnect with the ticket. Tickets and desktop-control approval are different: reconnecting does not carry mouse/keyboard approval to a new connection.

## Errors and extensions

Errors include `unauthorized`, `invalid_resume`, `room_expired`, `room_full`, `invalid_axes`, `invalid_buttons`, `version_mismatch` and `rate_limited`. Explain the useful action to the player and stop retrying credentials that cannot recover.

The optional native 32-byte input codec is a negotiated extension, not a silent replacement for JSON. Other codecs belong in the codec registry. Native apps do not execute arbitrary downloaded protocol or UI code.

Ping `at` values are opaque numeric correlation IDs. Clients keep monotonic timing locally and compute the round trip from the echoed ID. They do not need to send device uptime or use synchronized clocks.

## Frame catalog

Fields below are the public integration contract. JSON frames include `v: 1` and `type`; optional endpoint fields may also be present. Keep unknown extensions out of game rules unless your adapter explicitly supports them.


| Direction/type | Payload after v/type |
| --- | --- |
| Phone → hello | `role: 'player', room, token, name?, capabilities?, resume?, features?, wire?: 1, peer?: ['webrtc'], app?: { platform, version }, network?`. |
| Engine → hello | `role: 'host', room, token, features?, wire?: 1, peer?: ['webrtc']`; host token is separate from player invitation. |
| Server → approval | Optional `{ pairingCode? }` while the computer decides. Pending approval errors have the same effect; the join remains open. A short display code is for matching with the computer, not a credential or a log field. |
| Server → welcome | `role, room, playerId?, resume?, manifest?, tier?, features?, wire?, peer?, connection?, status?, settings?, pairingCode?`. Register listeners before joining; host welcome omits player fields. |
| Server → state | `room: { id, name, host?, players: [{ id, name, connected, ... }] }, game, tier`. Optional boolean `room.host` reports game-host presence independently of the phone's relay connection. False means absent; true means present; missing means unknown. Relay entries can add app/network/link metadata. |
| Server → view | `view: { kind, ... }`, only to its intended phone. |
| Phone → input | `seq, axes?, buttons?, motion?, at?`; JSON deltas with complete arrays for any present field. `at` needs `input-time`. |
| Phone → event | `event, payload`; game-specific object. |
| Server → device-input | `playerId, name, input`, plus negotiated `time?` on a direct host or `at?`, `seq?`, `wire?` on a relay. A stale-state recovery can add `recovered: true`. |
| Server → device-left | `playerId`; with `seat-lifecycle`, also `reason: 'reserved' \| 'removed'` and `reservedUntil`. |
| Server → player-event | `playerId, event, payload`. |
| Host → command | `command, payload`; view payload `{ playerId, view }`, state payload `{ state }`, remove payload `{ playerId }`. |
| Host → readout command | `command: 'instruments', payload: { playerId, patch }`; bounded gamepad readouts. |
| Host → feedback command | `command: 'feedback', payload: { playerId, mode, ... }`; see [feedback requests](sdk-feedback.md#feedback-requests). |
| Host → catalog command | `command: 'feedback-catalog', payload: { entries }`. |
| Server → feedback | `mode, ...`, without needing a target playerId on that phone. |
| Server → feedback-catalog | `entries`. |
| Either → ping/pong | `at`, echoed for correlation; no shared clock required. |
| Phone → status | `network`, only after welcome advertises `status: 1`. |
| Phone → status with motion | `motion: { tilt, receiving }`, only with `motion-state`. |
| Phone → status with connection | `connection: { route, network, pingMs }`, only with `connection-info`. |
| Phone → view-result | `id, status: 'shown' \| 'fallback' \| 'unsupported'`, only with `view-result`. |
| Server → surface-patch | `patch: { surface, parts?, keys? }`, only with `surface-patch`. |
| Host → surface-patch command | `command: 'surface-patch', payload: { playerId, patch }`, only with `surface-patch`. |
| Server → status | Host notification `{ playerId, motion }`, only with `motion-state`. |
| Server → status with connection | Host notification `{ playerId, connection: { state, route, network, pingMs } }`, only with `connection-info`. |
| Server → view-result | Host notification `{ playerId, id, status }`, only with `view-result`. |
| Server → error | `code, message`, with endpoint-specific extra fields for some errors. |
| Server → player-outdated | Host notification `{ name, app, minimum, url }`; no seat ID because the app was refused. |


`Session` handles peer signaling, path changes and pings internally. See [client event payloads](sdk-client.md#events-and-frames) for exactly which frames reach listeners, and [protocol validators](sdk-protocol.md) for full signatures. No arbitrary event grants desktop-control authority.

## Host-specific budgets


| Limit | Relay room | Direct Node host |
| --- | --- | --- |
| Player seats | Default 8; service clamps requested integers to 1–16 | Default 16; adapter uses supplied maxPlayers without clamping |
| Private view | 14,000 UTF-8 bytes | 14,000 UTF-8 bytes |
| Public state | 14,000 UTF-8 bytes | 180,000 UTF-8 bytes |
| Client frame | 16,384 bytes | 16,384 bytes |
| Client message rate | A phone 180 per second. A game 600 per second, then its messages wait | 180 per second per connection |
| Bytes per connection | 512 KB per second sustained, 1 MB burst | Not limited |
| All connections of one network address | 3,600 messages and 4 MB per second together, including what its games send to their phones | Not limited |
| Full views and readouts | At most 20 per second per phone, always the newest | Readouts and patches at most 20 per second per phone |
| Frame structure | At most 32 levels of nesting and 4,096 objects and arrays | Not limited |
| Public state rate | Latest state at most 20 times per second per room; earlier ones are dropped | Not limited |
| Game connections per room | 4 | Not limited |
| Per network address | 256 connections on controller.plus, 128 on a regional relay, 24 open rooms and 30 new rooms in ten minutes (IPv6 by /64) | Not limited |
| Room lifetime | Six hours; ends 5 minutes after the last connection (30 while a dropped phone's seat is kept), or at once when the game sends `end` (`RelayRoom.close()`) | The host process's life, six hours at most |
| Seat reservation | Five minutes | Five minutes |
| Stale held input | 1.2 seconds plus sweep | One second plus sweep |


On the relay, a frame that is too deeply nested or holds too many objects is refused with `frame_too_complex` (a phone's connection closes; a game keeps its connection and receives the error). A phone that sends more than its budget is closed with code 4008. A game stays connected: its messages wait, and it receives `rate_limited` at most once a minute. When a network has used up its shared budget, only its busiest connections slow down, and every press and release still arrives ([send only what changed](shipping.md#send-only-what-changed)). A room over its address's limits is refused with `room_limit` or `rate_limited` (HTTP 429, with `Retry-After: 60`). The frame and rate limits only bind abusive traffic: the largest frame in the bundled games holds 724 objects, 13 levels deep. The room limits can bind while you develop, because every page reload opens a room: end rooms with `RelayRoom.close()`.

### Room API on the relay

`POST https://controller.plus/relay/api/rooms` with a JSON body opens a room; this is what `createRoom` does, and an engine or server can call it directly. Every relay in [the list](https://controller.plus/api/relays) takes the same request at its own address; `createRoom` and the engine packages use the one that answers fastest. The body is `{ "game": { "id": "my-game", "name": "My Game", "requires"?: {...} }, "maxPlayers"?: 1-16, "allowedOrigins"?: ["https://my.site"], "page"?: "https://my.site/my-game/" }`: `id` is 1-48 lowercase letters, digits or dashes; `name` at most 80 characters; up to eight exact origins whose pages may connect as the game (a browser page that creates the room is added on its own); `page` is the public https page the game runs on, on the site that sends the request, without a query or fragment (`createRoom` fills it in; [what we keep about your game](shipping.md#who-runs-what)). A `201` answers `{ room, endpoint, hostToken, joinURL, joinCode, qrSVG, tier, expires }`:

| Field | Meaning |
| --- | --- |
| `room` | The room's id on the relay. |
| `endpoint` | The WebSocket the game connects to (`wss://controller.plus/relay/ws`). |
| `hostToken` | The game's credential for this room. Keep it on the game's side; never in a link or a log. |
| `joinURL`, `joinCode`, `qrSVG` | What players use: the link, the six characters typed under ENTER CODE (or `null`), and the link as an SVG QR. |
| `tier` | `standard` (free) or `premium` (a Pro player is in the room). |
| `expires` | ISO time the room ends at the latest. |

The game then connects to `endpoint` and sends `{"v":1,"type":"hello","role":"host","room":<room>,"token":<hostToken>}`, and receives `welcome` and the room's `state` as described above. Until the game sends a phone its own view, the relay shows that phone a plain gamepad titled with the game's name. Refusals are JSON `{ error, message }`: `400 invalid_game`, `400 invalid_game_origins`, `403 reserved_game`, `413 request_too_large`, `415 json_required`, `429 room_limit` or `rate_limited`, `503 service_unavailable`. To end the room, the game sends the command `end`.

### Errors before a close

A refused or ended connection gets an `error` frame before the relay closes the socket, so a client knows to stop retrying. `room_expired` means the room has ended or was never there: open a new room. `invalid_hello` means the hello was malformed, and `origin_denied` that the page's site may not join this room. These close codes are final as well: `4003` (unknown or ended session, removed, refused) and `4008` (over the connection's limits); do not reconnect after them.

Use the stricter budget when supporting both host types. JSON host commands include envelope overhead. See [wire codecs](sdk-wire.md) for exact binary sizes and serial-number handling.

## Optional features

The phone or game lists feature names in `hello.features`. The endpoint returns the supported intersection in `welcome.features`. The names are `input-time`, `surface-patch`, `motion-state`, `view-result`, `connection-info`, `seat-lifecycle`, `surface-quick`, `surface-keyboard-live` and `surface-icons-2` (the shortcut icons in [Surfaces](sdk-surface.md)). Unknown names are ignored. Missing/empty lists agree to no extensions; the welcome omits `features` in that case. `wire: 1` remains a separate negotiation. Reconnect negotiates again.

```json
{"v":1,"type":"hello","role":"player","room":"ABC123","token":"PLAYER_TOKEN_FROM_THE_HOST","wire":1,"features":["input-time","surface-patch","motion-state","view-result","connection-info","seat-lifecycle"]}
```

Never send a new frame or timing flag without the recipient's agreement. A new relay strips timing from binary input sent to an older game and leaves diagnostic frames out of that game's stream. When an older game already offers WebRTC, the relay leaves `input-time` out of the phone's welcome so the direct link keeps its original format. If that older game arrives after a timed phone, the phone stays on the relay. Hosts update older phones with existing full `view` frames instead of surface patches. A new RelayRoom also uses full views when connected to an older relay.

## Input time

With `input-time`, JSON input adds `at`, the phone's monotonic milliseconds, finite and nonnegative. Binary flag 32 adds `floor(at) modulo 2^32`, little-endian uint32, **after orientation**. Sequence, button bits and every earlier field keep their positions. `decodeInput(bytes, { timing: true })` returns `{ seq, input, at? }`; without `timing: true`, flag 32 is rejected. `encodeInput(input, seq, { at })` adds it. A repeated sequence keeps its original timestamp and refreshes liveness. A full JSON refresh also restores a control after a synthetic stale release; the recovery event uses receipt time and does not add a clock sample. Ordinary repeats do not emit another input callback.

The relay forwards the source stamp unchanged. Binary stays in the existing kind-4 envelope. JSON `device-input` gains `at` and `seq` for a game accepting timing; binary-to-JSON conversion also adds `wire: 1` to identify the wrapping uint16 sequence. The relay does not convert phone time into its own process clock. Direct ControllerHost engine sockets instead receive the host's converted `time`, when they accepted timing.

Both game APIs emit `input` with `time` in the game's `performance.now()` clock. Untimed inputs, local gamepads and synthetic neutral releases use their arrival time. `clock(playerId)` returns `null` before any timed input, then `{ offsetMs, jitterMs, samples }`. The estimator unwraps uint32 time, keeps up to 128 fresh-sequence samples from the last ten seconds, and chooses the smallest `arrival - source` as `offsetMs`. `jitterMs` is the 90th-percentile difference above that minimum; `samples` counts retained samples. Converted time is at most arrival time. A backward source clock or a discontinuity over one second restarts the estimate; seat resume and host reconnection restart it too. Offset after binary wrap refers to the unwrapped source clock.

This one-way estimate includes the fastest observed delivery delay. It cannot separate that delay from clock offset. Calibrate against the game's beat; see [rhythm timing](recipes.md#rhythm-timing-and-calibration). Treat phone stamps as untrusted player input and bound the scoring window in your game.

## Surface patches

```json
{"v":1,"type":"surface-patch","patch":{"surface":"round-4","parts":{"score":{"text":"Perfect"}},"keys":{"hit":{"badge":"100","badgeTone":"good"}}}}
```

`surface` matches the current `view.surface.id` (1–60 characters). `parts` addresses LCD part IDs and allows `title` (up to 80 characters), `text` (512), `sub` (256), `meter` and `flash`. Meter and flash replace their entire field and use the full-view defaults; their strict bounds are in [Custom controllers](custom-controllers.md#lcd). `keys` addresses key IDs and allows `label` (96), `badge` (12), `badgeTone` (`normal`, `alert` or `good`), `selected`/`disabled` (booleans) and `color` (`#RRGGBB` or `#RRGGBBAA`). IDs are 1–40 characters; use unique IDs. `null` deletes a field, restoring its default; use `badgeTone: null` or `normal` for the normal tone. Omitted fields stay unchanged. No layout, event, button mapping or input state may change. At most 160 targets and 14,000 UTF-8 bytes are accepted. Unknown fields, unknown/ambiguous target IDs and invalid values fail atomically. Reserved object keys `__proto__`, `constructor` and `prototype` cannot be patch IDs.

Hosts prepare bounded outgoing packets before committing the saved view, coalesce each player's changed fields, and send at most one packet per 50 ms. If the union exceeds 14,000 bytes, several packets drain at that cadence; the final values are retained. A full view cancels pending patches. Phones apply a patch only to its matching surface, preserving typed text, drawings and held keys. A resumed seat gets the latest merged full view. The view must still fit its 14,000-byte budget.

## Motion state and view results

Any private view may carry optional `feedback: ['rumble', 'sound']` metadata, listing only the outputs that game uses. Either entry may be omitted. It needs no feature negotiation; older controllers ignore it. A supporting phone warns briefly on its LCD at the start if a listed output is off, once per game and channel. A first cue also triggers the warning when the hint is absent. This metadata does not change feedback delivery, permissions or saved preferences. Hosts preserve it when converting a view to a surface or a legacy fallback. See [Sounds, haptics and rumble](feedback.md).

With `motion-state`, a phone sends `status` with `motion: { tilt, receiving }` when it changes. `tilt` is `on`, `off`, `needs-permission`, `denied` or `unavailable`; `receiving` is a boolean indicating arriving sensor samples. This is separate from the vectors in input. Hosts keep `players.get(id).motion` and emit `status` with `{ playerId, motion }`. A resume clears the old report and Session resends its cached state after negotiation. Network status still uses the separate `status: 1` welcome field.

A private view may have a top-level `id` of 1–64 characters, distinct from its surface ID. With `view-result`, the phone sends `{ v: 1, type: 'view-result', id, status }` after drawing: `shown` for the requested view, `fallback` for its `legacy`, `unsupported` if neither could be drawn. Hosts emit `{ playerId, id, status }`. These are phone-reported diagnostics, as with feedback receipts; they are not acknowledgments needed for game rules. Surface views retain their `legacy` for phones accepting view results so the phone can report its own fallback choice.

## Remote views and events

A private view uses `{ kind: 'remote', buttons: [{ id: 'face.south', label: 'Swing' }, { id: 'face.east', label: 'Lob' }], stick: false }`. `buttons` is one or two entries in that positional order; labels are nonblank, at most 12 UTF-16 code units, without control characters. `stick` is boolean. Optional `hand` is `'left'` or `'right'`; saved Hand/Buttons/Stick settings win over suggestions. On a gamepad view, `modes: ['remote', 'gamepad']` selects Remote when that title/list first arrives, then preserves the player's supported choice. `motion: 'remote'` also supplies a MENU suggestion. Existing wire input stays unchanged. A/B are buttons 0/1; stick is axes 0/1; pointer is axes 2/3 (right/down positive).

Remote motion uses device x right, y toward the portrait phone's top, z out of the glass. `gyro` is rad/s; `accel` is gravity-free g (m/s² divided by 9.80665); `orientation` is a unit device-to-world xyzw quaternion with Z up and yaw zero at CENTER. Older adapters' units do not change. See [Remote algorithm 1](remote.md#algorithm-1) for exact conversion, pointer filters, gesture numbers and portable test vectors. Missing permission or readings omit motion, rather than fabricating samples.

### Motion meaning

Phones from 1.11 and the SDK browser report top-level `hello.motionRevision: 1`; absent means the legacy revision 1. This is independent of `wire: 1`. See [motion revisions and rollout](compatibility.md#motion-revision-1) before changing units or reference frames.

Reserved player events are validated before delivery by ControllerHost and RelayRoom:


| Event | Payload |
| --- | --- |
| `controller-leave` | `{}`. The browser player deliberately chose Disconnect from a game. Best effort. Only the authenticated sender’s own seat is affected if the game [opts in](sdk-relay-host.md#let-a-player-give-up-a-seat). |
| `controller-mode` | `{ mode, hand? }`: mode gamepad/remote/wheel/flight. Optional hand left/right is accepted only in Remote mode; omitted means right. |
| `swing` | `{ power, speed, dir, hand, t }`: power 0…1, speed 0…200 rad/s, dir forehand/backhand/overhead/underhand, hand left/right. |
| `flick` | `{ power, dir, t }`: power 0…1, dir forward/up/down. |
| `remote-center` | `{ t }`. |


The browser controller sends `controller-mode` after joining/rejoining, when the selected mode changes, and when the Remote Hand setting changes. It includes `hand` only in Remote mode. The standard game binding calls `setMode(playerId, mode, {hand})`, defaulting an omitted Remote hand to right. `invalid_controller_mode` rejects an invalid mode, hand or unknown payload field.

Gesture fields are all required; unknown payload fields fail. `t` is finite nonnegative monotonic milliseconds, at most Number.MAX_SAFE_INTEGER, in the phone's input-time clock. Gestures are sent immediately after detection and retain the peak timestamp. Hosts forward t unchanged; use the game clock/phase to validate scoring. Custom event names retain their existing object-payload behavior. `invalid_remote_event` rejects a bad gesture; `invalid_remote_view` rejects a bad view. No new wire flags or feature negotiation is needed for these ordinary views/events; older clients can ignore unsupported view kinds. Supply a gamepad alternative for an older controller.

## Status notices

Any view may include `notice: { code: 'D1', text: 'Allow keys on the computer.', level: 'warning' }`. Code matches `^[A-Z][0-9]{1,2}$`, text is nonblank and at most 160 UTF-16 code units without control characters, and level is info/warning/error. Unknown extra notice fields are ignored. Invalid notices fail with `invalid_notice` before saving a view. The notice survives waiting/choices conversion and legacy view fallback. A phone shows the supplied text with its code and records it in Connection details; omission in the next full view clears it. Unknown codes are shown as supplied. See [the status catalog and report options](status-codes.md).

## Connection reports and seat lifecycle

`connection-info` and `seat-lifecycle` are additional optional feature names in `hello.features` / `welcome.features`. Unknown names remain ignored. They do not change binary input flags or protocol version. Do not send socket connection reports until `connection-info` is accepted. Hosts send diagnostic reports only to engines that accepted it.

A phone sends this on its authenticated socket, at most once every two seconds, retaining the last changed value in a burst:

```json
{"v":1,"type":"status","connection":{"route":"peer","network":"wifi","pingMs":14}}
```

`route` is `local`, `peer`, `turn`, `relay`, `developer` or `unknown`. `network` uses `NETWORKS`; `pingMs` is an integer from 0 to 65534, or `null`. Omitted route/network fields become `unknown`; omitted ping becomes `null`. The host ignores extra report fields. It derives connection state from the authenticated seat, never from a phone's claimed state. The report contains no address, radio identifier or clock timestamp. RTT on the relay socket reaches the relay endpoint; RTT on a peer link reaches the game.

The host keeps each player's latest report. To accepting engines it sends `{ type: 'status', playerId, connection: { state, route, network, pingMs } }`, and includes `connection` in roster entries. `state` is `connected` or `reconnecting`. Reports are coalesced per player to one changed snapshot per two seconds; the trailing snapshot must be sent even if no later frame arrives. Seat transitions are immediate and cancel pending stale reports. An absent field is unknown; no report is required for normal input to work. Legacy `status.network` and `status: 1` still work independently.

With `seat-lifecycle`, roster entries add `reservedUntil`: `null` while connected, otherwise the host's Unix-millisecond deadline. A temporary disconnect sends:

```json
{"v":1,"type":"device-left","playerId":"p1","reason":"reserved","reservedUntil":1794000300000}
```

Explicit removal uses `reason: 'removed', reservedUntil: null`. Expired or removed seats disappear from the next roster. Resume keeps the same player ID, rotates the ticket, neutralizes old input and starts a new input sequence generation. Hosts should send a new `link` generation on each phone socket replacement. Unextended engines continue receiving the original `{ type: 'device-left', playerId }` and roster shape. An older relay's missing deadline stays unknown; the client must not invent an authoritative expiry.

### Peer handoff

A phone probes a new peer connection in parallel with the current input route, using a fresh signaling `link` ID and the existing negotiated channels. The host retains its active link and at most one candidate. A candidate never replaces a working link merely because its offer arrived.

Supporting phone and game descriptions include `extensions: ['path-handoff']` alongside `description` in signaling `data`. This list travels end to end in the existing offer/answer envelope; it is not a relay hello/welcome feature. Unknown names are ignored. A description may contain up to 16 extension strings of at most 48 characters, within the existing 6,000-character signal budget. A successfully applied legacy answer with an empty or omitted extension list completes negotiation without handoff support. Until an answer is applied, support is unknown.

On the candidate's reliable control channel, the phone sends `{ type: 'path-probe' }`; a supporting host answers `{ type: 'path-ready' }`. A timely response also establishes support with games predating the description list. A supporting or unknown host that does not reply within 700 ms loses only its candidate: the phone keeps the working path and can check again later. A timeout never downgrades agreed support to legacy behavior. A candidate must also have open channels and a known selected ICE route. Local/direct paths take priority over server paths. TURN only replaces a working relay socket when its measured probe is more than 5 ms faster. Equal or worse candidates are closed; the old path remains authoritative.

After agreement, peer input uses binary wire-format-1 full states on the reliable, ordered control channel. Putting analog and button states on the same channel prevents a later analog state from overtaking a short press. Sequence numbers and input timestamps remain unchanged. Legacy peers keep their existing input channel behavior.

To switch, the phone flushes a full state on the old reliable path, queues later states, then sends `{ type: 'path-drain', link: '<candidate-id>' }` on the old control channel. When the old path is the socket, it sends the ordinary player event `sdk-path-drain` with `{ link: '<candidate-id>' }` instead. An older relay can forward that event unchanged. RelayRoom consumes it internally, without delivering it to game rules.

Once the marker is processed, the host answers `{ type: 'path-drained' }` on the candidate. The phone sends `{ type: 'path-active' }` on that channel, drains queued input there in order, closes the old link locally, then refreshes the held state. Sending `path-active` does not confirm that the game has processed it. The phone retains the previous link ID because socket fallback can arrive before activation or remote RTC closure. A later completed peer drain confirms that its old stream was active, so the phone only needs the current and immediately previous IDs. The host promotes a handoff candidate only on `path-active` after processing its drain marker; premature input and activation do not promote it or advance input history. One input sequence tracker spans all paths. No hello, resume, seat generation or neutral input is introduced by this handoff.

A drain times out after one second; up to 256 queued frames replay on the current usable path and the candidate closes. Every drain cancellation closes its candidate. If a send fails during promotion or cancellation replay, the failed frame and every remaining queued state move to the socket in order, before any latest-state refresh. A failed adoption cannot restore peer routing or report an upgrade. If the active peer fails during a drain, the phone returns to the socket, replays queued states there, closes the candidate and schedules a fresh check after the two-second retry limit. Late acknowledgements for the cancelled link are ignored. A failed or rejected candidate leaves the working path untouched.

Returning from a peer starts with the first real fallback input on the socket. The phone then sends the existing signal `{ link: '<id>', data: { bye: true } }` and ordinary player event `sdk-path-return` with `{ link: '<id>' }` for the current peer and, if present, the previous peer, in that order. Only after both retirement pairs does it send an identical copy of the first input. This covers a game that still owns the previous peer when promotion fails. Remaining queued input follows before the latest-state refresh. The first copy updates the relay watchdog while the game still protects its peer, so an old socket snapshot cannot expire between retirement and replay. Both copies keep the same state, sequence and touch time. Binary sequence tracking and timed JSON suppress duplicates.

RelayRoom consumes `sdk-path-return` internally and retires that authenticated player's matching active link or pending candidate. Retiring a candidate clears its activation timer; later activation and input from the retired link are ignored. Other link IDs and other seats are preserved. This event is forwarded independently of SDP/ICE and cancellation signaling allowances, so a refused or lost `bye` does not discard JSON fallback. No new relay feature or frame type is required; the relay must preserve input/event order and forward ordinary player events. The same return sequence covers interruptions, channel closure and send failures, including failures during replay. Healthy peer input remains protected from relay JSON, and the game's local stale-input timeout stays in force.

An older game ignores the return checkpoint and still needs an accepted `bye` or observed RTC closure before it accepts JSON fallback. If its relay refuses `bye` while RTC still appears healthy, that older combination cannot guarantee JSON replay. An older phone does not prime the relay watchdog or send the return checkpoint. Full fallback guarantees require both updated endpoints; first-link and accepted-`bye` compatibility remain available. Retired peers do not resume; recovery uses a fresh check.

A host candidate has seven seconds to activate after its channels first open. It closes at that deadline even if the phone's cancellation signal is lost. Closing either required data channel also retires the link. Promotion, replacement, cancellation, player removal and room shutdown clear the candidate's activation timer.

The host accepts an older phone's first peer input without a handshake. After receiving a legacy answer without `path-handoff`, a phone can adopt its first peer after the 700 ms compatibility wait, but does not replace a working legacy peer with a speculative new offer. The ordered handoff guarantee requires supporting peers.

After `path-ready` agreement, the active peer may also send `{ type: 'connection-info', connection: { route, network, pingMs } }` on its control channel at the same reporting cadence. This gives the game peer metrics through an older signaling relay. Socket reports and exact reservation deadlines still need relay support.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)


### Remote ready-pose fields

A `kind: "remote"` view can add `centre: {prompt: string}` and `autoCentre: boolean`.
The prompt is nonempty printable text, at most 48 UTF-16 code units. It appears on the
phone's LCD while not centred, with connection/feedback notices taking priority.
`autoCentre` defaults to false and applies only while that Remote view is active.
These are optional view metadata; older clients ignore them. The input wire format
and `remote-center` event are unchanged. Bundled game bindings derive `input.centre`
locally from motion using the [shared ready-pose definition](remote.md#the-ready-pose).
