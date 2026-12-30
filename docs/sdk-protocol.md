# protocol reference

Validate JSON messages, invite links and input at a trust boundary. Import from `@controller-plus/sdk/protocol`, the package root, or `/sdk/src/protocol.mjs`. See [Wire protocol v1](protocol.md) for the full connection sequence and [wire](sdk-wire.md) for binary codecs.

## Contents

- [Constants and errors](#constants-and-errors)
- [Frame validation](#frame-validation)
- [Input validation](#input-validation)
- [Join URLs and manifests](#join-urls-and-manifests)
- [App versions](#app-versions)
- [Errors](#errors)
- [Feature validation](#feature-validation)
- [Validate a handshake and input](#validate-a-handshake-and-input)
- [Remote and notices](#remote-and-notices)

## Constants and errors


| Export | Value |
| --- | --- |
| `VERSION` | 1, the JSON protocol version. |
| `SDK_VERSION` | `'0.44.1'`, the SDK and browser controller version. App versions are separate. The Godot, Unity, Unreal, Python, JVM, .NET, Haxe and Lua packages declare the same number, the Construct add-on adds a revision digit (`0.44.1.0`), and the GameMaker extension keeps its own version (`0.1.0`) because it is a separate GameMaker package. None of this changes protocol version 1. |
| `MAX_FRAME_BYTES` | 16,384, UTF-8 bytes per client JSON frame. |
| `CONTROL_INPUT_LIMITS` | Frozen `{ axisCount: 4, buttonCount: 16, motionMagnitude: 100 }`. |
| `APP_PLATFORMS` | Frozen `['ios', 'android', 'web', 'desktop']`. |
| `NETWORKS` | Frozen `['wifi', 'cellular', 'ethernet', 'other', 'unknown']`. |
| `FEATURES` | Frozen `['input-time', 'surface-patch', 'motion-state', 'view-result', 'connection-info', 'seat-lifecycle']`. |
| `CONNECTION_ROUTES` | Frozen `['local', 'peer', 'turn', 'relay', 'developer', 'unknown']`. |
| `new ProtocolError(code, message)` | Error with `name: 'ProtocolError'`, supplied `code` and `message`. |


## Frame validation

`parseFrame(raw: string | ArrayBuffer | ArrayBufferView): object` decodes UTF-8, checks byte length, parses JSON and requires a non-array object, string `type`, and `v === 1`. Returns the parsed object, retaining other fields. It does not validate a specific message type.

`validateHello(frame): frame` requires `type: 'hello'` and role `host`, `player` or `spectator`. Normal joins require string `room` and `token`, each 1–256 characters. This checks shape, not whether credentials are authentic. It does not replace `parseFrame`'s version check.


| Optional hello field | Validation |
| --- | --- |
| `resume` | String at most 256 characters. |
| `name` | String at most 24 characters. |
| `capabilities` | At most 24 strings, each at most 48 characters. A phone that hands its volume buttons to a game lists `input.volume-keys`. |
| `app` | Supported platform and valid plain version; invalid values are deleted, not rejected. |
| `network` | One of `NETWORKS`; invalid values are deleted. |
| `pairing` | Player-only `{ id, secret }`; ID `[A-Za-z0-9_-]{8,64}`, secret string 20–128 characters. Replaces room/token checks; only supporting desktop endpoints accept saved pairing. |
| `remember` | `{ device, name?, platform? }`; device uses the pairing ID syntax, name ≤48, platform ≤24. |


`validateEvent(frame): frame` requires event name `[a-z][a-z0-9_.-]{0,47}` and a non-array object payload of at most 16 levels. Missing payload is set to `{}`. Half an emoji in a text or a key becomes `\uFFFD`, so that hosts in every language can read it. It mutates and returns the frame. It does not validate game rules, the frame's `type`, or its envelope version.

`playerName(name): string` is the name every host can read: one line of at most 24 characters, without control characters or half an emoji. An empty one becomes `Player`. A host that takes names itself uses it on the hello's `name`.

## Input validation

`applyInput(previous, frame): ControlState` returns new arrays, using prior values (or neutral) for absent fields. It requires an integer `seq` from 0 to 2,147,483,647 but does not decide whether it is newer; the host owns ordering.


| Field | Validation |
| --- | --- |
| `axes` | If present, exactly four finite numbers −1…1. |
| `buttons` | If present, exactly sixteen finite numbers 0…1. |
| `motion.gyro`, `motion.accel` | If present, three finite numbers −100…100 each. |
| `motion.orientation` | If present, four finite numbers −1…1. Quaternion normalization is not checked. |


Absent `motion` retains a clone of prior motion. Present `motion` replaces it with only recognized vectors; `{}` clears the old vectors. Unknown input fields are ignored. This is JSON delta behavior; every binary input frame is a full state.

## Join URLs and manifests

`joinURL(origin, room, token, { path = '/ws', page = '/join', name } = {}): string` creates an HTTP(S) URL with `v`, `room`, `token` in its fragment and a `path` field only for nondefault paths. `path` must match `^/(?!/)[A-Za-z0-9_/-]{1,127}$`. Optional `name` supplies the scanner’s display name (up to 64 characters, with control characters removed). It is display text, not proof of identity. Node hosts include their game name automatically. The builder validates the scheme/path, but not the room/token syntax: use actual credentials from your host.

`parseJoinURL(value): { v: 1, origin, endpoint, room, token }` requires HTTP(S), no username/password, URL length ≤2048, room `[A-Z0-9]{4,12}`, token `[A-Za-z0-9_-]{20,128}`, and `v=1`. Duplicate `v`, `room`, `token`, `path`, `tlsPort`, `pin` or `local` is rejected. The returned ws/wss endpoint uses the same origin and validated path. Pin/TLS fields are not applied by this JavaScript parser; native pinned desktop pairing has its own implementation.

A Controller+ computer's QR code can name its address in the fragment instead of the URL's origin: `https://controller.plus/j#v=1&local=<host>:<port>&room=…&token=…` (the other fields as in its local link). A phone with the app opens it in the app; a phone without the app lands on controller.plus. `parseJoinURL` reads such a link as the local link it stands for: the origin is `http://<host>:<port>` and the endpoint `ws://<host>:<port>/ws` (or the `path` field), never controller.plus. `local` is read only on `https://controller.plus/j` links (scheme and host in any case, the default port allowed, the path exactly `/j`, a query ignored) and never on any other link. There it is required, once: an IPv4 address (four numbers 0–255 without leading zeros) or a DNS host name, then `:` and a port from 1 to 65535; no IPv6, user, path, query, escapes or spaces, and a name whose last label is a number (decimal or `0x` hex) is refused. A second `#` in such a link is refused too. The browser controller joins it exactly as its local link: through the relay room it names (`relay=<room>~<token>`, `relayorigin` for a relay other than controller.plus) on a secure page, the computer's own page when it names none, and the local address on a plain page.

`manifest(game, origin, room, { path = '/ws' } = {}): ConnectionManifest` returns version 1, session ID, game `{ id, name }`, one `developer-or-local` WebSocket route at the selected path with scope `developer`, priority 0 and codec `json-v1`. Policy is `{ allowOurRelay: false, desktopControl: false }`. Required capability is `input.touch`; optional capabilities are `input.gamepad`, `sensor.gyroscope`, `sensor.accelerometer`. `controls` is copied from game; `privateView` defaults to `'none'`. `ControllerHost` passes its configured path into credentials and welcome manifests.

## App versions


| Signature | Return and defaults |
| --- | --- |
| `parseVersion(value): number[] \| null` | Three numeric components, each 1–4 digits. Rejects prefixes, suffixes and prereleases. |
| `compareVersions(a, b): -1 \| 0 \| 1` | Compare components numerically; invalid version treated as `0.0.0`. |
| `validateRequires(requires): object \| null` | Null/undefined or empty requirements return null. Only `controller` allowed: a version string or a map of `ios`/`android` versions. Returns a copy; invalid input throws `invalid_requires`. |
| `updateNeeded(app, requires): string \| null` | Minimum version if an identified iOS/Android app is too old, otherwise null. Browser, missing app and other platforms pass. Invalid required version produces no gate. |


## Errors


| Code | Cause |
| --- | --- |
| `frame_too_large`, `invalid_json`, `invalid_frame`, `version_mismatch` | Envelope cannot be parsed/accepted. |
| `invalid_hello`, `invalid_name`, `invalid_capabilities`, `invalid_resume` | Invalid hello fields. |
| `invalid_sequence`, `invalid_axes`, `invalid_buttons`, `invalid_motion` | Invalid input fields. |
| `invalid_event` | Bad event name, non-object body, or a body deeper than 16 levels. |
| `invalid_endpoint`, `invalid_qr` | Invalid join address/path. URL construction can also throw a native `TypeError`. |
| `invalid_requires` | Invalid minimum-app requirements. |
| `invalid_input_time`, `invalid_motion_state`, `invalid_view_id`, `invalid_view_result`, `invalid_connection_info` | Invalid optional-feature data. |
| `invalid_remote_view`, `invalid_remote_event`, `invalid_notice` | Invalid Remote layout/gesture or status notice. |


This module emits no events and performs no network requests. Authentication/authorization and rate limits belong to the host.

## Feature validation

`validateConnectionReport(value)` returns a clean `{ route, network, pingMs }`. Route/network must be in the exported lists; ping is `null` or an integer from 0 through 65534. Omitted fields become unknown/null. Unknown extra fields are discarded. Invalid reports throw `invalid_connection_info`. See [connection reports](protocol.md#connection-reports-and-seat-lifecycle).


| Signature | Result |
| --- | --- |
| `negotiateFeatures(offered, supported = FEATURES): Feature[]` | Known names present in both lists, deduplicated in `FEATURES` order. Unknown names and non-array offers are ignored. |
| `validateInputAt(at): number` | Finite milliseconds from 0 through `Number.MAX_SAFE_INTEGER`; throws `invalid_input_time`. Hosts call it only after timing negotiation; `applyInput` ignores `at`. |
| `validateMotionState(value): MotionState` | Copy of `{ tilt, receiving }`; rejects extra fields, unknown tilt states and nonboolean receiving with `invalid_motion_state`. |
| `validateViewId(id): string` | String of 1–64 characters without a NUL or half an emoji; otherwise `invalid_view_id`. Full views use the same check for an optional top-level `id`. |
| `validateViewResult(value): ViewResult` | Copy of `{ id, status }`; status is `shown`, `fallback` or `unsupported`, otherwise `invalid_view_result`. |


`validateSurfacePatch(value)` and `mergeSurfacePatch(view, patch)` are exported by `@controller-plus/sdk/surface`. The first makes a bounded copy of the [patch shape](protocol.md#surface-patches). The second returns a new view, or `null` for a different surface. Unknown or duplicate target IDs throw `ProtocolError('invalid_surface_patch', ...)`; the original view remains unchanged. A host also checks the merged full-view byte budget.

## Validate a handshake and input

<!-- example: protocol -->
```js
import { joinURL, parseJoinURL, parseFrame, validateHello, validateEvent, applyInput,
  manifest, parseVersion, compareVersions, validateRequires, updateNeeded
} from '@controller-plus/sdk/protocol';
const url = joinURL('https://game.example', 'ABC123', 'example_player_token_123456');
const address = parseJoinURL(url);
const hello = validateHello(parseFrame(JSON.stringify({
  v: 1, type: 'hello', role: 'player', room: address.room, token: address.token, name: 'Ana',
})));
const input = applyInput(null, { seq: 0, axes: [1, 0, 0, 0] });
console.log(hello.name, input.axes, validateEvent({ event: 'vote', payload: { target: 'p2' } }));
console.log(manifest({ id: 'quiz', name: 'Quiz', controls: {} }, address.origin, address.room));
const requires = validateRequires({ controller: '1.0.0' });
console.log(parseVersion('1.0.0'), compareVersions('1.0.0', '0.9.0'));
console.log(updateNeeded({ platform: 'ios', version: '0.9.0' }, requires)); // 1.0.0
```

## Remote and notices

`validateRemoteView(view)` validates a Remote layout. `validateRemoteEvent(name, payload)` validates `swing`, `flick` or `remote-center`; `validateEvent(frame)` calls it for those reserved names. `validateNotice(notice)` returns the known notice fields. They throw `ProtocolError` with `invalid_remote_view`, `invalid_remote_event` or `invalid_notice`. See [Remote](remote.md) for types, units, helpers and shared vectors, and [Status codes](status-codes.md) for notice limits and support reports.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)


Remote views may carry `centre: {prompt: string}` and `autoCentre: boolean`.
The prompt is one printable line of at most 48 UTF-16 code units; automatic heading
correction defaults off. These optional fields preserve the existing motion wire
format. See [the ready pose](remote.md#the-ready-pose) for lamp hysteresis, correction
gates and the derived `input.centre` exposed by bundled game bindings.
