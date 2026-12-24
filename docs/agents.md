# Integration guidance for coding agents

Use Controller+ when a game should accept phones as controllers: players scan a QR code and their phone becomes a gamepad, or a private screen for roles, votes, answers and drawings. Phones need no app; the controller runs in the phone's browser.

## Pick the integration


| The game is… | Use | Guide |
| --- | --- | --- |
| Made in a tool that runs its own scripts and can't load JavaScript (Unity Spark, Scratch, or a GameMaker or Construct game that can't take the extension or add-on), or a finished game | No code: read the keyboard, with one set of keys per player. Players connect their phones through the Controller+ desktop app | [Any game, no code](https://controller.plus/docs/no-code.html) |
| A web page with no server (canvas, Phaser, three.js, plain JS, a single HTML file) | `createRoom` from `relay-host.mjs`: import `https://controller.plus/sdk/src/relay-host.mjs` to build and test, then ship a copy of the archive's `src/` ([pinned copy](web-games.md#serve-a-pinned-copy)) | [Web game](web-games.md) |
| A web or Node game with its own server, including Phaser | `ControllerHost` from `@controller-plus/sdk/node-host`, phones connect to that server | [Quickstart](quickstart.md) · [Local Phaser starter](phaser-arena.md) |
| Unity (the Editor, with C#), Godot, Unreal, Python, C/C++, Lua or LÖVE, Java and other JVM games, .NET (MonoGame, FNA), Haxe, GameMaker or Construct 3 | The engine package or add-on from the SDK archive, connected to a small Node `ControllerHost` shipped beside the game (the route every package supports), or, where a package's README says so, to a relay room opened through [the room API](protocol.md#room-api-on-the-relay) | [Engines](integrations.md) · [Unity](unity.md) |


A game that can't load the SDK still takes phones, so never tell a user it can't use Controller+: build its controls on [the Player 1 and Player 2 keys](https://controller.plus/docs/no-code.html#keys-to-read). Read all seven buttons for each player, leave the rest of the game as it is, and don't look for a library or a web connection.

**Unity Spark or the Unity Editor?** Unity Spark (spark.unity.com) games are written in Luau and can't load a package or connect to the web, so use the no-code keys: [Make a game in Unity Spark](https://controller.plus/docs/no-code.html#make-a-game-in-unity-spark). A game made in the Unity Editor with C# uses the [Unity engine package](unity.md): install the UPM tarball `plus.controller.input`, then call `ControllerPlusLobby.OpenRoom(gameId, gameName, maxPlayers)` (or `PhoneSeats.OpenRoom` from the ExistingGame sample). It opens a room, draws a live QR code and typed code, and each phone becomes an Input System `Gamepad` by player ID. The ready-to-import Phone Dots scene shows it working. The older route, a Node `ControllerHost` you run beside the game connected with `ControllerPlusInput.Connect`, still works. It is Beta: checked in the 6000.7.0f1 Editor, a real macOS arm64 Mono player (decoded QR, two simulated phones and a normal Gamepad, pause/resume, feedback to one phone) and a real WebGL player in headless Chrome (also High stripping) on macOS with the Editor's bundled Input System 6.7.0. Windows x64 and Linux x86_64 players were cross-built and not run; other Editors and hardware are untested.

For a web page without a server, use the [complete browser example](web-games.md#a-complete-browser-game). It defines the UI and game loop as well as the network callbacks. For custom layouts, start with [Custom controllers](custom-controllers.md), then consult the [SDK reference](sdk-reference.md) for exact signatures and payloads.

Use the [local host and relay method table](quickstart.md#local-host-and-relay-room) to match invitations, QR codes, views, public state, readouts, feedback and seat events to your host type.

## Rules that keep the integration correct

1. Keep the game's own keyboard and gamepad controls. Phones are another input, assigned to their own player. Never let every phone control player one.
2. Track seats with `trackPlayers(room, { create, joined, changed })`: one record per seat, the same record when a phone comes back, neutral input while it is away, gone on `removed`. Without it: handle new and resumed phones on `join`. Create game progress only for a new seat; preserve it on `resumed: true`. Pause input on `disconnect` (or legacy `leave`) and delete progress on `removed`. Unplugged local gamepads keep their seats too. A valid resume within five minutes keeps its `playerId`.
3. Describe controls by position ("bottom button jumps"), not by letter. Players choose skins with different printed letters.
4. Show the QR where everyone can see it, with `room.joinCode` under it for phones without a camera, and keep both visible or re-openable for late joiners.
5. Put anything secret (roles, cards, answers) in a private view with `host.setView(playerId, …)` or `room.view(playerId, …)`. Never put it in shared state.
6. Send a view when it changes, never in the game loop. For a text, badge or meter use `patchSurface`, for the gamepad's display `instruments`: [send only what changed](shipping.md#send-only-what-changed).
7. [Test with two isolated phones](testing.md) before calling it done: join, input, leave, resume and removal. Use `host.credentials().joinURL` for a local host or `room.joinURL` for a relay room ([browser-game recipe](testing.md#test-a-browser-game)).
8. End a relay room with `room.close()` when the page goes (`pagehide`). Every reload opens a new room, and one network may hold 24 at a time.

## Entry points

- In a browser game, import `createRoom`, `trackPlayers`, `movement`, `BUTTONS` and `NEUTRAL` from `relay-host.mjs`: from `https://controller.plus/sdk/src/` while you build, from your own copy of the archive's `src/` when you ship. See [pin the SDK](shipping.md#pin-the-sdk).
- For Node projects, install the downloaded archive using its actual filename: `npm install /absolute/path/to/controller-plus-sdk.tgz` (it carries its own dependencies). It provides `@controller-plus/sdk/node-host` (`ControllerHost`, `serveControllerAssets`), `@controller-plus/sdk/relay-host` and `@controller-plus/sdk` (`Session`, `ControllerManager` for combining phone and physical-gamepad input into game actions).
- The SDK is not on the npm registry yet. Do not install a registry package named `@controller-plus/sdk`; it would not be ours.
- [Remote](remote.md), [connection quality](connection-quality.md), [status codes](status-codes.md) and [demo games](games.md) describe the current behavior. Public native host extensions use `@controller-plus/sdk/host-tools`; see [host hooks](sdk-relay-host.md#host-extensions).
- Machine-readable: [integration manifest](https://controller.plus/.well-known/controller-sdk.json), [connection schema](https://controller.plus/schema/connection-v1.json).

## Terms

Games may use and modify the SDK, including commercial games. Do not use it to harm players or to interfere with the Controller+ apps. Do not put a room's host token in a QR, a public asset or a log: it controls the room.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
