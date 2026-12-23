# Compatibility between releases

Protocol version 1 is a long-lived contract. App version, SDK version, desktop version, wire codec and motion meaning are separate values. A newer version number alone does not authorize a new frame, a new binary flag or a different unit.

Checked against SDK 0.34.4 (the compatibility tests pass on this version; the recordings themselves date from the releases named). The recorded conversations below cover browser transports 0.7.1 and 0.8.0, phone apps 1.10.0 and 1.11.0, and desktops 1.9.0 to 1.11.0. They test what they record; they do not certify any particular relay deployment or store build.

## The handshake

A native phone sends `v: 1`, `type: 'hello'`, `role: 'player'`, room credentials or a saved-computer pairing, `app: { platform, version }`, capabilities and optional extensions. Versions have three numeric components. The installed platforms are `ios` and `android`; the browser reports `web` and its SDK version. Reconnect sends a new hello and renegotiates every extension.

`hello.app` is descriptive metadata, not authentication or proof of entitlement. Invalid app metadata is discarded by the SDK validator. Missing metadata is supported for clients which predate version reporting. The relay and desktop keep platform/version; they do not preserve arbitrary extra fields inside `app`.

`hello.features` lists extensions the sender understands. A client uses only the intersection it offered and the endpoint accepted in `welcome.features`. Missing lists mean no extensions. Unknown names do not grant capabilities. `wire: 1`, `settings: 1`, peer signaling and the desktop's handoff fields have their own negotiations; they must not be inferred from an app version.

| Endpoint | Accepted feature names / other negotiation |
| --- | --- |
| SDK `ControllerHost` | `input-time`, `surface-patch`, `motion-state`, `view-result`, `connection-info`, `seat-lifecycle`, `surface-quick`, `surface-keyboard-live`, `surface-icons-2`; `wire: 1` separately. |
| Relay | Uses the SDK feature intersection above. Game and phone negotiate independently. Forwarding extensions to a game is also gated by that game's accepted list. |
| iPhone / Android | Offer `input-time`, `surface-patch`, `motion-state`, `view-result`, `surface-quick`, `surface-keyboard-live`, plus desktop-specific `relay-drain` / `peer-drain`. They do not offer `connection-info` / `seat-lifecycle`, and do not yet offer `surface-icons-2` (the browser controller does). |
| Desktop 1.11 | Acknowledges `surface-quick` / `surface-keyboard-live`, offers `settings: 1`, and uses its separate wire/status/handoff/peer-drain fields. It does not acknowledge the complete SDK feature set merely because it bundles that SDK. |

The native feature arrays are in `Sources/Session.swift` and `ControllerSession.kt`; the SDK list is in `src/protocol.mjs`; the desktop hello/welcome is in `runtime/bridge.mjs`. The relay's worker implements its own routing and admission around the SDK validators. Keep those implementations in agreement when adding a feature.

## When an update is required

`requires: { controller: '1.11.0' }` on a relay room, or `game.requires` on `ControllerHost`, gates installed iPhone/Android apps. A per-platform map is also supported. The relay combines a game's minimum with its service-wide `minimumApp` and uses the higher version. Direct SDK hosts enforce their game's requirement too.

A refusal uses protocol 1: first `update-required` with a plain game/minimum/current/platform description, then `error` with code `app_update_required`, then the host closes the transport. The relay also informs its game with `player-outdated`. The direct adapter does not implement that relay-specific event. Native apps show their own V1 update line even if only the error reaches them. Their update actions use the app's own fixed update URL, not a URL supplied by a host. The browser shows V1 and tells the person to reload/update. Final refusal stops retries and clears held input.

`requires.controller` deliberately does not gate `web`, `desktop` or missing `app` metadata. A browser tab can stay open on an old release; the implementation's bypass is not proof that it has reloaded. Games must check negotiated features and provide a fallback or a reload request for old browser tabs. A metadata/version gate is also not an anti-abuse or paid-access boundary.

A view's `minApp` is **metadata only**. `surface()` copies it; the SDK, phones, browser, desktop and relay do not enforce it as a minimum. This preserves the published behavior. Use room/game requirements when an app update is essential. Use negotiated features and a usable `legacy` view for optional improvements. Never ship a game whose safety depends on `minApp` alone.

