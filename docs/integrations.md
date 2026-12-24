# Engine integrations

Connect an engine to a developer-owned ControllerHost or a compatible relay with host credentials. Phones join with player authority. The adapters run inside your game and use its normal input system. They do not install OS gamepad drivers.

## Contents

- [Engine readiness](#engine-readiness)
- [Shared setup and lifecycle](#shared-setup-and-lifecycle)
- [Godot 4](#godot-4)
- [Unity](#unity)
- [Unreal Engine 5](#unreal-engine-5)
- [Python 3.10+](#python-3-10)
- [JVM (Java 11+)](#jvm-java-11)
- [Native C/C++](#native-c-c)
- [Lua, LuaJIT and LÖVE](#lua-luajit-and-löve)
- [.NET (MonoGame and FNA)](#net-monogame-and-fna)
- [Haxe on JavaScript](#haxe-on-javascript)
- [GameMaker](#gamemaker)
- [Construct 3](#construct-3)
- [Validation and packages](#validation-and-packages)

## Engine readiness

**Tested** means the engine or runtime named ran the adapter against a real local ControllerHost on the targets listed. **Beta** means the adapter ran with narrower evidence, or with none: read each entry for what ran and what did not. A listed target is not a promise about every export. Unless an entry says otherwise, phones in these checks were simulated SDK `Session` objects or headless browser pages.

- **Phaser: Tested.** Phaser 3.90.0 with Node 22.22.0 on macOS arm64. Two browser phones in headless Chrome exercised movement, dash, feedback messages, independent seats and resume. Start with [Phaser arena](phaser-arena.md).
- **Godot: Tested.** Godot 4.7.2 on macOS arm64. Headless add-on tests and the local desktop project passed with SDK `Session` phones, including QR texture decoding, both sticks, roster, feedback messages and resume. Native window rendering and exported macOS/Windows/Linux, Steam Deck and browser builds are untested. Start with [Godot](godot.md).
- **Python / pygame: Tested.** Python 3.14.6, pygame-ce 2.5.8, websocket-client 1.9.2, Node 22.22.0 and a matching C library on macOS 26.7 arm64. SDL dummy video/audio and headless Chrome tested phone movement, presses, private scores and resume. Python 3.10 syntax was checked; other Python versions and Windows/Linux execution are untested. Start with [pygame](python.md).
- **C/C++: Tested.** C99 static/shared builds with AppleClang 21.0.0 and CMake 4.3.1 on macOS arm64. C tests, sanitizer checks and the native starter with two SDK `Session` phones passed. Other compilers, operating systems and game-engine exports are untested. See [Native C/C++](#native-cc).
- **Unity: Beta.** The package declares Unity 2021.3 and Input System 1.7.0. Tested: Unity 6000.7.0f1 on macOS (Apple silicon) with Input System 6.7.0, the version that Editor bundles. `ControllerPlusLobby.OpenRoom` and the Phone Dots scene ran in the Editor against a local test relay and two simulated phones, and the Node-host direct `Connect` path still passes its 11 Editor checks. A real macOS arm64 Mono player window ran the imported scene: the QR in its screenshot decoded to the working invitation, two simulated phones and an independent normal Gamepad played separately, a phone paused and resumed, and rumble and a sound cue reached only the targeted phone; the room ended on close. A real WebGL player ran in headless Chrome with the Node host path (11 checks) and the lobby path, including High managed stripping and same-named or renamed components. Windows x64 and Linux x86_64 players were cross-built, not executed. Input System 1.7.0 does not compile on 6000.7 when forced as a local copy; use the bundled version there. Not tested: any other Editor version, including the declared 2021.3 minimum; Intel Macs; mobile players; other browsers; `wss://` pages; the hosted relay in production; physical phones, physical controllers and haptics hardware. Start with [Start a Unity game](unity.md).
- **Unreal: Beta.** The plugin targets Unreal Engine 5. No engine version, Editor build, packaged target or Enhanced Input play test is verified. See [Unreal Engine 5](#unreal-engine-5).
- **C/C++ session: Beta.** `integrations/native-session` is an optional C library (C++20, Boost.Beast, OpenSSL) with a C++ wrapper and an SDL3 gamepad adapter. Built on macOS arm64 with AppleClang, CMake 4.3.1, Boost 1.90, OpenSSL 3.6 and SDL 3.4.12. 15 tests pass against a real Node `ControllerHost` and SDK `Session` phones, and the 11 session tests also pass under ASan and UBSan. TLS was tested against a generated test CA. Relay room creation was tested against a local stand-in for the Room API. Not tested: Windows, Linux, SDL2, a public CA chain, the production relay. See the [native session README](../integrations/native-session/README.md).
- **Lua, LuaJIT and LÖVE: Beta.** Built on the native session library. On macOS arm64, LuaJIT 2.1 ran against a real `ControllerHost` and SDK `Session` phones, and Dot Dash ran in LÖVE 11.5 with two simulated phones in a Cocoa window (audio went to a null device). Stock Lua 5.4.9 passed 49 unit checks and three live session tests. Not tested: stock Lua 5.1 to 5.3, Windows, Linux, fused LÖVE games, physical phones, `wss://` from Lua. See the [Lua README](../integrations/lua/README.md).
- **JVM (Java 11+): tested with Node phones, Arc loop compile-checked.** JDK 21.0.9 (library built with `--release 11`), Gson 2.15.0 and Node 22.22.0 on macOS arm64. A real Node `ControllerHost` and SDK `Session` phones exercised join, two players, counted presses, resume, release on leave, stale recovery, reconnect, targeted feedback, wss with a throwaway certificate and a stand-in Room API. The Arc loop fixture compiled against the Arc classes in Mindustry v160.8. Gameplay inside Mindustry, LibGDX and the Maven build remain untested. Start with the [JVM README](../integrations/jvm/README.md).
- **.NET (MonoGame and FNA): Beta.** `ControllerPlus.Host` targets net8.0 and net10.0. The 23 host and session checks pass on .NET 10 and on the .NET 8.0.34 runtime against a real `ControllerHost` and SDK `Session` phones. The packed `.nupkg` restores and runs from a local folder. The MonoGame sample compiled and its adapter ran against a real `GamePadState` in a self test, but no MonoGame window was opened. The FNA adapter ran on .NET 8 against an FNA assembly built from its upstream tag; no FNA game was played. Not tested: `wss://` against a real TLS server, Windows, Linux, physical phones. Not on NuGet. See the [.NET README](../integrations/dotnet/README.md).
- **Haxe (JavaScript target): Beta.** Haxe 4.3.7 with Node 22 on macOS arm64. 46 hand-made unit checks, 12 Node end-to-end tests against a real `ControllerHost` and SDK `Session` phones, and 5 browser tests (compiled soccer page in headless Chrome, one real browser controller page and one `Session` phone) pass. Not tested: hxcpp, HashLink, JVM or any other Haxe target, the live relay route, haxelib install, physical phones. See the [Haxe README](../integrations/haxe/README.md).
- **GameMaker: Beta.** Desktop extension (C library) and HTML5 extension with one GML API and the Phone Dots project. 30 tests pass on macOS against a real `ControllerHost` and SDK `Session` phones, plus synthetic host frames for edge cases. Phone Dots also ran in the GameMaker Test VM (runtime 2024.14.4.268) with two simulated phones, and a real HTML5 export of it ran in headless Chrome through the launcher. Not tested: YYC, Windows and Linux libraries or exports, importing the `.yymps` into the IDE (it is unsigned), physical phones. Desktop has no `wss://`. See the [GameMaker README](../integrations/gamemaker/README.md).
- **Construct 3: Beta.** A Construct 3 add-on (SDK v2) and the Phone Dots sample project. Construct editor r506.4 installed the add-on, opened the sample, saved it and exported it to Web. The exported game ran in headless Chrome with two simulated phones: separate seats, targeted cue and rumble, a private question and its answer. 22 repository tests pass. Not tested: the editor's Preview, physical phones, HTTPS, hosted rooms, the Construct add-on store (nothing is submitted or approved). See the [Construct README](../integrations/construct/README.md).

The Phaser, Godot, Python and C checks were recorded on 6–7 November 2026, with SDK 0.2.3 and 0.3.0, and have not been repeated in those engines since. The Unity, JVM and 0.23.0 additions were checked in December 2026 on the 0.22.0 code that became 0.23.0. None of these checks establish physical-phone scanning, LAN reachability, sensor permission, physical controllers, audible sound or motor vibration. See [capabilities](capabilities.md) and [shipping](shipping.md).

**The route an engine game gets.** The engine packages speak the JSON protocol over a WebSocket; they do not open peer links. On your own `ControllerHost` on the same Wi-Fi that costs a few milliseconds and carries up to about 60 stick updates a second. Through the hosted relay ([the room API](protocol.md#room-api-on-the-relay)), every press travels to our server and back. The room opens on the nearest one: Europe, Canada or Singapore. The round trip depends on how far the players are from it. Browser games get peer links on top of either.

**Level loads.** Phones stay connected while your game loads a level and reads nothing for a while. When it continues, the newest input counts. In Unity, C#, Python, C, C++ and Lua, a press made more than a second earlier is not counted, so taps on a loading screen do nothing in the next level.

## Shared setup and lifecycle

Use `credentials().endpoint`, room and hostToken in the authorized engine process. Show only the player joinURL or QR. Keep host tokens out of scenes, prefabs, Blueprint defaults and source. Use IDs for seats and names for display.


| Event | Meaning |
| --- | --- |
| Join | A new seat is connected. |
| Leave | Phone input ended. The seat is kept for five minutes. |
| Resumed | A known seat returned. |
| Removed | The ID disappeared after manual removal or reservation expiry. |
| Invitation | The join token changed. Refresh the player QR. |


`state.room.players` is the roster: id, name and connected. A listed, disconnected seat is reserved. Device-input carries samples; it does not establish a seat. Engines reconcile the roster even when a phone sends no input. Removal can send a neutral input before device-left and the updated roster.

Godot, Unity and Unreal clear phone input when the host socket drops. They keep known IDs locally disconnected until the next roster, then report resumed, new joins and missing IDs. Server presence is unknown while offline. The first valid roster after each welcome is a readiness snapshot, including an empty roster. Native callers perform that reconciliation with the helpers below.

Host readiness lets you restore current views and catalogs. It precedes the roster snapshot. Do not replay old sound or rumble. Validate player events against the round. Private views may contain a recipient's role; public state must contain no roles or answers.

A remove command is a request. Wait for removed before treating it as confirmed. The wire roster gives no removal reason. Developer hosts send join-token with token and joinURL; relays can send token only. A token-only notification has an empty URL in these APIs. Rebuild the player link using your configured origin and room. Get initial invitations, and rotations missed during a host outage, from current host credentials.

## Godot 4

Start with the [complete Godot project](godot.md) to see input before wiring your own scene.

Copy `addons/controller_plus` and enable the plugin to create the `ControllerPlus` autoload. Connect signals before `connect_host(endpoint, room, host_token) -> Error`.

```gdscript
ControllerPlus.controller_joined.connect(pair_phone)
ControllerPlus.controller_left.connect(pause_phone)
ControllerPlus.controller_resumed.connect(resume_round)
ControllerPlus.controller_removed.connect(release_seat)
ControllerPlus.roster_snapshot.connect(draw_roster)
ControllerPlus.invitation_changed.connect(refresh_invitation)
ControllerPlus.connect_host(endpoint, room_id, temporary_host_token)
```

The callbacks belong to your game. Existing joined/left signals still manage active input. Joined fires again on resume; resumed is an extra notification for a known seat. `get_roster() -> Array[ControllerPlusHub.Player]` returns detached entries with typed id, name, connected and reserved fields. `roster_changed` reports later updates and local disconnects. `phones` contains active input only. `remove_player(id) -> Error` requests a seat release.

Use `input_for`, `move_vector` and `pressed` for controls. `assign_physical` / `unassign_physical` attach Godot joypads; guard the device list before indexing. `remap` sets sixteen button positions.

`set_private_view` sends a dictionary, including a surface, compact gamepad layout, captions and optional view `id`. `publish_state` sends public state. `register_feedback_catalog` registers cues. `play_feedback(id, cue, volume = 1.0, request_id = "")`, `rumble(id, low, high, duration_ms = 150, request_id = "")` and `stop_feedback(id, channel = "all", request_id = "")` return `Error`. `OK` means the socket accepted the frame. Server validation and phone delivery are separate.

`instruments(player_id, patch) -> Error` changes [game readouts](input-api.md#gamepad-wheel-flight-and-remote) while keeping the controls. It validates and coalesces pending patches at 20 Hz per player; `OK` means sent or accepted into that pending patch. Null deletes a field. A full `set_private_view` replaces the readouts. See the [Godot readout and reconnect rules](../integrations/godot/README.md) before sending updates across host loss.

`input_received(player_id, input, time)` exposes detached samples with time in `Time.get_ticks_usec() / 1000.0` milliseconds. `input_for(id).time` uses that same clock. `clock(id)` returns `{offsetMs, jitterMs, samples}` or `{}` while unknown. `status(player_id, motion)` reports tilt/receiving; detached roster entries retain `motion` (empty while unknown). `view_result(player_id, id, result)` forwards shown/fallback/unsupported diagnostics.

`patch_surface(id, patch)` validates display-only surface changes and coalesces at 20 Hz with a trailing send. A full view or host loss cancels pending surface patches. `features` holds the negotiated names. An older host returns `ERR_UNAVAILABLE`; resend the current full view. The host saves patches and sends full views to older phones. See [surface patches](protocol.md#surface-patches).

Surface text uses UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. Full-view dictionaries preserve these strings; the host reports `surface_text_too_long` before capping over-limit fields. Patches reject over-limit strings. The single `surface-patch` feature includes `sub`, `meter` and `flash`; null clears a field. Meter/flash objects replace the whole field, so partial or empty objects use full-view defaults. Meter fields are optional `label`, finite `value` in 0–1e9 and `max` in 1–1e9. Flash fields are optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Nested null values and unknown fields reject; the budget remains 160 targets and 14,000 UTF-8 bytes.

`feedback_result(player_id, request_id, status)` forwards phone receipts and preserves `player_event` forwarding. Receipt statuses are played, fallback, unavailable and rate_limited. They do not prove physical output. `neutralize` releases controls; `close` ends the connection and clears the network roster. See the [Godot README](../integrations/godot/README.md) for all signals and headless tests.

## Unity

Start with [Start a Unity game](unity.md). Package Manager imports the Phone Dots sample with a ready scene: press Play and `ControllerPlusLobby.OpenRoom(gameId, gameName, maxPlayers)` opens a Controller+ room and shows a live QR code and a typed invitation code (`JoinURL`, `JoinCode`, `QRTexture`, `CloseRoom()`; one panel, drawn once, `ShowPairing` turns it off). For a game you already have, the `ExistingGame` sample's `PhoneSeats.OpenRoom` does the same and is safe to call twice. The second route is a Node `ControllerHost` you run yourself, connected with `ControllerPlusInput.Connect` and a credential handed over at run time; it is unchanged, and each phone is still one `Gamepad`. Unity Spark games cannot load this package; they use the [no-code route](https://controller.plus/docs/no-code.html).

Add the integration as a local UPM package and attach `ControllerPlusInput` to any GameObject; the name does not matter. The manifest targets Unity 2021.3 and declares Input System 1.7.0. Active phones become Input System Gamepads.

```csharp
hub.ControllerJoined += (id, pad) => PairPhone(id, pad);
hub.ControllerLeft += id => PausePhone(id);
hub.ControllerResumed += (id, pad) => ResumeRound(id);
hub.ControllerRemoved += id => ReleaseSeat(id);
hub.RosterSnapshot += players => DrawRoster(players);
hub.InvitationChanged += (token, joinURL) => RefreshInvitation(token, joinURL);
hub.Connect(endpoint, roomId, temporaryHostToken);
```

Joined still fires on resume so existing pairing code can bind the new device. Resumed is an extra notification. `Roster` and `RosterChanged` expose detached typed entries: Id, Name, Connected and Reserved. `PhoneGamepads` contains at most 32 active devices. `RemovePlayer` returns whether the request was queued. `ConnectionChanged` / `ConnectionError` report the host connection. Input from old connection generations is discarded. Focus loss releases controls; the game owns background settings.

`SetPrivateView` uses a fixed type with kind, title, hint, text, role, clue, phase, choices and submitted, plus optional `id`, `layout`, `move`, `CompactButton[] buttons`, `start` and dictionary `captions`. For a Remote, a wheel, a flight stick or a controller of your own, build the view with `ControllerPlusView` and send it with `SetView(playerId, view)`: see [guns, wheels, keypads and private screens](../integrations/unity/README.md#guns-wheels-keypads-and-private-screens). `PlayerEventJson` keeps raw player events.

`MotionReceived(playerId, sample)` brings every motion reading of a phone. `ControllerPlusPoseTrack` and `ControllerPlusAim` turn them into a crosshair on the screen. `Swing`, `Flick`, `RemoteCentred` and `PlayerEvent` bring what a player does besides the ordinary controls: a racket stroke, a key you named, a drawn line. See [motion](../integrations/unity/README.md#motion) and [aiming](../integrations/unity/README.md#aim-at-the-screen).

For gamepad readouts, use `Instruments(playerId, patch)` with an `IReadOnlyDictionary<string, object>`. It accepts the [readout fields](input-api.md#gamepad-wheel-flight-and-remote), including null to delete a field. False means invalid input or no accepted send; true is not a server acknowledgement. See the [Unity README](../integrations/unity/README.md). It compiles in the Unity 6000.7 Editor; no play test drives it.

`InputReceived(playerId, controls, time)` uses local Stopwatch milliseconds (`NowMilliseconds`). `Clock(id)` returns an estimate or null. `Status(playerId, MotionState)` updates `Roster` entries' `Motion` (null while unknown). `ViewResult(playerId, id, status)` reports phone diagnostics. `Features` lists accepted extensions. `PatchSurface(id, SurfacePatch)` accepts typed target dictionaries; the host validates targets, saves changes and coalesces updates at 20 Hz. It returns false without negotiated support; send the current full view to an older host.

Unity uses the surface text and patch limits above, including LCD `sub`, `meter` and `flash` under `surface-patch`. Put nested meter/flash fields in `IReadOnlyDictionary<string, object>` values; each replaces the whole object. Null clears a field. Show the surface first with `ControllerPlusView.Surface` and `SetView`. Compact gamepad button labels retain their separate limit. See the [nested patch example](../integrations/unity/README.md).

`SetPrivateView` and `RegisterFeedbackCatalog` return true when queued. `PlayFeedback`, `Rumble` and `StopFeedback` accept a final optional requestId. `FeedbackResult(playerId, requestId, status)` also exposes receipts. `RegisterFeedbackCatalog` and the older `Haptic` remain available. Restore views and catalogs on readiness. Native .NET WebSockets and a WebGL bridge are included. WebGL endpoints must match the page's HTTPS security. See the [Unity README](../integrations/unity/README.md).

## Unreal Engine 5

Copy the plugin into Plugins and enable it. Call `ConnectGameHost` with runtime credentials. Create local players yourself, then use `AssignPlayerIndex`. Phone input feeds normal Unreal and Enhanced Input mappings; physical pads retain normal handling.

```text
On Tick, parse DrainLifecycleEvents:
  join or resumed → AssignPlayerIndex(playerId, existingLocalPlayerIndex)
  leave → pause that player's input
  removed → release that seat
  snapshot or roster → redraw GetPhoneRoster()
  invitation → refresh the player QR
RemovePlayer(abandonedPlayerId) requests a seat release.
```

`GetPhoneRoster` returns typed Id, Name, bConnected and bReserved fields. `GetPhonePlayers` lists active mapped IDs, with at most 16 input devices. `DrainLifecycleEvents` keeps the newest 256 JSON events. It also reports connection readiness. `IsHostConnected` exposes the current flag. Join and resumed are separate event types here.

`SetPrivateViewJson` accepts arbitrary view JSON, including surfaces. `PublishStateJson` sends public state. `DrainPlayerEvents` still contains raw player events, including feedback receipts. `SendFeedbackJson` accepts a feedback object with an optional request id. `RegisterFeedbackCatalogJson` accepts an object with entries. Boolean send helpers return false when not ready or too large.

`InstrumentsJson(PlayerId, PatchJson)` sends a strict [game readout patch](input-api.md#gamepad-wheel-flight-and-remote). The host merges it into the saved gamepad view and coalesces phone updates at 20 Hz. A true send result is not a server acknowledgement. See the [Unreal README](../integrations/unreal/README.md); Unreal compilation remains unverified.

`DrainControllerEvents` returns up to 256 recent `input` (with local `time`), `status` (with motion) and `view-result` JSON events. `InputNowMs`, `GetLastInputTime` and `GetInputClock` expose local monotonic milliseconds and an optional clock estimate. Roster entries include `bMotionKnown`, `Tilt` and `bReceiving`. `PatchSurfaceJson` validates negotiated display patches; the host saves them and coalesces at 20 Hz. It returns false for an older host; send the current full view instead. Arbitrary view JSON supports compact layout, captions and top-level `id`.

Unreal uses the surface text and patch limits above. `PatchSurfaceJson` accepts LCD `sub`, `meter` and `flash` with the single `surface-patch` feature. Meter/flash objects replace the whole field; null clears it. Full-view JSON passes the text to the host without local cuts. See the [Unreal patch rules](../integrations/unreal/README.md).

Native force-feedback forwards bounded phone vibration while active. Zero strength stops vibration without stopping audio. Reassign phone IDs after resume or host return. See the [Unreal README](../integrations/unreal/README.md) for event fields.

<a id="python-310"></a>

## Python 3.10+

Install [integrations/python](../integrations/python/README.md) in a virtual environment and build the native shared library with `CONTROLLER_PLUS_BUILD_SHARED=ON`. The typed package uses ctypes, with no compiled Python extension. Pass `library=` or set `CONTROLLER_PLUS_LIBRARY`; it also finds a platform library beside the package. Build it from the same SDK source as the bindings.

`HostConnection(credentials)` connects to a Node ControllerHost over JSON WebSocket, using the small `websocket-client` dependency. Node keeps serving the QR, phone controller and seat protocol; Python owns the game. Pass credentials privately at runtime and show only the player invitation. The [pygame start page](python.md) has exact setup commands and a two-phone headless test.

Call `poll()` each game frame, then read `players`, `state(id)`, `movement(id)` and `presses(id, Button.SOUTH)`. The C hub and press counters preserve taps completed between frames. The C roster reports join, leave, resumed and removed. Host loss clears input and pending actions; reconnect waits for a new roster before becoming ready. Keep scores by player ID and restore current views on readiness.

`set_view`, `instruments`, `patch_surface`, `publish`, `remove`, `cue`, `rumble` and `stop_feedback` use the C command builders. True means the local socket accepted the command; phone receipts remain separate from physical output. `decode_event` copies native player-event payloads and exposes feedback receipts and invitation changes. `InputEvent.time` uses `time.monotonic() * 1000`; `clock(id)` returns `ClockEstimate` or None. `MotionEvent` updates `players[id].motion`; `ViewResult` exposes shown/fallback/unsupported diagnostics. The JSON connection negotiates the four extensions in `features`; `patch_surface` returns False with an older host, where the game can send a full view instead. Dictionary views support compact controls, captions and top-level IDs. `Hub`, `Roster`, `ButtonEdges` and `Commands` are also available for games that own their transport. Use all game-facing methods on one thread and close the connection on shutdown. See the [Python API and tests](../integrations/python/README.md).

Python uses the surface text and patch limits above. `Commands.patch_surface` and `HostConnection.patch_surface` accept LCD `sub`, `meter` and `flash` under the single `surface-patch` feature; nested dictionaries replace the whole field, and `None` clears it. Over-limit strings and invalid nested values raise `ValueError`. Rebuild the native shared library from this checkout to get the updated validator. `set_view` preserves complete questions, sentence-length answers, tips and covers within the full-view limits.

### Python button names

Import `Button` from `controller_plus`. The names follow the shared positional mapping; use `Button.UP`, rather than `Button.DPAD_UP`.


| Index | Python name | Control |
| --- | --- | --- |
| 0 | `SOUTH` | Bottom face button |
| 1 | `EAST` | Right face button |
| 2 | `WEST` | Left face button |
| 3 | `NORTH` | Top face button |
| 4, 5 | `L1`, `R1` | Shoulders |
| 6, 7 | `L2`, `R2` | Triggers |
| 8, 9 | `SELECT`, `START` | Select and Start |
| 10, 11 | `L3`, `R3` | Stick presses |
| 12, 13 | `UP`, `DOWN` | D-pad up and down |
| 14, 15 | `LEFT`, `RIGHT` | D-pad left and right |


```python
turns = room.presses(player_id, Button.UP)
starts = room.presses(player_id, Button.START)
```

For a custom transport, construct `Hub(*, library=None, timeout=1.0)`, `Roster(*, library=None)`, `ButtonEdges(*, library=None)` and `Commands(*, library=None)`. `library` accepts a shared-library path or a `NativeLibrary` instance. `HostConnection(credentials, *, library=None, timeout=1.0, reconnect=True, retry_delay=0.5)` combines them with JSON transport. The JSON connection negotiates features even though it does not request binary wire format 1. Python currently requests `input-time`, `surface-patch`, `motion-state` and `view-result`. Start from the [complete native C example](../examples/native-c/README.md), or connect your WebSocket library and send the [JSON host handshake](protocol.md). `tr_decode_host_frame` returns 1 for input/left, 0 for another type and -1 for malformed data. Feed valid packets to `tr_hub_apply`. Physical samples use `tr_hub_update`; both update methods return 0 on success and -1 on failure. The game reads `tr_hub_state` with a monotonic timestamp. For phone movement, use `tr_move_vector(state, 0, move)` to avoid applying another deadzone to shaped axes; physical pads can use their own profile.

<a id="jvm-java-11"></a>

## JVM (Java 11+)

[integrations/jvm](../integrations/jvm/README.md) is a standalone host client for Java and other JVM games, using `java.net.http.WebSocket` and Gson. Like Python, it keeps the Node `ControllerHost` for the phone page, QR and seats and connects to it as the game over JSON WebSocket, or opens a relay room through the REST Room API. `HostClient` tracks seats by stable player id, counts every press when its frame arrives, releases on leave or loss, restores held buttons after a stale release or reconnect without a new press, and never blocks the game loop. `GameActions` turns it into plain callbacks for an engine's update loop. Build with `./build.sh sample`; run Phone Dots with `PORT=8090 node node/host.mjs | java ... plus.controller.sample.PhoneDots`.

The JVM client uses neither binary wire format 1 nor WebRTC. Direct hardware controllers are not read.

<a id="native-cc"></a>

## Native C/C++

Games that want a ready WebSocket client, seat handling and reconnects can add the optional [native session](../integrations/native-session/README.md) (Boost.Beast and OpenSSL, plain C API, C++ wrapper, SDL3 gamepad adapter). The C99 core described next has no network or OS dependency and still builds without them. Start from the [complete native C example](../examples/native-c/README.md), or connect your WebSocket library and send the [JSON host handshake](protocol.md). `tr_decode_host_frame` returns 1 for input/left, 0 for another type and -1 for malformed data. Feed valid packets to `tr_hub_apply`. Physical samples use `tr_hub_update`; both update methods return 0 on success and -1 on failure. The game reads `tr_hub_state` with a monotonic timestamp. For phone movement, use `tr_move_vector(state, 0, move)` to avoid applying another deadzone to shaped axes; physical pads can use their own profile.

Keep a zero-initialized `tr_roster` across host reconnects. `tr_decode_roster` reads an authoritative state. `tr_roster_apply` reports TR_JOIN, TR_LEAVE, TR_RESUMED and TR_REMOVED through a callback. Resumed replaces join. Use `tr_roster_find` for names and presence. A disconnected listed player has a reserved seat.

```c
static void lifecycle(void *context, tr_lifecycle event, const tr_player *player) {
    tr_hub *hub = context;
    if (event == TR_LEAVE) tr_hub_disconnect(hub, player->id);
    if (event == TR_REMOVED) tr_hub_forget(hub, player->id);
}
/* On a valid roster frame, update the persistent roster and game seats. */
tr_roster_apply(&roster, &snapshot, lifecycle, &hub);
```

Input samples alone do not announce a player. Gate roster-aware input on connected IDs and buffer initial replay until the first roster if needed. On host loss, call `tr_hub_disconnect_all` and `tr_roster_disconnect`. Reconcile the first roster after return.

The hub and roster each support 32 entries and 64-byte ID buffers. Empty input slots are used first, then the oldest disconnected slot. Connected devices are never evicted for stale input. `tr_hub_disconnect` keeps a temporary ID; `tr_hub_forget` permanently clears it. `tr_hub_neutralize` releases controls without disconnecting.

`tr_command_feedback` builds typed cue, rumble and stop commands with request IDs. `tr_command_view`, `tr_command_instruments`, `tr_command_patch_surface`, `tr_command_state` and `tr_command_remove` build bounded command frames. `tr_decode_invitation` reads JSON `joinURL` into the C member `join_url`. `tr_decode_event` also decodes player events and typed feedback receipts; its payload JSON borrows the original input buffer. It also decodes `TR_HOST_MOTION_STATE` and `TR_HOST_VIEW_RESULT`. `tr_packet` retains direct `time` or relay `at` and optional sequence metadata. After `tr_hub_apply` with local monotonic seconds, `tr_hub_input_time` returns local milliseconds and `tr_hub_clock` returns an optional `{offset_ms, jitter_ms, samples}` estimate. The transport must negotiate `input-time`, `surface-patch`, `motion-state` and `view-result` and gate new frames. Raw views carry compact controls, captions and IDs. Sending and game-specific payload validation remain caller-owned.

The C patch builder uses the same surface text limits and strict LCD `sub`, `meter` and `flash` rules above. It returns -1 and empties the output on invalid input. `tr_command_view` preserves full-view text for host validation; it does not apply the old surface text cuts. See the [native limits and nested field rules](../integrations/native/README.md).

Across these adapters, timed samples keep up to 128 fresh observations over ten seconds, unwrap timestamps and reset on resume or host loss. Relay stamps use the phone clock; direct Node stamps have already been converted and are mapped again into the engine clock. Direct-route estimates describe the Node-to-engine mapping. Untimed samples use arrival time. Calibrate rhythm judgments with the median tap-minus-beat difference; the fastest delivery delay remains in a one-way estimate. See [timing and calibration](recipes.md#rhythm-timing-and-calibration).

Feed every input sample into a zero-initialized `tr_button_edges` accumulator with `tr_button_edges_update`; `tr_button_edges_take` returns and clears a button's press count. This preserves short taps between game frames. `tr_profile_default` / `tr_profile_apply` provide maps, deadzone and Y inversion. The optional 32-byte TR codec is a separate extension, not wire format 1. See the [native README](../integrations/native/README.md) and [public header](../integrations/native/include/controller_plus.h) for layouts, examples and CMake tests. Update handwritten FFI layouts and rebuild callers when the public structs change.

## Lua, LuaJIT and LÖVE

**Beta.** The Lua package in `integrations/lua` wraps the native session library (the optional C/C++ host session) for LuaJIT, LÖVE 11 and, through a small C module, plain Lua. Players are keyed by player ID, `session:pressed(id, "jump")` counts fresh presses only (a button held when the host connection comes back never counts), and `cue`, `rumble`, `view` and `instruments` reach one phone. The Dot Dash sample in `examples/love-dots` has a launcher with the local host, QR and normal join flow.

Tested on macOS arm64 with LuaJIT 2.1 and a real local ControllerHost with SDK Session phones: ownership, presses, feedback, host drop while holding, leave and resume, removal and shutdown. Dot Dash also ran in LÖVE 11.5 with two simulated phones. Stock Lua 5.4.9 passed the session checks. A local Controller+ relay issued the QR invitation, paired both simulated phones and closed the room. Windows, Linux and physical phones still need tests. Setup, per-platform native build steps and the API are in the [Lua README](../integrations/lua/README.md).

## .NET (MonoGame and FNA)

The [.NET package](../integrations/dotnet/README.md) (`ControllerPlus.Host`, net8.0 and net10.0) connects a C# game, as the game host, to the Node `ControllerHost`, the same arrangement as Python and the JVM. It has no Unity dependency. Players are keyed by stable ID, input changes only inside `Poll()` on one thread, a phone or host loss releases input, and a held button recovered after a reconnect is not a new press. The MonoGame and FNA adapter maps each phone to a gamepad slot. See the [.NET page](dotnet.md) and the README for setup, packing from source and limits. The package is built from source; it is not on NuGet.

## Haxe on JavaScript

Build a Node host or browser game with Haxe 4.3.7. The [Haxe library](../integrations/haxe/README.md) is source only (`haxelib.json` is in the archive; it is not on haxelib). The soccer sample and its tests cover joining, separate seats, kicks, disconnects and returning to the same seat, in Node and in headless Chrome. Other Haxe compilation targets need their own adapters.

## GameMaker

The [GameMaker package](../integrations/gamemaker/README.md) has a Desktop extension (a C library you build with CMake or the supplied script) and an HTML5 extension that share one GML API: players by stable ID, `host.move`, `host.held`, `host.presses`, views, sound cues and rumble. The launcher (`tools/launch.mjs`) starts the local `ControllerHost`, shows the QR and hands credentials to the game without putting them in an address. The extension has its own version, 0.1.0, because it is a separate GameMaker package with its own function list; it follows wire protocol v1 and is not tied to the SDK version number.

## Construct 3

The [Construct 3 add-on](../integrations/construct/README.md) exposes each player's buttons and sticks as event-sheet conditions and expressions, and sends a private view, sound or rumble to one phone. `scripts/build.mjs` builds the `.c3addon` from source and bundles the SDK modules an export needs into one runtime file. The add-on version is the SDK version plus a revision digit (0.24.0.0): its build refuses a version that does not start with the SDK's. Run the host beside the game; the host token stays out of the project and the page.

## Validation and packages

The Godot runner uses one headless process, a local `ControllerHost` and SDK `Session` phones; the other engine checks use the same arrangement. Native tests use CMake and ctest. Unity has two Unity-gated checks, `scripts/unity-smoke.mjs` (Editor Play mode) and `scripts/unity-webgl-smoke.mjs` (a WebGL player in headless Chrome). They need a licensed Unity 6000.7 Editor, the WebGL module for the second, and the Editor's bundled Input System; the [Unity README](../integrations/unity/README.md) lists the commands. Unreal has no Editor test. Test real phones, physical controllers, focus changes, private views and feedback on your target hardware before shipping.

The SDK archive carries every engine package above as source with its tests, samples and build scripts: `integrations/` (Godot, Unity with its `Tests~` fixtures, Unreal, Python, native and native-session, Lua, JVM, .NET, Haxe, GameMaker, Construct), `examples/` and the `scripts/` the tests call. It carries no compiled libraries, jars, NuGet or Construct packages, build output or Unity projects. Build those from the archive by following each README. Source packages are available from [Downloads](https://controller.plus/downloads), under the [SDK license](../LICENSE.md). A source archive does not establish engine or hardware compatibility. See [Troubleshooting](troubleshooting.md#troubleshooting-for-developers).

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
