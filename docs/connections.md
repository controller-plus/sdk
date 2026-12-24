# Connection information

Show the current connection state, route and measured round-trip time beside each player. A QR is the invitation; it does not imply that gameplay input must keep passing through the service that introduced the two devices.

Follow [Connection quality and reconnects](connection-quality.md) for copy-paste ping badges, a mobile-data warning that clears on Wi-Fi, per-player pauses, resume and final seat expiry. Both game APIs expose `players.get(id).connection` and `player-connection`; `disconnect` means the seat is reserved, while `removed` is final.

## Contents

- [Choose the connection](#choose-the-connection)
- [Joining and reconnecting](#joining-and-reconnecting)
- [Routes and latency](#routes-and-latency)
- [What ping measures](#what-ping-measures)
- [Route policy and browser security](#route-policy-and-browser-security)
- [Developer failure handling](#developer-failure-handling)
- [Remembered computers](#remembered-computers)
- [The orange mobile-data mark](#the-orange-mobile-data-mark)
- [Android Bluetooth gamepad](#android-bluetooth-gamepad)
- [Browser connections](#browser-connections)

## Choose the connection


| Game setup | Integration | Route |
| --- | --- | --- |
| Browser game without a backend | `createRoom` | Rendezvous over the hosted socket, then a peer data channel when available; socket fallback remains. |
| Developer-owned Node server | `ControllerHost` | Phones connect directly to that server over WebSocket. No vendor relay is inserted. |
| Native game with its own server | Engine adapter plus host credentials | Engine connects as a host; phones join the server's player QR. |
| Installed game without an SDK | Desktop companion | Phone input reaches a compatible virtual controller or game-key mapping. |
| Custom transport | `TransportRegistry` and compiled adapters | Only routes explicitly permitted by the game's manifest and implemented by the client. |


Choose a [start page](index.md), then read [Ship a game](shipping.md) for ownership, outages and room limits. A manifest is data, not executable protocol code. A browser cannot open native UDP just because the manifest lists it.

## Joining and reconnecting

Show the QR prominently and provide the join link/code as a fallback. Keep host authority separate from the player invite. Names are display text; the assigned `playerId` identifies a seat. Allow duplicate names without merging players.

A phone joins with hello, gets welcome and a rotating resume ticket, then sends input/events. Session automatically retries an established connection after loss, backing off from 400 ms to five seconds. Initial failure rejects instead; the game should show an explicit retry action. Invalid credentials, expired/full rooms, kicked/moved seats and required app updates stop automatic retry.

A valid reserved seat lasts five minutes after disconnect. Resume preserves the ID and clears old held input. ControllerHost and RelayRoom both emit `join` with `resumed: true` after a phone returns from an absence. Use that listener to send the round's current view if game state changed while the phone was away; otherwise keep its saved view. The older ControllerHost `connected` event covers new seats only. A quick overlapping reconnect can keep the seat silently; see [host events](sdk-node-host.md#events). A host-page reload is a separate game-state problem; SDK reconnection does not restore your simulation. See [phone reload and rescan](quickstart.md#players-and-reconnects) for the included browser controller.

## Routes and latency


| Display | Session route | RelayRoom phone route | Meaning |
| --- | --- | --- | --- |
| Same Wi-Fi | `local` | `lan` for a peer link | Local address or local peer candidate route. |
| Game server | `developer` | Not a RelayRoom route | Direct WebSocket to a developer server. |
| Direct | `peer` | `p2p` | Phone and game exchange data over a direct peer link. |
| Nearby server | `turn` | `turn` | Cloudflare's TURN network carries the peer link (Pro only). |
| Via server / Pro server | `relay` | `relay` | Input uses the rendezvous socket fallback. |


RelayRoom local physical pads have route `local` and null RTT, but do not emit the phone route event. Read initial values from `room.players`; route/status events report changes. `room.on('connection')` is the **host socket's** metric stream. A custom phone's `session.on('connection')` describes that phone's active input path.

Metrics contain `{ state, route, label, transport, secure, peer, pairing, roundTripMs, pingLabel }`. RTT is a smoothed measurement, or null before a sample/after loss. On a peer link it reaches the game endpoint; on a relay socket it measures the socket endpoint, not the entire phone-to-game route. Never compare those as identical end-to-end latency readings.

Wi-Fi/mobile data is separate from route: `network` is `wifi`, `cellular`, `ethernet`, `other` or `unknown`. `room.on('status')` reports changes after initial join. Unknown does not mean offline. A working direct route is not moved onto a relay because a player has Pro. The service-reported premium tier changes socket and TURN pacing where applicable; direct peer policies stay the same. See [one Pro player in a room](shipping.md#one-pro-player-in-a-room).

## What ping measures

Ping is a network round trip, not the delay from touch to the next rendered frame. Sampling, device scheduling, the game tick and display all add delay. A dash means no current measurement. Computer and phone readings may differ because they probe different paths or times.

Offer practical help: keep the host awake, use a reachable network, try Wi-Fi, and check the game's frame rate. Do not call every relay connection slow or promise a fixed latency for LAN. Keep base play useful while a peer path is being negotiated.

## Route policy and browser security

`TransportRegistry` tries permitted routes by priority and reports failed attempts. Unsupported adapters/codecs are skipped, HTTPS pages skip insecure ws/http endpoints, and timed-out routes abort. No vendor fallback is inserted unless the manifest permits a relay route. See [connection reference](sdk-connection.md).

For a direct host, use a phone-reachable origin and allow the exact game-page Origin where needed. `localhost` is local to the device opening it. Guest Wi-Fi isolation can prevent peer/local connections. HTTPS pages need secure compatible sockets; do not ask players to disable browser security. Keep touch controls available when camera/motion permissions are unavailable.

## Developer failure handling


| Symptom/error | Show the player | Developer check |
| --- | --- | --- |
| First join times out | “Could not connect. Try the current QR again.” | Address, port, TLS, upgrade path and allowed Origin. |
| Established path drops | “Reconnecting…” beside the same seat | Clear game input; preserve score/role while ticket remains valid. |
| `invalid_resume`, `unauthorized`, `room_expired` | “Scan the current game QR.” | Stop invalid retries and replace invitation/session deliberately. |
| `room_full` | “All controller seats are taken.” | Offline seats stay reserved for five minutes; remove an unused seat or wait for expiry. Refresh the direct-host QR after removal. |
| `app_update_required` | Update action and a browser alternative if supported | Minimum version and legacy surface fallback. |
| `rate_limited` | Brief retry status | Pace input, and [send only what changed](shipping.md#send-only-what-changed) instead of views or state in every frame. |


See [Troubleshooting for developers](troubleshooting.md#troubleshooting-for-developers) for payload and rendering failures.

## Remembered computers

Saved-computer pairing belongs to the native phone app and desktop companion, outside this SDK. The JavaScript validator recognizes a player `pairing` hello, but `ControllerHost` expects room credentials and does not implement that pairing service. SDK games use the current player invitation and rotating seat-resume ticket.

## The orange mobile-data mark

The browser shows a mobile-data mark when the reported network is `cellular`. Wi-Fi, Ethernet, other and explicit unknown clear it. It identifies network type, not signal strength or measured speed. Some browsers cannot identify their network; never infer cellular service from an effective speed such as “4g”. See [connection quality](connection-quality.md).

## Android Bluetooth gamepad

The Controller+ app for Android ([Google Play](https://play.google.com/store/apps/details?id=controller.plus)) can be a Bluetooth gamepad for a computer, Steam Deck or TV, with no desktop app and no Wi-Fi. It needs Android 9 or later; some phone makers remove this Android feature, and the app offers the mode only where it works. iPhones cannot act as Bluetooth controllers.

1. In the app, open the menu and choose **Bluetooth mode**. Allow Bluetooth access if Android asks.
2. On the computer or TV, open its Bluetooth settings so it can be found.
3. In the app, tap **Choose computer**, pick it in Android's list, and accept the pairing code on both screens.

The computer then sees an ordinary Bluetooth gamepad. For a game you build, that input arrives through the browser's Gamepad API or your engine's own controller input; the SDK does not create Bluetooth devices.

## Browser connections

Your phone camera can open the QR in a browser for base controls. If a browser blocks the local connection or cannot access the camera, use the normal camera app or the native phone app. Do not disable browser security checks. A local-only link works only where its address can be reached.

If a connection drops, wait for the reconnect attempt. If the session has expired, scan a new QR. See [Fix a connection](troubleshooting.md).

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