## Unknown data

| Data | Current behavior | Rule for a later release |
| --- | --- | --- |
| New hello fields / feature names | Known validators validate their own fields. Unknown feature names are not acknowledged. Extra descriptive hello fields are generally ignored. Some metadata is reconstructed rather than forwarded. | Absence must have an old-compatible meaning. Do not assume the relay forwards a new field. |
| Malformed JSON, wrong frame version | SDK/native receivers ignore malformed incoming frames; iOS 1.11 and later also ignore malformed JSON and reject Boolean versions. iOS 1.10 reconnects on malformed JSON; Android 1.10 also accepts some numeric-string protocol versions through its old coercing accessor. Hosts reject invalid protocol frames and can close a player. | Continue sending a readable protocol-1 error to old clients. Do not switch a live connection to version 2 without an explicit negotiation. |
| New server frame type | SDK Session exposes a generic message; native sessions pass an unknown type to their consumer, whose known-type dispatcher ignores it. | Make new traffic optional and negotiate anything requiring an answer. |
| New client frame type | SDK direct host and relay return non-terminal `forbidden`. Desktop 1.9/1.10 do the same; desktop 1.11 ignores an unknown frame. | Never depend on one uniform ignore policy. An old host's `forbidden` is not permission to retry the extension forever. |
| Unknown event name | Syntactically valid generic events can reach the game; the game decides whether it handles them. Desktop accepts only its own event vocabulary. | Games should ignore event names they do not handle. Negotiate required new events. |
| Extra fields in a known event | Reserved events such as `controller-mode`, `swing`, `flick`, `remote-center` have strict key/shape validation. | Adding a key to a reserved event can break an old host. Use a new negotiated event or hello metadata. |
| Unknown view/part/version | SDK `viewFor` selects an older `legacy` view for apps below its surface threshold, unless `view-result` delegates fallback to the phone. Browser/Android choose a usable legacy description or report unsupported. iPhone handles unsupported surface versions with a non-surface legacy view; 1.11 and later also handle unknown top-level kinds that way. | Keep a usable fallback. New part semantics require negotiation or a new surface version; arbitrary fields being ignored is not semantic compatibility. |
| Unsupported controller on iPhone | Older builds can retain the last controller. From 1.11 the app sends neutral input, blocks motion gestures/held input under V3, suspends the old private surface, and clears V3 when a usable view arrives. | Do not use a new view kind to control an old app without a fallback or version gate. |
| Unknown settings / bad choices | Settings are enabled only by numeric `settings: 1`. Unknown IDs, wrong types, locked choices and values outside the reported options are ignored. | Add optional IDs. Do not rename an old value without keeping its decoder. |
| Unknown binary flag / wrong packet length | Strict wire decoder rejects it. Motion/axis vectors are bounded and validated. | Allocate flags only after feature agreement. Do not overload an existing flag or change its scale. |

Frame limits also differ: the SDK's JSON protocol limit is 16 KiB; native incoming descriptions allow up to 256 KiB. Relay envelopes, rate limits and complexity budgets can be stricter. Keep messages within the smallest limit of the route. An unknown field does not exempt a frame from its size budget.

## Motion revision 1

Native apps from 1.11 and the SDK browser Session report top-level `hello.motionRevision: 1`. An absent field means revision 1, including every recording made before 1.11. It is the meaning actually sent on that connection; it is not a claim about the newest algorithm the phone could run.

Revision 1 remains:

- `gyro`: radians per second; `accel`: gravity-free g; `orientation`: device-to-world quaternion `[x,y,z,w]`, Z up, yaw zero at CENTER.
- Device X points across the portrait display to its right, Y to the top, Z out of the glass. Mirroring controls does not mirror sensor axes.
- `controller-mode` remains exactly `{mode}` or `{mode:'remote',hand:'left'|'right'}`. The phone's hand report selects a host-side model; the model is not a new wire unit.
- The SDK's `remote-hand.mjs` estimates a hand/arm on the host. Improving that model alone needs no phone format change. A filter which improves drift without changing those meanings also remains revision 1.
- `input-time` is monotonic milliseconds in a sender-local timebase. iPhone 1.11 and later use elapsed time within the app, including Remote event `t`, instead of exporting boot age. The host estimates the offset; no shared clock origin is required.

