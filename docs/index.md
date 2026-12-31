# Start building

**Phones and regular gamepads** · [Unity air hockey and side picker](puck-duel.md) · [Browser picker](choose-sides.md) · [Custom input mapping](sdk-actions.md)

![Puck Duel and its matching joystick and Burst button](images/duel-cover.png)

[Open the Unity walkthrough](puck-duel.md) or [try a web game](https://controller.plus/play).

Choose where your game runs. Every start page ends with phone input changing the shared game screen.

- [Unity](unity.md): for C#. Install the package, import the Phone Dots scene and press Play. `ControllerPlusLobby.OpenRoom` shows a live QR and a typed code; each phone is an Input System `Gamepad`. Your own Node host with a direct `Connect` is the second route. **Beta. Checked with Unity 6000.7.0f1 on macOS (Apple silicon): the Editor in Play mode; a real macOS arm64 Mono player window (the QR in its screenshot decoded to the room, two simulated phones and a separate normal Gamepad played independently, with pause, resume and feedback to one phone only); and a real WebGL player in headless Chrome, also with High managed stripping. Windows x64 and Linux x86_64 players were cross-built, not run. Other Editors, physical phones, physical controllers and hardware are untested.**
- [Browser game with Phaser](phaser-arena.md): run the shipped arena, scan its QR and move two circles.
- [Node host](quickstart.md): copy one server, scan its QR and move a dot with a press counter.
- [Godot](godot.md): run the shipped project with its Node host, QR texture and two players.
- [Unreal Engine 5](integrations.md#unreal-engine-5): a runtime plugin for Enhanced Input. **Beta; no engine build or play test.**
- [Python and pygame](python.md): build the matching C library, run Star Run and collect stars with two phones.
- [C/C++ session](../integrations/native-session/README.md): an optional C library that connects a native game to the host. **Beta; macOS arm64 only.**
- [Lua, LuaJIT and LÖVE](../integrations/lua/README.md): the Dot Dash sample on the native session library. **Beta; macOS arm64, LuaJIT 2.1, LÖVE 11.5 and Lua 5.4.9.**
- [Java and other JVM games](../integrations/jvm/README.md): a host client with a Phone Dots sample and a no-IDE build script. **Tested with JDK 21 and Node phones; not run in a game engine, Maven untested.**
- [.NET with MonoGame or FNA](dotnet.md): a net8.0 and net10.0 package and a console sample. **Beta; the MonoGame window was never opened.**
- [Haxe](../integrations/haxe/README.md): Haxe 4.3.7 on JavaScript with a soccer sample for Node and the browser. **Beta; other Haxe targets untested.**
- [GameMaker](../integrations/gamemaker/README.md): Desktop and HTML5 extension, launcher and the Phone Dots project. **Beta; run in the Test VM and as a real HTML5 export on macOS. YYC, Windows and Linux are untested.**
- [Construct 3](../integrations/construct/README.md): an add-on and the Phone Dots project. **Beta; the editor r506.4 opened, saved and exported the sample. Preview is untested.**

Godot, Python, the C core and the JVM client have tested macOS targets. The other engines above are Beta. See [engine readiness](integrations.md#engine-readiness) for exact versions and limits.

## Build your game

- [Hosted browser rooms](web-games.md), for a browser game without your own input server.
- [Read and map input](input-api.md), including movement, press edges, compact buttons and readouts.
- [Players and reconnects](connections.md#joining-and-reconnecting), including reserved player slots.
- [Private player screens](private-views.md), for roles, clues and accepted-action receipts.
- [Custom controllers](custom-controllers.md), for buzzers, drawing, voting and text entry.
- [Sound and vibration](feedback.md), with visible fallbacks.
- [Game recipes](recipes.md), including a lobby, wheel, flight and rhythm timing.
- [Seven demo games](games.md), including [Rally Court](rally-court.md), solo play and controller mode selection.
- [Practice](practice.md), small pixel games players can try on the phone before they join.
- [Remote motion](remote.md), with pointer input, aiming at the screen like a light gun, swing events and a touch fallback.
- [Connection quality](connection-quality.md) and [status codes](status-codes.md), for per-player ping, network changes and reconnects.

## Test and ship

- [Test with simulated phones](testing.md): headless touch input, private screens and same-seat recovery.
- [Connect real phones and set up HTTPS](local-setup.md).
- [Ship a game](shipping.md): who runs each process, fixed SDK files, TLS, room limits, outages and Pro.
- [Engine API and readiness](integrations.md).
- [Developer troubleshooting](troubleshooting.md#troubleshooting-for-developers).
- [SDK reference](sdk-reference.md) and [wire protocol](protocol.md).

Useful API names: `ControllerHost`, `createRoom`, `Session`, `ControllerPlusInput`, `connect_host`, `HostConnection`, `tr_hub_apply`, `setView`, `patchSurface`, `rhythmInput`. The API pages explain which host and language each name belongs to.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
