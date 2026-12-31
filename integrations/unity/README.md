# Unity Input System integration

![Puck Duel for Unity. The phone’s stick and Burst button sit beside the two-player air hockey match.](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/images/duel-cover.png)

**Try Puck Duel.** Import the sample from Package Manager, open PuckDuel.unity and press Play. Play against a bot or a friend using phones, gamepads or a shared keyboard. Use the list on either card to change input or play against a bot. Press X or tap Burst to dash toward the puck. See the [local co-op UX guide](https://github.com/controller-plus/examples/blob/main/docs/local-coop-ux.md). See [the sample](Samples~/PuckDuel/PuckDuel.cs) and [the reusable picker](Runtime/ControllerPlusPicker.cs).

Each phone becomes a regular Input System `Gamepad`. A game can also turn a phone into a light gun, a racket, a steering wheel, a flight stick, a drawing pad, a keypad or a private screen, and read [how it moves](#motion). Full steps, versions and what was tested are in [Start a Unity game](../../docs/unity.md). Making a game in Unity Spark? Spark games can't load this package; see [Any game, no code](https://controller.plus/docs/no-code.html).

![Mira’s phone on the teal side and a wireless controller on the orange side](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/images/duel-pair.png)

The QR codes in these pictures open the [Puck Duel downloads](https://controller.plus/downloads#puck-duel). To join a match, scan the code in your own game.

Start a rally against the bot. When a friend connects a gamepad that Unity recognizes, they take the open side. Your paddle stays yours, the score stays put and a fresh serve gives them time to get ready.

## Install

**Prefer to start from a finished game?** Open [the complete Puck Duel Unity project](https://github.com/controller-plus/examples/tree/main/unity/PuckDuel). The package includes it as the Puck Duel sample, along with the side picker (`ControllerPlusPicker`).

1. Get `controller-plus-unity-<version>.tgz` (`https://controller.plus/downloads/controller-plus-unity-0.45.0.tgz`), or use this folder from an SDK checkout.
2. In Unity 6000.7: **Window → Package Management → Package Manager**, open the install (**+**) menu and choose **Install package from tarball…** ([Unity's steps](https://docs.unity.com/en-us/engine/6000.7/manual/packages-list/managing-packages-window/upm-ui-actions/upm-ui-tarball)), or **Install package from disk…** and pick this folder's `package.json`. (Unity 2021.3 labels these **Window → Package Manager**, **Add package from tarball…** and **Add package from disk…**; we did not run that Editor.) Or add `"plus.controller.input": "file:../controller-plus-unity-0.45.0.tgz"` to `Packages/manifest.json`; the path is relative to the `Packages` folder, and Unity does not accept a web address there. `node scripts/unity-install.mjs --project <project> --tarball <file>` writes that one line for you, keeps the rest of the manifest and can be run again.
3. Do not add or pin `com.unity.inputsystem`. The package asks for 1.7.0 or newer; Unity 6000.7 uses the Input System inside the Editor (6.7.0) and ignores a registry pin to 1.7.0. A local `file:` copy of Input System 1.x overrides it and does not compile there, so remove such a line. An existing compatible Input System is never downgraded.
4. Set **Active Input Handling** to Input System Package (New) or Both (Project Settings, Player). A blank 3D project uses the old Input Manager. Nothing in this package changes it silently.
5. In Package Manager (**Window → Package Management → Package Manager** in Unity 6000.7), open **Samples** and import **Phone Dots**. Open `PhoneDotsScene` and press Play: it opens a Controller+ room and draws a join code and QR. Nothing to wire. Import **Add phones to an existing game** for `PhoneSeats`, a component you can drop into a game you already have.

## Use

`ControllerPlusLobby` opens a room for you. `OpenRoom` is the opt-in: nothing contacts the relay until you call it, and the game and each phone then need internet access to the relay. A phone's camera opens the QR's link, and its page offers **Join in your browser**, so players need no app; the typed code is for the Controller+ app.

```csharp
var lobby = gameObject.AddComponent<ControllerPlusLobby>();   // adds ControllerPlusInput too
lobby.OpenRoom("my-game", "My Game", 4);                      // opens on the nearest Controller+ relay; a 4th argument names one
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

Being connected is not enough to use a direct link: it also has to be quicker. A direct route can lead out of the house and back, for example behind a phone's hotspot or a VPN. The hub measures the way through the relay too, and a phone changes back to the room socket when its direct link answers more than 15 ms later than the relay twice in a row. Nothing in the game has to react.

**Managed Stripping.** Nothing in your code refers to the assembly with the WebRTC adapter, so the linker would leave it out of the player, and every phone would quietly go through the relay. The package marks the assembly with `AlwaysLinkAssembly`. After a build, look for `ControllerPlus.WebRTC.dll` and `Unity.WebRTC.dll` in the player's `Managed` folder, and check `hub.HasPeerInput(playerId)` once in the finished program. A Mono player for Linux also needs `libwebrtc.so` in `Plugins/x86_64`.

**The Mac's firewall.** With the macOS firewall switched on, an unsigned build has to wait until somebody answers "Do you want the application to accept incoming network connections?". Phones can still join and play meanwhile. Until the answer, macOS takes a second to close each connection. The package does that apart from the game, so nothing stands still when a phone leaves. macOS normally allows a signed and notarized game without asking.

**Quitting.** Call `hub.EndBeforeQuit()` in `OnApplicationQuit`. It says goodbye to the phones and closes the room within 400 ms, so nobody holds a phone that still waits for the game.

**How much you can send.** A room accepts up to 128 outgoing messages in a second, and 32 more for priority messages such as rumble. Messages beyond that wait for their turn. When 112 are waiting, the call returns false and the message is not sent. With eight phones, send a view only when its content changes.

Poll the picker every frame. Send one `Pulse` when an impact starts. A stronger hit can replace a weaker one, while repeats cannot extend the original motor deadline. Call `StopFeedback()` on the picker on pause.

![Mira uses Burst from the left. The player on the gamepad defends the right goal with the score at 2 to 1.](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/assets/puck-duel/duel-rally.png)

## Analog movement

Read `picker.Move(side)` each frame and multiply by your top speed. Keep the length of the vector. Normalizing it turns a gentle push into a sprint. A touch stick already has a quiet center, so the picker reads the full value from direct phones. Keyboard directions and the D-pad still give full speed.

Physical pads and desktop virtual pads use Unity’s stick settings by default. Set `picker.GamepadDeadzone = 0.04f` for a small radial dead zone within this picker, as in Puck Duel. Raise it if a worn stick drifts. Set it back to `null` to use Unity’s settings. This does not change other input actions or the project’s Input System settings.

## Player lifecycle

`Roster` returns a detached read-only list of `Player` entries: `Id`, `Name`, `Connected`, `Reserved`, `Motion`, `App`, `Connection` and `Supports(feature)`. A listed, disconnected seat is reserved. Use IDs for assignment and names for display.

`App` has the phone's `Platform` (ios, android or web) and `Version`, and is null when the host does not send them. `Connection` has its `Route`, `Network` and `PingMs` as the phone last reported them; `PhoneConnectionChanged(playerId, connection)` tells each new report, at most one every two seconds. Show them to help a player with a weak connection. Do not let them decide a score.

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

`SetPrivateView(id, PrivateView)` targets one phone and returns true when the view was queued. False means an invalid field (for example a button label over 12 characters), a host that is not ready or a full queue. The fixed type supports kind, title, hint, text, role, clue, phase, choices and submitted, plus optional `id`, `playerLabel`, `playerColor`, `layout`, `move`, `buttons`, `start` and `captions`. Use `CompactButton[]` for one to four positional face buttons with labels up to 12 characters, and `IReadOnlyDictionary<string, string>` for captions. `id` is 1–64 characters; omit it with null. For Remotes, wheels, flight sticks and controllers of your own, use [`SetView`](#guns-wheels-keypads-and-private-screens). `PlayerEventJson` still forwards raw game events; validate each action against the player and phase.

`Instruments(id, IReadOnlyDictionary<string, object> patch)` patches gamepad readouts separately from that view type. For example, `hub.Instruments(id, new Dictionary<string, object> { { "lcd", new[] { "LAP 2/3" } }, { "rpm", 0.8f }, { "shift", null } });`. It validates `rpm`, `shift`, `stall`, `lcd`, `attitude` and `charge` using the [game readout limits](https://controller.plus/docs/input-api.html#gamepad-wheel-flight-and-remote). Use another dictionary with `roll` and `pitch` for attitude, and one with a level from 0 to 1 per button for charge: `new Dictionary<string, object> { { "face.south", 0.65f } }`. Null removes a field. False means invalid arguments or the command could not be queued; true is not a server acknowledgement. The host merges patches into its saved gamepad view, coalesces phone updates at 20 Hz and sends the final value. Unknown seats and non-gamepad views ignore valid patches. A full view replaces readouts.

`PlayFeedback(id, cue, volume = 1, requestId = null)`, `Rumble(id, low, high, durationMs = 150, requestId = null)` and `StopFeedback(id, channel = "all", requestId = null)` accept request IDs. `FeedbackResult(playerId, requestId, status)` forwards valid phone receipts, which also remain in `PlayerEventJson`. Status is played, fallback, unavailable or rate_limited. It does not prove physical sound or vibration. `RegisterFeedbackCatalog(FeedbackCue[])` registers up to 32 custom cues, each with an `id`, a built-in `fallback`, and an optional `pattern` and `sound`. It returns true when queued. `Haptic` remains available for older callers.

Readout calls merge before entering the socket queue, with at most 32 player slots, 20 updates per second per player and 100 in total. The command queue holds up to 112 normal frames and 16 priority frames for stops, removal and pongs. A rolling send budget leaves capacity for priority traffic. Native sends await completion; WebGL checks buffered UTF-8 bytes and retries queued frames after pressure clears. Reconnect and close clear pending output.

Commands are queued only while ready and discarded on host loss. Restore current views and catalogs after reconnect. `Close()` clears network seats and input devices. Stale samples release after one second. Connection generations reject old frames; focus loss releases input. `pauseOnFocusLoss` is optional and false by default. The game owns run-in-background and Input System background settings: for a built game turn on Run In Background, and if phone input stops while another window has focus, set the Input System's Background Behavior to Ignore Focus (Project Settings → Input System Package → Settings).

The package includes native .NET WebSockets and a WebGL bridge. WebGL needs a reachable endpoint compatible with the page's HTTPS security: a page served over https must use a `wss://` endpoint, otherwise the browser refuses it and `ConnectionError` says so. A WebGL build cannot read a session file; hand it a runtime credential from your own server. The host must also allow the page: a browser sends the game page's origin, and a `ControllerHost` accepts only its own origin unless you list the page in `allowedOrigins` (otherwise the socket closes and the Console says so). GameObject names do not matter: WebGL callbacks reach each component through a private receiver, so same-named or renamed objects are fine, also under High managed stripping. This integration creates devices inside the game.

## Guns, wheels, keypads and private screens

`ControllerPlusView` writes a view and `SetView` sends it to one phone. A value a phone could not use throws an `ArgumentException` that names the field, so a mistake shows the first time the line runs.

```csharp
// A gun with two keys. aimAt tells the player where to point while they line up.
hub.SetView(id, ControllerPlusView.Remote(new[] { "Fire", "Reload" }, "Shooting gallery", hold: "point", aimAt: new AimSpot(.5, .5)));

// A steering wheel. The player may switch to the gamepad.
hub.SetView(id, ControllerPlusView.Gamepad("Racing", motion: "steering", modes: new[] { "wheel", "gamepad" },
    instruments: new ViewInstruments { Lcd = new[] { "LAP 1/3" }, Rpm = .4 }));

// A flight stick.
hub.SetView(id, ControllerPlusView.Gamepad("Biplanes", motion: "flight", modes: new[] { "flight", "gamepad" }));

// Two sticks with L and R: run with one thumb, aim with the other.
hub.SetView(id, ControllerPlusView.Gamepad("Graveyard", parts: ("stick", "stick", "lr"), completeControls: true,
    captions: new Dictionary<string, string> {
        ["stick.left"] = "RUN", ["stick.right"] = "AIM", ["shoulder.left"] = "ROLL", ["shoulder.right"] = "FIRE"
    }));

// A keypad with its own screen. Each key arrives in PlayerEvent under the name given here.
hub.SetView(id, ControllerPlusView.Surface("safe", ControllerPlusView.Column(
    ControllerPlusView.Lcd("Safe", "Enter the code", id: "code"),
    ControllerPlusView.Keys(
        ControllerPlusView.Key("1", "digit", ControllerPlusView.Payload(("n", 1))),
        ControllerPlusView.Key("2", "digit", ControllerPlusView.Payload(("n", 2))),
        ControllerPlusView.Key("OPEN", "open", color: "#d93a3f")))));

// Back to a gamepad.
hub.SetView(id, ControllerPlusView.Gamepad("Menu", modes: new[] { "gamepad" }));

// Every view can carry the player's own name and color: the edge around the phone's controller lights up in it.
hub.SetView(id, ControllerPlusView.Gamepad("Racing", playerLabel: "P1 TEAL", playerColor: "#22c7b8"));

// In the Android app, volume up presses the bottom face button too, and volume down the right one. Other phones ignore it.
hub.SetView(id, ControllerPlusView.Gamepad("Rooftops", completeControls: true, volumeKeys: ("face.south", "face.east")));
```

![A phone with a stick for RUN on the left, a stick for AIM on the right, ROLL on L and FIRE on R](https://raw.githubusercontent.com/controller-plus/sdk/main/docs/images/two-sticks.webp)

The Graveyard example on a phone. `parts` picks what lies under each thumb and on top. [All parts](../../docs/input-api.md#choose-the-sticks-buttons-and-shoulders).

| View | What the game reads |
| --- | --- |
| Remote | Its keys are `buttonSouth` and `buttonEast`. With `stick: true` it has a small stick, `leftStick`. For a crosshair, use [its motion](#aim-at-the-screen). |
| Two sticks | `leftStick` and `rightStick`, L and R are `leftShoulder` and `rightShoulder`, START is `startButton`. |
| Wheel | Steering is `leftStick.x`, gas `rightTrigger`, brake `leftTrigger`. |
| Flight stick | Roll is `leftStick.x`. Pulling back to climb makes `leftStick.y` negative, like pulling a stick down. Throttle is `rightStick.y` upward, or `rightTrigger`. |
| Surface | [`PlayerEvent`](#swings-keys-and-drawings), or an ordinary gamepad button for a key made with `button`. |

**A phone stays a gun or a wheel until a view names another mode.** Give the view that ends a minigame its `modes`. `Remote` adds `remote` and `gamepad` by itself. When a menu gives way to a match, change `phase`: the phone then lets go of every button the player still holds.

Build a surface from `Row`, `Column`, `Lcd`, `Keys`, `Canvas`, `Keyboard`, `Trackpad` and `Spacer`. [Custom controllers](https://controller.plus/docs/custom-controllers.html) shows each part. Keep the surface's `id` while only words, scores or timers change, so typing and drawings stay. `SetView` also takes a view you write yourself: a JSON object with a `kind`, on one line, up to 14,000 bytes. It returns false and says why in the Console when the view is not one.

## Motion

`MotionReceived(playerId, sample)` raises every reading of a phone in order, up to about 120 a second for each phone, without making garbage. A `MotionSample` has the phone's turn (`qx`, `qy`, `qz`, `qw`), `gyro` in radians a second, `accel` in g without gravity, the buttons held at that moment and its `Time`, on the same clock as `InputReceived`. `sample.Pressed(0)` is the first key; it shows a press one frame before the Gamepad does. `TryGetMotion(playerId, out sample)` gives the newest one, and returns false when the phone sends none.

The units are those of a phone in Remote mode. Wheel and Flight turn tilt into the sticks for you. To turn a Unity object with the phone, use `((PhonePose)sample).ToUnity()`: its forward is the top edge of the phone and its up comes out of the glass.

## Aim at the screen

`ControllerPlusPoseTrack` keeps the last half second of one phone's poses on your game's clock. `ControllerPlusAim` turns a pose into a spot of the screen, for a phone held like a gun, flat like a TV remote or upright. The player lines up first: a shot at the middle of the screen, then one at each of the four `ControllerPlusAim.AimCorners`.

```csharp
var tracks = new Dictionary<string, ControllerPlusPoseTrack>();   // one track for each phone
hub.ControllerJoined += (id, pad) => tracks[id] = new ControllerPlusPoseTrack();
hub.MotionReceived += (id, sample) => tracks[id].Record(sample, Time.unscaledTimeAsDouble);
```

Then, for one phone:

```csharp
double now = Time.unscaledTimeAsDouble;

// In the frame of each line-up shot, keep the pose the phone was held in. A phone without motion has none.
PhonePose? held = track.HeldPose(now);
if (held.HasValue) shots.Add(held.Value);

// After the fifth: shots[0] is the middle, the others are the corners in the order of AimCorners.
AimLine line = ControllerPlusAim.AimBarrel(shots[0], shots[1], shots[3]) ?? AimLine.Top;
var corners = new AimAngles?[4];
for (int i = 0; i < 4; i++) corners[i] = ControllerPlusAim.RemoteAim(shots[i + 1], line);
AimScreen? screen = ControllerPlusAim.AimMap(corners, ControllerPlusAim.RemoteAim(shots[0], line), ControllerPlusAim.LeastScreen, 16 / 9.0);

// Every LateUpdate, when this frame's readings are in, the crosshair: x to the right and y down, from 0 to 1.
AimSpot? crosshair = ControllerPlusAim.AimPoint(screen, ControllerPlusAim.RemoteAim(track.PoseNow(now), line));

// In the frame of a trigger press, the spot the player meant.
AimSpot? hit = track.AimPointAt(track.PressTime(now) - ControllerPlusPoseTrack.Sight, screen, line);
```

Judge a hit against where the targets were at that same time. When `RemoteCentred` fires, call `track.DropPoses()`, wait 0.3 seconds and pass `ControllerPlusAim.RemoteAim(track.RecentPose(now), line)` to `ControllerPlusAim.AimCentre`: the player points at the middle of the screen while pressing CENTER.

`PoseNow` reads a little back in time so the crosshair stays smooth when Wi-Fi delivers readings in bunches. With 100 readings and 60 frames a second:

| Readings arrive | `PoseNow` reads back | Crosshair behind the hand, network included |
| --- | --- | --- |
| steadily, after 20 ms | 12 ms | 33 ms |
| together, every 60 ms | 40 ms | 63 ms |
| together, every 100 ms | 40 ms | 110 ms |

`PoseAt(time)` adds nothing. A shot is judged with the pose of its own moment, however late it arrived.

## Swings, keys and drawings

```csharp
hub.Swing += (id, swing) => Hit(id, swing.dir, swing.power, swing.Time);
hub.PlayerEvent += (id, name, payload) =>
{
    if (name == "digit") Type(id, JsonUtility.FromJson<Digit>(payload).n);   // [Serializable] class Digit { public int n; }
    else if (name == "stroke" && SurfaceStroke.TryParse(payload, out SurfaceStroke stroke)) Draw(id, stroke.points, stroke.color);
};
```

`PlayerEvent(playerId, name, payloadJson)` carries everything a player does besides the ordinary controls. `Swing`, `Flick` and `RemoteCentred` come with the moment they happened, in `NowMilliseconds`. Each class below has a `TryParse` that returns false for a payload that is not one.

| Event | Class |
| --- | --- |
| A key | `SurfaceKeyPress`: `target` from a `send` key, `gesture` for a hold or a double tap |
| A canvas | `SurfaceStroke`: `points` from 0 to 1, `color`, `width` and `stroke`; its undo is `SurfaceUndo` |
| A keyboard | `SurfaceText`; with `liveEvent`, `SurfaceTyping` for each edit |
| A trackpad | `SurfaceMove` for moving and scrolling, `SurfaceClick`, `SurfaceTouch` |
| `controller-mode` | `ControllerMode`: gamepad, remote, wheel or flight, and the hand |

Check that this player may do this now before you act on an event.

**When several people draw one picture,** `SetState` hands the lines drawn so far to every phone in the room. A canvas nobody has drawn on yet shows them, so give each turn a surface with a new `id`:

```csharp
hub.SetState("{\"canvas\":[{\"points\":[[0.1,0.2],[0.3,0.4]],\"color\":\"#22c7b8\",\"width\":4}]}");
```

Everybody can read the state, so secrets belong in a view for one phone. It is a JSON object on one line, up to 14,000 bytes. An empty list, `{"canvas":[]}`, wipes the canvas on every phone.

## Timing, motion state and surface patches

The host hello offers five SDK extensions. `Features` returns the accepted names, or an empty collection for an older host. `InputReceived(playerId, controls, time)` exposes each accepted sample with detached arrays and monotonic milliseconds in `ControllerPlusInput.NowMilliseconds`'s clock (Stopwatch). `Clock(playerId)` returns `ClockEstimate` with `OffsetMs`, `JitterMs` and `Samples`, or null while unknown. Input System state delivery keeps its normal Unity timing; use `InputReceived`'s time for rhythm judgments.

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

It checks the display-only [patch fields and limits](https://controller.plus/docs/protocol.html#surface-patches). The host validates targets and the merged budget, saves the view, coalesces updates to 20 Hz with a trailing send and sends full views to older phones. True means queued, not server acceptance. False includes a host that did not negotiate surface-patch; send the game's current full view through that older host. Restore current views after host reconnect. Show the surface first with `ControllerPlusView.Surface` and `SetView`; a part or key you want to patch needs an `id`.

Surface text limits count UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. `ControllerPlusView` cuts a longer text and writes a warning to the Console; a view from a Node host reports `surface_text_too_long`. Over-limit patches return false without truncation. Compact gamepad button labels retain their separate limit.

The single `surface-patch` feature includes LCD `sub`, `meter` and `flash`. Supply nested objects as `IReadOnlyDictionary<string, object>`. Meter fields are optional `label`, finite numeric `value` in 0–1e9 and `max` in 1–1e9. Flash fields are optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Each object replaces the whole field; partial or empty objects use full-view defaults. Null clears the whole field, omitted fields stay unchanged, and nested null values or unknown fields reject. Patches allow at most 160 targets and 14,000 UTF-8 bytes. Numeric serialization uses invariant culture.

## What has been tested

Editor 6000.7.0f1 on macOS (Apple silicon) is the only version run. Two scripts repeat what ran, from the SDK root. Both need a licensed Editor and none opens another project.

- `node scripts/unity-install-check.mjs --unity <Unity.app>/Contents/MacOS/Unity`: a blank project in a path with spaces, the packed `.tgz` installed through Package Manager, both samples imported through Package Manager's own sample API, then the imported Phone Dots scene played against a local room relay and two phone sessions, then once more with a session file. It also checks that no host or join token landed in Assets, ProjectSettings or the manifest. Ports 49230 and 49231 by default.
- `node scripts/unity-smoke.mjs --unity <Unity.app>/Contents/MacOS/Unity` (see its header; ports 49090 and 49091) runs the package against a local Node `ControllerHost` and two phone sessions: two distinct Gamepads with stable IDs, per-phone sticks and presses, a held button that returns after silence, a dropped and resumed phone, a lost and restored host connection, seat removal with a rotated invitation, a refused session and a new `Connect`.

- `node scripts/unity-player-acceptance.mjs --unity-mac <Unity.app>/Contents/MacOS/Unity [--unity-cross <Unity.app>/Contents/MacOS/Unity] [--tarball FILE]` (see its header; ports 49260 and up): the package comes only from a `.tgz` (yours, or one packed from the committed files), the imported Phone Dots scene is built as macOS, Windows x64 and Linux x86_64 players, and the macOS arm64 Mono player runs in a real window against a local room relay. It checks screenshots of the window (the QR in one decodes to the invitation the phones use), two simulated phone sessions, one synthetic normal Gamepad kept intact, pause and resume, a private view and feedback reaching only their target, and the room ending (its `--size 640x360` and `960x540` runs cover small and large windows). The Windows x64 and Linux x86_64 players are cross-built and inspected, not executed.

The `-batchmode -nographics` Editor runs cannot show the Game view; the drawing (QR, caption, cards) was checked in the real macOS player's screenshots instead.

Not tested: the **Controller+ → Phone Dots** menu items (they need a person to confirm a dialog), the on-screen Active Input Handling message, other Unity versions (the declared range is 2021.3 or newer; versions between 2021.3 and 6000.3 resolve the Input System from Unity's registry, untested), running a Windows x64 or Linux x86_64 player, Intel Macs, browsers other than Chrome, `wss://` pages, real phones, physical gamepads and rumble hardware. WebGL: `node scripts/unity-webgl-smoke.mjs --unity <Unity.app>/Contents/MacOS/Unity --work <dir> --inputsystem-version <bundled version> [--stripping high]` builds a WebGL player (needs the Editor's WebGL Build Support module) from this package and Phone Dots with `Tests~/WebGLFixture`, serves it locally, opens it in headless Chrome with a fresh profile and drives it with a Node host and two phones over the Chrome DevTools protocol. The fixture passes the host credential in the page address fragment, which no web server receives; it is test code, not a pattern for a public download. `tests/unity-webgl-bridge.test.mjs` is a separate JavaScript-only harness. The readout, surface-patch, feedback and view helpers compile in that Editor but the smoke test does not call them.

Motion, aiming, the view builders and player events are checked in a .NET console: against the web SDK's own functions, through the validators phones use, and through a room relay with eight simulated phones that send 100 readings a second each. They compile with Unity 6000.7.0f1's own options for the Editor and for desktop, iOS and WebGL players. They have also run in a macOS player with a light gun, a racket, a wheel, a flight stick and private screens: with the browser phone page in headless Chrome, and with eight simulated phones. They have not been tried on Windows or Linux, or with a phone in the hand.