`motionRevision(value)` defaults an absent field to 1, preserves a bounded positive integer, and returns `null` for invalid metadata. `ControllerHost.players.get(id).motionRevision` and `RelayRoom.players.get(id).motionRevision` expose it. `normalizeMotion` / `normalizeMotionInput` are the single conversion boundary before high-level `input` events or the host-side hand model receive motion. Low-level `relay-input` hooks still carry the raw transport sample. Today only revision 1 is supported. Unknown revisions lose motion while axes/buttons remain usable; they are never silently interpreted in revision-1 units.

The relay and the desktop currently reconstruct player metadata without forwarding `motionRevision`. A `RelayRoom` reached through that old path consequently sees the legacy default 1. This is safe only while that connection continues to carry revision-1 motion. Adding this field on the phone is preparation, not permission to transmit new units through those old intermediaries.

## A revision-2 rollout

The numbers below are a design scenario, not an announced release schedule. Every released app sends revision 1.

1. **Ship the readers first.** Extend the SDK's one normalization boundary with a tested revision-2 adapter. Keep the revision-1 adapter. Add an explicit `motion-revision-2` feature (or an equally explicit selection with a defined fallback). Do not add `revision` to strict `controller-mode` or gesture payloads.
2. **Update intermediaries before writers.** The relay must preserve the advertised/selected revision in player rosters and reconnects and gate the extension independently on the phone and game sides. The desktop must expose the same metadata to its host-side SDK and handle local/relay/peer promotion consistently. Add tests for metadata lost at either intermediary. A bumped desktop version by itself is insufficient.
3. **Keep a revision-1 writer in the new phone.** Initially its hello still describes the actual legacy stream. Only an explicit revision-2 agreement, end to end, can switch the stream and its metadata. An absent acknowledgement, old host, old relay, declined extension or reconnect selects revision 1. Never let a raw revision-2 sample reach an old binary decoder under revision 1's flags.
4. **Normalize for games in one place.** Old phone revision 1 → new SDK adapter → the new canonical motion meaning. New phone + old computer/game → revision-1 compatibility writer. Keep hand-model changes behind the SDK API, with the same result from either phone where a physical conversion exists. Existing game APIs retain revision-1 values; a new canonical representation needs a versioned or negotiated game API instead of silently changing `input.motion`. A new sensor capability that cannot be derived from old data needs a game fallback.
5. **Let the game choose a minimum deliberately.** Optional new motion gets a revision-1/touch fallback. A mode that truly needs revision 2 checks both the negotiated feature and the player's selected revision. Only after the new phone release exists may that game set a corresponding `requires.controller` minimum, for example a future `2.0.0`, on installed apps. Old browser tabs receive a reload line based on features. A new phone paired with an old computer stays on the legacy writer; if that cannot serve the game, tell the owner to update the computer (V2), rather than ask the already current phone to update again. Do not infer revision 2 just from a version string or `input.motion` capability.
6. **Keep revision 1 for the life of the old clients.** There is no automatic sunset and no calendar cutoff in code. This compatibility policy keeps revision-1 decoding and the new phone's legacy writer while supported 1.10/1.11 clients or old computers remain in use. Any later removal needs an explicit support decision, release notes, an update path that works in old clients, and regression fixtures retained in the harness. Unsupported devices must retain touch controls where the game can use them.
7. **Test every route before raising a floor.** Run old/new phones against old/new hosts on socket, relay, peer and direct-upgrade routes. Check return from background, old saved seats, controller-mode/hand, no motion permission and lost samples. A relay deployment must not raise the service-wide minimum for an optional game feature. Send `update-required` and `app_update_required` in protocol 1 before closing when an update is actually necessary.

`tests/motion-compatibility.test.mjs` proves today's boundary with real sockets: a missing revision, revision 1, a simulated revision-2 raw sender, and a future app choosing the legacy revision-1 writer. The unknown raw sender keeps buttons but cannot inject motion into the old hand model. It also proves both native platform update gates. It does not pretend that a revision-2 physical conversion already exists.

