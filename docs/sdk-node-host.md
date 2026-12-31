# node-host reference

Accept phones on your own Node 22+ HTTP(S) server. Import `ControllerHost` and `serveControllerAssets` from `@controller-plus/sdk/node-host`. No Controller+ service is required on this route.

## Contents

- [Constructor](#constructor)
- [Credentials and presentation](#credentials-and-presentation)
- [Events](#events)
- [Feedback and phone output](#feedback-and-phone-output)
- [Browser assets](#browser-assets)
- [Low-level adapter hooks](#low-level-adapter-hooks)
- [Limits and failures](#limits-and-failures)
- [Complete server](#complete-server)

## Constructor

`new ControllerHost({ server, origin, game = { id: 'custom-game', name: 'Your game', controls: {} }, path = '/ws', allowedOrigins = [], maxPlayers = 16, now = Date.now, features = FEATURES } = {})`


| Parameter | Meaning |
| --- | --- |
| `server` | Existing Node HTTP/HTTPS server. The host adds an upgrade handler; it does not call `listen()`. A WebSocket request for another path gets a 404 answer, unless your server has a second upgrade handler, which then receives it. |
| `origin` | Phone-reachable HTTP(S) origin including port. Constructor throws if missing or not HTTP(S). `localhost` on a phone means the phone. |
| `game` | `{ id, name, controls, privateView? }`; used in roster/manifest/default view. |
| `path` | WebSocket path handled by this host. Use a valid join-link path; credentials and welcome manifests advertise the same path. |
| `allowedOrigins` | Additional exact browser origins; the host's own origin is always allowed. Clients without an Origin header can connect with valid credentials. |
| `maxPlayers` | Maximum allocated seats, including disconnected reservations. Default 16; this adapter does not clamp it. |
| `now` | Millisecond clock function for deadlines; normally leave as `Date.now`. |
| `features` | Optional extension allowlist, default `FEATURES`. Use `[]` to simulate an earlier host. Input event time always uses `performance.now()`, independently of the deadline clock. |


One instance owns one room. Properties include `room`, `origin`, `path`, `game`, `maxPlayers`, `expires` (epoch milliseconds, six hours after creation), `players` (Map), `defaultView`, `publicState`, and `server`. Treat tokens, socket collections and mutable player records as host-only data.

## Credentials and presentation


| Full signature | Return and behavior |
| --- | --- |
| `credentials()` | `{ room, hostToken, joinURL, endpoint, manifest }`. Host token grants game authority; show only the player `joinURL` to guests. |
| `qrSVG(): Promise<string>` | Current invitation as 320-pixel SVG, margin 2, error correction M. |
| `qrPNG(): Promise<Buffer>` | Same invitation as PNG bytes. QR library errors reject. |
| `qrText({ small = false } = {}): Promise<string>` | Current invitation as Unicode block characters and a trailing newline, with no ANSI escapes. `small: true` packs two QR rows into each terminal line. Use a monospace terminal and keep the quiet border visible. |
| `clock(playerId): { offsetMs, jitterMs, samples } \| null` | The player's current one-way clock estimate, or null before timed input. Resets on seat resume. See [input time](protocol.md#input-time). |
| `patchSurface(playerId, patch): boolean` | Validate display updates and merge into the saved surface. False for an unknown seat, another view kind or another surface ID. Coalesces to one send per 50 ms and retains the final update. Unknown/ambiguous targets or invalid fields throw; a merged view over budget throws before changing the saved view. Older phones receive full views. |
| `setView(playerId, view): boolean` | `false` if no seat. Choose `viewFor` fallback, JSON-copy and store/send the view; `true` even for a reserved offline seat. Invalid surfaces throw `invalid_view` with a field `path` before storage or sending. An unchanged surface already sent to this phone is kept in place, preserving a held reveal. A changed view or receipt ID is sent. Views over 14,000 bytes and serialization errors also throw. |
| `instruments(playerId, patch): boolean` | Update the player's game readouts (`lcd`, `attitude`, `rpm`, `shift`, `stall`, `charge`; `null` deletes a field) in the saved gamepad view and send it at most 20 times a second (the last value always arrives; a reconnect gets the latest). `false` for an unknown seat or a non-gamepad view. Invalid patches throw. A full `setView` replaces all readouts: it validates the instruments supplied in the new view, keeps the valid fields and removes omitted ones. See [game readouts](input-api.md#gamepad-wheel-flight-and-remote). |
| `setDefaultView(view): void` | Clone the new default and apply it to current seats. New seats receive this default. Prefer a gamepad/waiting default and send custom surfaces from `join`, for new and resumed phones. On resume, send the current game view or keep the saved one; do not overwrite it with a lobby default. New-seat defaults are not individually converted through `viewFor`. |
| `publish(state): void` | Clone and broadcast JSON public state, at most 180,000 bytes. Throws for oversize or unserializable data. Do not use `undefined`. |
| `state(): object` | `{ type: 'state', room: { id, name, players: [{ id, name, connected, connection, reservedUntil }] }, game: publicState, tier: 'developer' }`. No `v` until transmitted; engine diagnostics are gated by negotiated features. |
| `broadcast(): void` | Send `state()` to all authenticated sockets. |
| `remove(playerId): void` | Release input, invalidate resume, close/delete seat, emit `removed`, rotate the join token (emits `invitation`) and broadcast. Show the new QR from the `invitation` event. Unknown IDs do nothing. |
| `rotateInvitation(): string` | A new join link now (returns it and emits `invitation`). Links already shared stop admitting phones; seated players keep their seats. |
| `close(): Promise<void>` | Release input, terminate sockets, remove the upgrade handler and close WebSocketServer. Does not close your HTTP server. |


For an ordinary 80 × 24 terminal, start with `qrText({ small: true })`. One short loopback invitation measured 41 columns × 21 lines in compact form and 82 × 41 in the default form. These are examples, not fixed dimensions: longer origins and paths make larger codes. Measure the returned lines before placing a QR beside game output, keep every border cell visible, and enlarge the terminal if needed.

Names are stripped of control/format characters and truncated to 24 characters after protocol validation. Seats have stable IDs such as `p1`. A reconnect rotates the resume ticket, resets input/sequence numbers and keeps the same seat. Offline reservations last five minutes.

## Events

`players.get(id).connection` is `{ state, route, network, pingMs }`; `reservedUntil` is the host's Unix-millisecond deadline, or `null` while connected. `player-connection` emits `{ playerId, connection }` at most once every two seconds per player, with immediate seat transitions. `disconnect` emits `{ playerId, name, reservedUntil }` only for a reserved absence. Use it to pause; use `removed` to delete. The existing `leave` and `disconnected` events remain unchanged. See [Connection quality and reconnects](connection-quality.md).

`players.get(id).capabilities` is what the phone said it can do when it joined. `hasVolumeKeys(player)` from `@controller-plus/sdk` reads it and tells whether your game can use the phone's [volume buttons](input-api.md#volume-buttons).

`ControllerHost` extends Node `EventEmitter`. `on(event, callback)` returns the host. Use `off(event, callback)` or `once(event, callback)` as normal.


| Event | Exact payload |
| --- | --- |
| `join` | `{ playerId, name, capabilities, app, resumed }`, where `app` is `{ platform, version }` or `null` and `resumed` is `true` when the phone came back to its kept seat. Fires once the phone is seated (welcome, view and sound catalog sent), so `setView`, `playFeedback` and `rumble` work inside the listener. |
| `leave` | `{ playerId, name }`. The phone disconnected; its seat is kept for five minutes. |
| `removed` | `{ playerId, name, reason }`: `'removed'` after `remove(playerId)`, `'expired'` when a kept seat ran out. |
| `feedback-result` | `{ playerId, id, status }`: the phone's answer to feedback sent with an `id` (`played`, `fallback`, `unavailable`, `rate_limited`). Not proof of physical output. |
| `invitation` | `{ joinURL }`. The join link changed (after `remove` or `rotateInvitation`); show the new QR. |
| `input` | `{ playerId, input, time, recovered? }`, full state with monotonic host milliseconds; also emitted when input is neutralized. Ordinary duplicate refreshes keep liveness without a callback. A matching binary or JSON refresh after a stale release emits `recovered: true` at receipt time without a new clock sample. |
| `status` | `{ playerId, motion: { tilt, receiving } }` when a negotiated motion report changes. The latest report is `host.players.get(playerId).motion`; it is undefined until reported on this connection. |
| `view-result` | `{ playerId, id, status: 'shown' \| 'fallback' \| 'unsupported' }` from a phone that accepted view results. Diagnostic only. |
| `event` | `{ playerId, event, payload }`. Validate game-specific permissions and data. |
| `connected` | Older name: the `join` payload, for new seats only. |
| `disconnected` | Older name: `{ playerId }`, with `leave`. |
| `command` | `{ command, payload }` for an authenticated host command not handled by the adapter. |


The host finishes its own work before your listeners run: removing a connected phone sends `leave`, then `removed`, then `invitation`; a phone that reconnects before its old connection has dropped (a quick reload) keeps its seat silently, without `leave` or `join`. If a listener throws, the phone is not disconnected and the host's work still completes; the error goes to your `error` listeners (`host.on('error', ...)`) or, without one, to the console.

Game engines connected as hosts (Godot, Unity, Unreal, C/C++) receive `device-input` for phones connected now (a kept, offline seat is not replayed), `device-left` when a phone leaves or is removed, and `join-token` (`{ token, joinURL }`) when the invitation changes.

Engine sockets negotiate the same `hello.features`/`welcome.features` as phones. Only engines accepting `input-time` receive `device-input.time`; only those accepting the corresponding diagnostics receive motion `status` or `view-result` frames. A negotiated surface patch command is `{ command: 'surface-patch', payload: { playerId, patch } }`. Views may carry a top-level `id` for a phone's rendering result. [The protocol](protocol.md#surface-patches) defines patch fields and limits.

```js
console.log(await host.qrText({ small: true }));
host.patchSurface(playerId, { surface: 'round-4',
  parts: { score: { text: 'Perfect' } }, keys: { hit: { badge: '100' } } });
host.on('view-result', ({ playerId, id, status }) => console.log(playerId, id, status));
```

## Feedback and phone output


| Signature | Return and behavior |
| --- | --- |
| `registerFeedbackCatalog(entries): void` | Validate against `origin`, remember and send to all phones, including later joins. |
| `playFeedback(playerId, cue, options = {}): boolean` | Cue options `id?`, `volume = 1`, `pattern?`. `true` when sent to a connected phone. |
| `rumble(playerId, options): boolean` | Required `{ low, high, durationMs }`, optional `id`. No defaults. `true` when sent to a connected phone. |
| `stopFeedback(playerId, channel = 'all'): boolean` | Stop `all`, `sound` or `vibration`. `true` when sent. |
| `feedback(playerId, frame): boolean` | Validate [FeedbackRequest](sdk-feedback.md#feedback-requests) and send to a connected target. Returns `false` for unknown/offline seats after validation. |
| `output(playerId, type, payload = {}): boolean` | Only `haptic` or `capability-request`; otherwise throws. False leaves retry responsibility with the caller. This low-level API does not validate the payload or grant permissions. Prefer the bounded feedback methods. |


Feedback validation throws before sending. Feedback is transient and is not replayed after reconnect.

## Browser assets

The controller does not fetch the public relay list when it opens on your own HTTP or HTTPS server. Scanning a link to an unfamiliar relay or following a relay move can request the [public relay list](sdk-relay-host.md#relays-module). Entering a six-character code looks it up at Controller+. A game that only needs local play can use the QR code from its own host.

`serveControllerAssets(req, res, { supportEmail, practice } = {}): Promise<boolean>` serves `/join` and `/sdk/` for GET/HEAD. Await it before your game router. Returns `true` if it handled the request (including a 400/404/405 response), `false` for other paths. It serves only SDK `web/`, `src/`, `assets/`, `vendor/`, and `examples/games/` paths; it rejects hidden/traversal paths. It does not serve your game or sound catalog assets. The optional support address enables [problem reports](status-codes.md#report-a-problem). Set `practice: false` to omit [Practice](practice.md) from the controller page.

## Low-level adapter hooks

These public methods support the adapter's implementation. Most games never call them. They use `ws` WebSocket instances and internal player records, not browser `Session` objects.


| Signature | Behavior |
| --- | --- |
| `accept(ws): void` | Install handshake, input and close handlers on a new socket. |
| `binary(ws, raw): void` | Process negotiated wire input/pings; invalid frames can throw a WireError. |
| `hostFrame(frame): void` | Send a JSON frame to authenticated host sockets. |
| `error(ws, code, message, close = false): void` | Send error frame; optionally close with 4003. |
| `release(player): void` | Replace input with neutral and notify local and socket hosts. |
| `sweep(): void` | Enforce liveness, reservations and expiry; automatic every 250 ms. |


## Limits and failures

Client messages: 16,384 bytes and 180 control/input messages per second per socket. Authenticated engine readout commands are validated and coalesced before that control budget; all raw traffic also has a 4,096-message limit per second. Authenticate within five seconds. Outgoing sends include the next frame's bytes in a 256 KiB buffer budget, with 16 KiB reserved for input, pongs and stops. Readout and surface-patch updates retry during backpressure. A buffer already over 262,144 bytes closes as 4008. Held input releases after one second without input, sampled every 250 ms. Player application-message silence beyond five seconds terminates the connection; socket traffic silence beyond eight seconds also terminates it. Session pings keep quiet controllers alive.

JSON errors include the [protocol error codes](sdk-protocol.md#errors). Adapter errors include `room_full`, `room_expired`, `unauthorized`, `invalid_resume`, `forbidden`, `rate_limited`, `invalid_binary`, `invalid_view` and `handler_error`. Invalid views include the failing field path in the error message. Game callback exceptions stay with the host's `error` listeners or console; they do not disconnect the phone or send private diagnostics to it.

`handler_error` covers other unexpected failures during protocol message handling. Validate and ignore disallowed game actions.

## Complete server

<!-- example: node-host -->
```js
import http from 'node:http';
import { ControllerHost, serveControllerAssets } from '@controller-plus/sdk/node-host';

const port = 49511;
export const server = http.createServer(async (req, res) => {
  if (await serveControllerAssets(req, res)) return;
  if (req.url === '/qr.svg') {
    res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
    return res.end(await host.qrSVG());
  }
  res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
  res.end('<h1>Join the game</h1><img src="/qr.svg" alt="Scan to join">');
});
export const host = new ControllerHost({
  server, origin: process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`,
  game: { id: 'direct-example', name: 'Direct game', controls: {} }, maxPlayers: 8,
});
host.on('join', ({ playerId }) => host.setView(playerId, { kind: 'waiting', title: 'Lobby', text: 'You joined' }));
host.on('event', ({ playerId, event }) => {
  if (event === 'ready') host.playFeedback(playerId, 'ui.confirm');
});
await new Promise(resolve => server.listen(port, '0.0.0.0', resolve));
export async function stop() { await host.close(); await new Promise(r => server.close(r)); }
process.once('SIGINT', stop);
```

For another device, set `PUBLIC_ORIGIN` to this computer's reachable LAN address with port 49511 before starting. LAN HTTP supports touch; browser motion needs trusted HTTPS and permission. See [local HTTPS setup](../examples/local-common/README.md#motion-on-iphone). Use HTTPS/WSS on the internet. See [Quickstart](quickstart.md) for game state, player names, reconnects and QR refresh after removal.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)

`serveControllerAssets(req, res, { supportEmail })` optionally enables Report a problem and Copy report in the included browser controller. The address belongs to your game or hosting page; no address is supplied by default. See [the report option](status-codes.md#report-a-problem). Remote views and notices are validated before they are saved; Remote gestures arrive on the ordinary `event` callback. See [Remote](remote.md).
