# Unity Input System integration

![Puck Duel for Unity. The phone’s stick and Burst button sit beside the two-player air hockey match.](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/images/duel-cover.png)

**Try Puck Duel.** Import the sample from Package Manager, open PuckDuel.unity and press Play. Play against a bot or a friend using phones, gamepads or a shared keyboard. Use the list on either card to change input or play against a bot. Press X or tap Burst to dash toward the puck. See the [local co-op UX guide](https://github.com/controller-plus/examples/blob/main/docs/local-coop-ux.md). See [the sample](Samples~/PuckDuel/PuckDuel.cs) and [the reusable picker](Runtime/ControllerPlusPicker.cs).

Each phone becomes a regular Input System `Gamepad`. Full steps, versions and what was tested are in [Start a Unity game](../../docs/unity.md). Making a game in Unity Spark? Spark games can't load this package; see [Any game, no code](https://controller.plus/docs/no-code.html).

![Mira’s phone on the teal side and a wireless controller on the orange side](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/images/duel-pair.png)

The QR codes in these pictures open the [Puck Duel downloads](https://controller.plus/downloads#puck-duel). To join a match, scan the code in your own game.

Start a rally against the bot. When a friend connects a gamepad that Unity recognizes, they take the open side. Your paddle stays yours, the score stays put and a fresh serve gives them time to get ready.

## Install

**Prefer to start from a finished game?** Open [the complete Puck Duel Unity project](https://github.com/controller-plus/examples/tree/main/unity/PuckDuel). The package includes it as the Puck Duel sample, along with the side picker (`ControllerPlusPicker`).

1. Get `controller-plus-unity-<version>.tgz` (`https://controller.plus/downloads/controller-plus-unity-0.34.5.tgz`), or use this folder from an SDK checkout.
2. In Unity 6000.7: **Window → Package Management → Package Manager**, open the install (**+**) menu and choose **Install package from tarball…** ([Unity's steps](https://docs.unity.com/en-us/engine/6000.7/manual/packages-list/managing-packages-window/upm-ui-actions/upm-ui-tarball)), or **Install package from disk…** and pick this folder's `package.json`. (Unity 2021.3 labels these **Window → Package Manager**, **Add package from tarball…** and **Add package from disk…**; we did not run that Editor.) Or add `"plus.controller.input": "file:../controller-plus-unity-0.34.5.tgz"` to `Packages/manifest.json`; the path is relative to the `Packages` folder, and Unity does not accept a web address there. `node scripts/unity-install.mjs --project <project> --tarball <file>` writes that one line for you, keeps the rest of the manifest and can be run again.
3. Do not add or pin `com.unity.inputsystem`. The package asks for 1.7.0 or newer; Unity 6000.7 uses the Input System inside the Editor (6.7.0) and ignores a registry pin to 1.7.0. A local `file:` copy of Input System 1.x overrides it and does not compile there, so remove such a line. An existing compatible Input System is never downgraded.
4. Set **Active Input Handling** to Input System Package (New) or Both (Project Settings, Player). A blank 3D project uses the old Input Manager. Nothing in this package changes it silently.
5. In Package Manager (**Window → Package Management → Package Manager** in Unity 6000.7), open **Samples** and import **Phone Dots**. Open `PhoneDotsScene` and press Play: it opens a Controller+ room and draws a join code and QR. Nothing to wire. Import **Add phones to an existing game** for `PhoneSeats`, a component you can drop into a game you already have.

## Use

`ControllerPlusLobby` opens a room for you. `OpenRoom` is the opt-in: nothing contacts the relay until you call it, and the game and each phone then need internet access to the relay. A phone's camera opens the QR's link, and its page offers **Join in your browser**, so players need no app; the typed code is for the Controller+ app.

```csharp
var lobby = gameObject.AddComponent<ControllerPlusLobby>();   // adds ControllerPlusInput too
lobby.OpenRoom("my-game", "My Game", 4);                      // optional 4th argument: another relay origin
// lobby.JoinCode, lobby.QRTexture and lobby.JoinURL are for the players. lobby.Input is the ControllerPlusInput.
```

Leaving Play mode, destroying the object and `CloseRoom()` end the room in the background without blocking a frame; quitting your game is never vetoed. If the whole process or the network disappears before anyone has joined, no cleanup can run, and the hosted relay ends a room with nobody connected and no seated players after about five minutes.

A host you run yourself is a separate path: `hub.Connect(endpoint, roomId, temporaryHostToken)` with values your own host supplies at run time. Keep host tokens out of scenes, prefabs and source. Show only the player join QR.

Seats are the strings in `ControllerJoined`, `ControllerLeft` and `ControllerRemoved`. A seat ID stays the same when a phone drops and resumes, so key your player objects by it. Target one phone with `hub.Rumble(seat, ...)` or `hub.PlayFeedback(seat, "ui.confirm")`.

Phones also appear in `Gamepad.all`: an action bound to `<Gamepad>` hears every phone. Pair each Gamepad with your `PlayerInput` or `InputUser` for one player per phone. Physical controllers keep using Unity's normal input path. `Remap` changes button positions; use Input System processors and rebinding for the rest.

## Phone input over WebRTC

The complete Puck Duel Unity project includes the setup. To enable it in your desktop game, use the current Controller+ Input package from this folder. In Package Manager install **com.unity.webrtc** by name, version **3.0.0**. Set the option before opening a relay room.

```csharp
var lobby = gameObject.AddComponent<ControllerPlusLobby>();
var hub = gameObject.GetComponent<ControllerPlusInput>();
hub.EnablePeerInput = true;
lobby.OpenRoom("my-game", "My Game", 4);
```

The optional adapter targets the editor and desktop players. The relay handles joining, controller settings and signaling. Each compatible phone can then send input over its own data channel and receive vibration there. No microphone or camera is needed. On macOS, explain local network access in the player’s `NSLocalNetworkUsageDescription` and allow it when prompted to try a LAN connection.

Check `hub.CanOfferPeers` for support and `hub.HasPeerInput(playerId)` for the current input path. A WebRTC connection can use a direct route or TURN. Check the phone for its route. `hub.PeerPingMs(playerId)` is nullable and only available when the phone reports a measurement. Keep reading the same Gamepad across path changes. If the package is absent or a peer connection cannot open, input continues over the room socket.

Poll the picker every frame. Send one `Pulse` when an impact starts. A stronger hit can replace a weaker one, while repeats cannot extend the original motor deadline. Call `StopFeedback()` on the picker on pause.

![Mira uses Burst from the left. The player on the gamepad defends the right goal with the score at 2 to 1.](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/assets/puck-duel/duel-rally.png)

## Analog movement

Read `picker.Move(side)` each frame and multiply by your top speed. Keep the length of the vector. Normalizing it turns a gentle push into a sprint. A touch stick already has a quiet center, so the picker reads the full value from direct phones. Keyboard directions and the D-pad still give full speed.

Physical pads and desktop virtual pads use Unity’s stick settings by default. Set `picker.GamepadDeadzone = 0.04f` for a small radial dead zone within this picker, as in Puck Duel. Raise it if a worn stick drifts. Set it back to `null` to use Unity’s settings. This does not change other input actions or the project’s Input System settings.

## Player lifecycle

`Roster` returns a detached read-only list of `Player` entries: `Id`, `Name`, `Connected` and `Reserved`. A listed, disconnected seat is reserved. Use IDs for assignment and names for display.

```csharp
hub.ControllerJoined += (id, pad) => PairPhone(id, pad);
hub.ControllerLeft += id => PausePhone(id);
hub.ControllerResumed += (id, pad) => ResumeRound(id);
hub.ControllerRemoved += id => ReleaseSeat(id);
hub.RosterSnapshot += players => DrawRoster(players);
hub.RosterChanged += players => DrawRoster(players);
hub.InvitationChanged += (token, joinURL) => RefreshInvitation(token, joinURL);
hub.Connect(endpoint, roomId, temporaryHostToken);
```

`ConnectionError(message)` reports a host that refused the session, and the first failed attempt to reach the host (for example a wrong endpoint or a host that is not running). Its message suits players; each of these cases also writes one warning with the details to the Console. After `unauthorized` or `room_expired` the component closes and does not retry: read the host's new credentials and call `Connect` again (this works; earlier versions threw).

These callbacks belong to your game. `ControllerJoined` still fires on every activation, including resume and host return. A held button that comes back after silence (the host marks it `recovered`), a focus change or a host reconnect is not a new press: the new Gamepad keeps that button up until the phone reports it released. A phone that leaves and returns still holding a button presses once on its new Gamepad, as in the Node host. Rebind the new Gamepad there. `ControllerResumed` adds a notification for a known seat; do not create a second player from it. `ControllerLeft` removes active input once. It keeps the server seat. `ControllerRemoved` frees the seat after it disappears from the roster. The wire frame does not distinguish manual removal from expiry.

`ConnectionChanged(true)` means commands can be queued. `RosterSnapshot` follows the first valid roster on every connection, including an empty roster. `RosterChanged` also reports later snapshots and local disconnects. On host loss, Gamepads are neutralized and removed, while known roster IDs become locally disconnected. Their server status is unknown until the next snapshot. Returning phones create new Gamepads and missing IDs emit removed. `PhoneGamepads` contains active mapped phones only, with a maximum of 32.

`RemovePlayer(id)` queues a seat removal and returns false if the host is not ready or its command queue is full. True is not a server acknowledgement. Wait for `ControllerRemoved`. Removal rotates the invitation. `InvitationChanged(token, joinURL)` carries the developer host's new URL; a relay can send only a token, leaving the URL empty. Rebuild that URL from your configured player origin and room. `InvitationToken` and `JoinURL` hold the latest received change. Initial invitations, and changes missed during an outage, must come from current host credentials.

## Views and feedback

`SetPrivateView(id, PrivateView)` targets one phone and returns true when the view was queued. False means an invalid field (for example a button label over 12 characters), a host that is not ready or a full queue. The fixed type supports kind, title, hint, text, role, clue, phase, choices and submitted, plus optional `id`, `playerLabel`, `layout`, `move`, `buttons`, `start` and `captions`. Use `CompactButton[]` for one to four positional face buttons with labels up to 12 characters, and `IReadOnlyDictionary<string, string>` for captions. `id` is 1–64 characters; omit it with null. It has no arbitrary-field, surface or instruments property. Send richer views from your Node host. `PlayerEventJson` still forwards raw game events; validate each action against the player and phase.

`Instruments(id, IReadOnlyDictionary<string, object> patch)` patches gamepad readouts separately from that view type. For example, `hub.Instruments(id, new Dictionary<string, object> { { "lcd", new[] { "LAP 2/3" } }, { "rpm", 0.8f }, { "shift", null } });`. It validates `rpm`, `shift`, `stall`, `lcd` and `attitude` using the [game readout limits](https://controller.plus/docs/input-api.html#gamepad-wheel-flight-and-remote). Use another dictionary with `roll` and `pitch` for attitude. Null removes a field. False means invalid arguments or the command could not be queued; true is not a server acknowledgement. The host merges patches into its saved gamepad view, coalesces phone updates at 20 Hz and sends the final value. Unknown seats and non-gamepad views ignore valid patches. A full view replaces readouts.

`PlayFeedback(id, cue, volume = 1, requestId = null)`, `Rumble(id, low, high, durationMs = 150, requestId = null)` and `StopFeedback(id, channel = "all", requestId = null)` accept request IDs. `FeedbackResult(playerId, requestId, status)` forwards valid phone receipts, which also remain in `PlayerEventJson`. Status is played, fallback, unavailable or rate_limited. It does not prove physical sound or vibration. `RegisterFeedbackCatalog(FeedbackCue[])` registers up to 32 custom cues, each with an `id`, a built-in `fallback`, and an optional `pattern` and `sound`. It returns true when queued. `Haptic` remains available for older callers.

Readout calls merge before entering the socket queue, with at most 32 player slots, 20 updates per second per player and 100 in total. The command queue holds up to 112 normal frames and 16 priority frames for stops, removal and pongs. A rolling send budget leaves capacity for priority traffic. Native sends await completion; WebGL checks buffered UTF-8 bytes and retries queued frames after pressure clears. Reconnect and close clear pending output.

Commands are queued only while ready and discarded on host loss. Restore current views and catalogs after reconnect. `Close()` clears network seats and input devices. Stale samples release after one second. Connection generations reject old frames; focus loss releases input. `pauseOnFocusLoss` is optional and false by default. The game owns run-in-background and Input System background settings: for a built game turn on Run In Background, and if phone input stops while another window has focus, set the Input System's Background Behavior to Ignore Focus (Project Settings → Input System Package → Settings).

The package includes native .NET WebSockets and a WebGL bridge. WebGL needs a reachable endpoint compatible with the page's HTTPS security: a page served over https must use a `wss://` endpoint, otherwise the browser refuses it and `ConnectionError` says so. A WebGL build cannot read a session file; hand it a runtime credential from your own server. The host must also allow the page: a browser sends the game page's origin, and a `ControllerHost` accepts only its own origin unless you list the page in `allowedOrigins` (otherwise the socket closes and the Console says so). GameObject names do not matter: WebGL callbacks reach each component through a private receiver, so same-named or renamed objects are fine, also under High managed stripping. This integration creates devices inside the game.

## Timing, motion and surface patches

The host hello offers the four SDK extensions. `Features` returns the accepted names, or an empty collection for an older host. `InputReceived(playerId, controls, time)` exposes each accepted sample with detached arrays and monotonic milliseconds in `ControllerPlusInput.NowMilliseconds`'s clock (Stopwatch). `Clock(playerId)` returns `ClockEstimate` with `OffsetMs`, `JitterMs` and `Samples`, or null while unknown. Input System state delivery keeps its normal Unity timing; use `InputReceived`'s time for rhythm judgments.

Input times use the receiving game's monotonic milliseconds. For a relay, the adapter maps the phone's `at`; for a direct Node host, it maps the already-converted `time` from Node's clock. The direct route's offset and jitter therefore describe the Node-to-engine clock mapping, not the phone's original clock. Estimates retain up to 128 fresh samples from ten seconds, use the smallest arrival delay and report the 90th-percentile excess as jitter. Repeated sequences do not add samples; uint32 stamps and uint16 sequences unwrap. Resume and host loss clear the estimate. Untimed inputs use arrival time.

The fastest delivery delay remains in this one-way estimate. For rhythm scoring, collect tap-minus-beat differences, take their median and subtract that signed bias from later tap times. Calibrate per player/device, reject implausible scoring windows and recalibrate after reconnect. See [timing and calibration](https://controller.plus/docs/recipes.html#rhythm-timing-and-calibration).

`Status(playerId, MotionState)` exposes `Tilt` and `Receiving`; the same immutable value appears in `Roster` entries' `Motion`. It is null until reported and clears on leave/host loss. `ViewResult(playerId, id, status)` reports `shown`, `fallback` or `unsupported` for views with an ID. These are phone-reported diagnostics, not game-rule acknowledgments.

`PatchSurface(playerId, SurfacePatch)` accepts `Surface`, optional `Parts` and `Keys`. Each group is an `IReadOnlyDictionary<string, IReadOnlyDictionary<string, object>>` mapping target IDs to changed fields. For example:

```csharp
hub.PatchSurface(id, new ControllerPlusInput.SurfacePatch {
    Surface = "round-1",
    Parts = new Dictionary<string, IReadOnlyDictionary<string, object>> {
        { "score", new Dictionary<string, object> {
            { "text", "Perfect" }, { "sub", "Next question" }, { "title", null },
            { "meter", new Dictionary<string, object> { { "value", 3 }, { "max", 10 } } },
            { "flash", new Dictionary<string, object> { { "text", "Correct" }, { "tone", "good" }, { "id", "answer-3" } } }
        } }
    }
});
```

It checks the display-only [patch fields and limits](https://controller.plus/docs/protocol.html#surface-patches). The host validates targets and the merged budget, saves the view, coalesces updates to 20 Hz with a trailing send and sends full views to older phones. True means queued, not server acceptance. False includes a host that did not negotiate surface-patch; send the game's current full view through that older host. Restore current views after host reconnect. The fixed Unity view type has no surface builder, so create the initial surface on Node.

Surface text limits count UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. Surface full views created on Node report `surface_text_too_long` before capping over-limit fields. Over-limit patches return false without truncation. Compact gamepad button labels retain their separate limit.

The single `surface-patch` feature includes LCD `sub`, `meter` and `flash`. Supply nested objects as `IReadOnlyDictionary<string, object>`. Meter fields are optional `label`, finite numeric `value` in 0–1e9 and `max` in 1–1e9. Flash fields are optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Each object replaces the whole field; partial or empty objects use full-view defaults. Null clears the whole field, omitted fields stay unchanged, and nested null values or unknown fields reject. Patches allow at most 160 targets and 14,000 UTF-8 bytes. Numeric serialization uses invariant culture.

## What has been tested

Editor 6000.7.0f1 on macOS (Apple silicon) is the only version run. Two scripts repeat what ran, from the SDK root. Both need a licensed Editor and none opens another project.

- `node scripts/unity-install-check.mjs --unity <Unity.app>/Contents/MacOS/Unity`: a blank project in a path with spaces, the packed `.tgz` installed through Package Manager, both samples imported through Package Manager's own sample API, then the imported Phone Dots scene played against a local room relay and two phone sessions, then once more with a session file. It also checks that no host or join token landed in Assets, ProjectSettings or the manifest. Ports 49230 and 49231 by default.
- `node scripts/unity-smoke.mjs --unity <Unity.app>/Contents/MacOS/Unity` (see its header; ports 49090 and 49091) runs the package against a local Node `ControllerHost` and two phone sessions: two distinct Gamepads with stable IDs, per-phone sticks and presses, a held button that returns after silence, a dropped and resumed phone, a lost and restored host connection, seat removal with a rotated invitation, a refused session and a new `Connect`.

- `node scripts/unity-player-acceptance.mjs --unity-mac <Unity.app>/Contents/MacOS/Unity [--unity-cross <Unity.app>/Contents/MacOS/Unity] [--tarball FILE]` (see its header; ports 49260 and up): the package comes only from a `.tgz` (yours, or one packed from the committed files), the imported Phone Dots scene is built as macOS, Windows x64 and Linux x86_64 players, and the macOS arm64 Mono player runs in a real window against a local room relay. It checks screenshots of the window (the QR in one decodes to the invitation the phones use), two simulated phone sessions, one synthetic normal Gamepad kept intact, pause and resume, a private view and feedback reaching only their target, and the room ending (its `--size 640x360` and `960x540` runs cover small and large windows). The Windows x64 and Linux x86_64 players are cross-built and inspected, not executed.

The `-batchmode -nographics` Editor runs cannot show the Game view; the drawing (QR, caption, cards) was checked in the real macOS player's screenshots instead.

Not tested: the **Controller+ → Phone Dots** menu items (they need a person to confirm a dialog), the on-screen Active Input Handling message, other Unity versions (the declared range is 2021.3 or newer; versions between 2021.3 and 6000.3 resolve the Input System from Unity's registry, untested), running a Windows x64 or Linux x86_64 player, Intel Macs, browsers other than Chrome, `wss://` pages, real phones, physical gamepads and rumble hardware. WebGL: `node scripts/unity-webgl-smoke.mjs --unity <Unity.app>/Contents/MacOS/Unity --work <dir> --inputsystem-version <bundled version> [--stripping high]` builds a WebGL player (needs the Editor's WebGL Build Support module) from this package and Phone Dots with `Tests~/WebGLFixture`, serves it locally, opens it in headless Chrome with a fresh profile and drives it with a Node host and two phones over the Chrome DevTools protocol. The fixture passes the host credential in the page address fragment, which no web server receives; it is test code, not a pattern for a public download. `tests/unity-webgl-bridge.test.mjs` is a separate JavaScript-only harness. The readout, surface-patch, feedback and view helpers compile in that Editor but the smoke test does not call them.