## Recorded conversations

`tests/compatibility/fixtures/` contains wire conversations with source commit, component, release version, directions and observations. Credentials/room identifiers are replaced with placeholders. These are local test recordings with synthetic controls and names, not player captures. Desktop update frames are deliberately injected and marked `injected: true`; those desktop versions do not themselves implement a game minimum policy.

| Client recordings | Host recordings |
| --- | --- |
| Browser transport 0.7.1 and 0.8.0 (`src/client.mjs`, the same Session used by the browser UI) | Desktop 1.9.0, 1.10.0, 1.10.1, 1.11.0 (`runtime/bridge.mjs`, helper and OS actions disabled) |
| iPhone 1.10.0 and 1.11.0 (actual session/encoder in simulator units) | Native tests replay every recorded desktop's welcome, views and errors. |
| Android 1.10.0 and 1.11.0 (actual session/encoder in offline JVM units) | Browser tests replay those host frames through the rendered current browser UI; historical browser UI checks can be added with `COMPATIBILITY_WEB_SOURCES`. |

Run the fast checks with:

```sh
npm run test:compatibility
npm run typecheck
```

`compatibility.test.mjs` replays every old client recording against the current real `ControllerHost` and every recorded desktop response through current `Session`, including extension negotiation, actual binary input, motion, controller-mode/hand, final errors and transport close. `compatibility-browser.test.mjs` uses one headless Chrome (`--enable-automation`), not a visible browser, and verifies a visible update line. Native replay templates compile the production session/encoder and use passive local sockets; the iOS blank test host avoids initializing StoreKit, analytics, sensors or the normal app UI.

### Add a release with one script

Use an existing source checkout and commit. The script archives tracked source into `--work`; it does not modify the source checkout, fetch a repository, contact a store, start an input helper or upload an artifact.

```sh
node scripts/record-compatibility.mjs --kind web --source /path/to/sdk --ref RELEASE_COMMIT --version 0.8.0 --work /path/to/temp
node scripts/record-compatibility.mjs --kind desktop --source /path/to/macos --ref RELEASE_COMMIT --version 1.11.0 --work /path/to/temp
```

For native clients, install their normal local build prerequisites first. Android uses the configured `JAVA_HOME`, `ANDROID_HOME` and `GRADLE_USER_HOME`, offline mode and an existing built native-library cache:

```sh
node scripts/record-compatibility.mjs --kind android --source /path/to/android --ref RELEASE_COMMIT --version 1.11.0 --native-lib /path/to/built/android-libraries --work /path/to/temp
```

iPhone needs Xcode, XcodeGen, an existing built XCFramework and an already created caller-owned simulator. The caller owns its memory/device limits and must silence it before running; the script does not create or delete someone else's device:

```sh
node scripts/record-compatibility.mjs --kind ios --source /path/to/ios --ref RELEASE_COMMIT --version 1.11.0 --framework /path/to/LibDataChannel.xcframework --simulator OWNED_UDID --work /path/to/temp
```

These native commands both capture that release and replay the desktop recordings through its actual client code. They fail if replay fails. `--input /path/to/native-recording.json` imports an already generated native capture with matching kind/version. `--out` changes the fixture path. Add the new release ID to the required coverage list in `compatibility.test.mjs`, review the diff, then rerun the fast and relevant native checks. Keep the old fixtures.

The native repositories also have permanent replay tests and test-only copies of the desktop fixtures. After recording a new desktop, add `--sync-ios /path/to/ios-checkout --sync-android /path/to/android-checkout` to the same command to update those copies. These explicit sync flags write only their test fixture folders. The ordinary Android JVM suite and iPhone unit suite then test the current native session against every saved desktop conversation without depending on another repository.

### What this harness does not promise

A conversation tests the packets and state paths it records. It is not an exhaustive proof over every possible game, OS permission, view tree, sensor, purchase, TLS deployment or physical controller. The private relay source is not copied into this SDK and its deployment is not certified by these tests. Native capture/replay checks require native toolchains; ordinary Node tests do not build both mobile apps. Include the relevant native replay in release validation when changing a phone. Keep real-device and route tests for changes that affect those paths.
