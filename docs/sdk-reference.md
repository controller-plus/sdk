# SDK reference

[Connection quality and reconnects](connection-quality.md) covers `player.connection`, `player-connection`, reserved `disconnect` and final `removed`, with recipes for games already in progress.

Find the exact methods, events, defaults and limits for the JavaScript SDK. Choose a [start page for your engine or host](index.md), then use these pages while you build.


| Module | What it does |
| --- | --- |
| [relay-host](sdk-relay-host.md) | Create a room, accept phones and send private views through the hosted rendezvous service. |
| [host-tools](sdk-relay-host.md#host-extensions) | Validate signaling and feedback, and encode/decode peer frames in a native host extension. |
| [client](sdk-client.md) | Connect a custom phone UI or an authenticated engine client with `Session`. |
| [node-host](sdk-node-host.md) | Accept phones directly on a Node HTTP(S) server and serve the browser controller. |
| [node-peer](sdk-node-peer.md) | Supply a native WebRTC implementation to a Node relay host. |
| [surface](sdk-surface.md) | Build, normalize and lay out custom controllers, with older-app fallbacks. |
| [keyboards](sdk-keyboards.md) | Select language layouts and edit text without a system keyboard. |
| [remote](remote.md) | Read pointers and gestures, recenter, and provide touch fallback using shared motion math. |
| [controls](sdk-controls.md) | Read positional buttons, axes, movement and physical gamepads. |
| [feedback](sdk-feedback.md) | Validate cues, haptic patterns, rumble, sound catalogs and WAV files. |
| [protocol](sdk-protocol.md) | Validate JSON frames, join links, app versions and controller input. |
| [wire](sdk-wire.md) | Encode compact input and pings; pace updates and release stale input. |
| [connection](sdk-connection.md) | Choose permitted routes through registered transports and codecs. |
| [Writing a host adapter](sdk-adapters.md) | For engine and desktop adapters: peer extensions, seat lifecycles, peer handoff. Games do not need it. |
| [actions](sdk-actions.md) | Map controllers to players and named game actions. |


## Imports and installation

The package name is `@controller-plus/sdk`. Install the SDK archive linked from [Downloads](https://controller.plus/downloads); the package is not published to the npm registry. The archive version and installed app version are separate numbers.

The root re-exports the functions and classes from controls, protocol, client, actions, connection, feedback and Remote; it has no namespace objects with those names. Package subpaths are `controls`, `remote`, `protocol`, `actions`, `connection`, `relay-host`, `host-tools`, `node-host`, `node-peer`, `surface`, `keyboards`, `games` and `testing`. There are no package subpaths named `client`, `feedback` or `wire`. Use the root for client/feedback APIs. For the public host codec subset, use `host-tools`; the complete wire module is a browser/source import. Use [`@controller-plus/sdk/testing`](testing.md) from Node to drive the included phone controller in headless Chrome.

Pin browser modules to your own copy of the SDK archive; see [Ship a game](shipping.md#pin-the-sdk). The vendor's `/sdk/src/` path can change independently of your game. A server using `serveControllerAssets` serves the same modules under its own `/sdk/src/`. Node adapters live in the package's `adapters` directory and require Node 22 or newer. Do not load them in a browser.

## Examples

Marked complete JavaScript examples are separate ES modules. Save one as an `.mjs` file after installing the SDK. Snippets in method explanations need the host, player or driver named in their surrounding text. The wire example needs a source checkout. Network examples export their room or host so your application can display the invite and close it when done. HTML examples are complete pages. Use HTTPS for internet play. Follow the [quickstart](quickstart.md) for a phone-reachable local address.

Every package entry ships TypeScript declarations, checked in strict mode by `npm test`. The examples use JavaScript.

## Common contracts

Unless a page says otherwise, JavaScript string limits count UTF-16 code units (`length`/`slice`), message byte limits count UTF-8 bytes, and keyboard entry limits count graphemes where supported.

Input is a full state: `axes[4]`, `buttons[16]`, and optional `motion`. Right and down are positive. Names are display text; use the server-assigned `playerId` as identity. Private views go to one phone. Public state goes to the room. Validate every player event against the game's current phase and ownership rules.

`controller-mode` carries `{mode, hand?}`. Mode is `gamepad`, `remote`, `wheel` or `flight`; `hand` is `'left'` or `'right'` and appears only for Remote. Omission means right. The browser controller reports it on join/rejoin and on mode or Remote Hand changes. The standard game binding forwards Remote events to `binding.setMode(playerId, mode, {hand})`, with a right-hand default; other modes receive `{}`. Racket Demo uses the hand for its arm estimate and view. See [input modes](input-api.md#gamepad-wheel-flight-and-remote) and the [event contract](protocol.md#remote-views-and-events).

`Session.on()` and `RelayRoom.on()` return an unsubscribe function. `ControllerHost` uses Node's `EventEmitter`, where `on()` returns the host and `off(event, callback)` removes a listener. A successful send is not an acknowledgement that a phone displayed or played it.

See [Troubleshooting for developers](troubleshooting.md#troubleshooting-for-developers) for connection failures, missing events, old apps and input that stops or stays held.

Player-facing connection guidance is in [Status codes](status-codes.md), including view notices and the host support email option.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
