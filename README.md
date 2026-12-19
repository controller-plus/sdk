# Controller+ SDK

Add phone and physical-controller input to a game, with QR joining, private player screens, sound and rumble. Commercial game integration and modification are allowed under [the SDK license](LICENSE.md). Malicious harm and unauthorized tampering with controller clients are prohibited. The noncommercial app license is separate.

For help integrating Controller+ into your game write to [hello@controller.plus](mailto:hello@controller.plus). Each game host that sets `supportEmail` keeps control of its own players' support address, and nothing is forwarded to us in the background.

## Start with your game

- [Unity](docs/unity.md): for C# games, first. Install the package, press Play on the ready-to-import Phone Dots scene, and `ControllerPlusLobby.OpenRoom` opens a room and draws a live QR code and a typed invitation code; each phone becomes an Input System `Gamepad`. Your own Node host with a direct `Connect` still works, as a second route. **Beta. Checked with Unity 6000.7.0f1 on macOS (Apple silicon): the Editor in Play mode; a real macOS arm64 Mono player window (the QR in its screenshot decoded to the room, two simulated phones and a separate normal Gamepad played independently, with pause, resume and feedback to one phone only); and a real WebGL player in headless Chrome, also with High managed stripping. Windows x64 and Linux x86_64 players were cross-built, not run. Other Editors, physical phones, physical controllers and hardware are untested.** Unity Spark (Luau) cannot load the package; see [Any game, no code](https://controller.plus/docs/no-code.html).
- [Browser / Phaser](docs/phaser-arena.md): scan the QR and move two circles.
- [Node host](docs/quickstart.md): copy a server and move dots with visible press counters.
- [Godot](docs/godot.md): run the local project with a QR texture and two players.
- [Python / pygame](docs/python.md): build the matching C library and play Star Run.
- Other engines, each with its own README: [C/C++ session](integrations/native-session/README.md), [Lua and LÖVE](integrations/lua/README.md), [Java and JVM](integrations/jvm/README.md), [.NET with MonoGame or FNA](docs/dotnet.md), [Haxe](integrations/haxe/README.md), [GameMaker](integrations/gamemaker/README.md) and [Construct 3](integrations/construct/README.md). All are Beta except the JVM client; see the engine readiness list for what ran.

[All developer guides](docs/index.md) · [Ship a game](docs/shipping.md) · [Engine readiness](docs/integrations.md#engine-readiness) · [Developer troubleshooting](docs/troubleshooting.md#troubleshooting-for-developers)

Use Node 22 or newer. In a source checkout, run `npm ci` at the root. In another game project, install the downloaded SDK archive with `npm install /absolute/path/to/controller-plus-sdk.tgz`. Replace that path with the archive's actual filename. The SDK is not published to the npm registry. The archive includes the source of every engine package under `integrations/`, with tests and samples, but no compiled libraries: the pygame starter, GameMaker Desktop extension, Lua and native session libraries are built from the matching source, and the JVM, .NET and Construct packages are built from their READMEs.

The local starters run your own Node host. The Controller+ website, vendor relay and desktop companion are not required. Keep host credentials private; only the player invitation belongs in the QR.

## What to integrate

- `Session`: authenticated JSON v1 connections, reconnect and measured ping.
- `ControllerManager`: phone/physical input, assignment, actions, remapping and stale-input release.
- `ControllerHost`: developer-side WebSocket endpoint, targeted private views, public state and feedback.
- `web/`: the phone browser controller, including QR scanning and private views.
- `integrations/`: Unity, Godot, Unreal, Python, JVM, .NET, Haxe, Lua, GameMaker, Construct and portable C/C++ adapters, with their tests and samples.
- `examples/games/`: [games and controller demos](docs/games.md) with shared rules, renderers and phone controls. Aim at wall targets and keep a rally going in [Racket Demo](docs/racket-demo.md). Also try [Plane and Car demos](docs/free-roam-demos.md) or [Gamepad Demo](docs/gamepad-demo.md).
- `assets/feedback/`: 17 original WAV cues and haptic patterns; custom catalogs use bounded, hash-verified PCM WAVs.

See [input mapping](docs/input-api.md), [private screens](docs/private-views.md), [custom controllers](docs/custom-controllers.md), [feedback](docs/feedback.md), [simulated-phone tests](docs/testing.md) and the [SDK reference](docs/sdk-reference.md). Godot, Python, the C core and the JVM client have tested macOS targets; Unity, Unreal and the other engines are Beta. The [engine readiness list](docs/integrations.md#engine-readiness) gives exact versions, targets and untested exports.

See [Remote](docs/remote.md), [connection quality](docs/connection-quality.md), [status codes](docs/status-codes.md) and [Rally Court](docs/rally-court.md) for the current controller and game APIs.

## Examples

Use [Connection quality and reconnects](docs/connection-quality.md) for per-player ping, mobile-data hints and keeping a round alive through a disconnect. The [guide index](docs/README.md) lists the SDK documentation.

Complete local starters with a QR lobby and two-phone tests:

- [Phaser arena](docs/phaser-arena.md): sticks, dash, cues and rumble; no build step.
- [Wheel race](examples/wheel-race/README.md): tilt or touch steering, laps and RPM shift lights.
- [Flight](examples/flight/README.md): throttle, roll/pitch, LEVEL and touch fallback.
- [Private quiz](examples/private-choice/README.md): custom answer pads, private receipts, reveal and scores.
- [Python / pygame](docs/python.md): Star Run, two to four phones, short-tap dashes, private scores and seat recovery.
- [Godot local](docs/godot.md): explicit autoload, runtime credentials, QR texture and two players.
- [Native C](examples/native-c/README.md): CMake, both sticks, roster/resume, feedback and a shared-library target.

All use your own `ControllerHost`. [Local setup](docs/local-setup.md) covers real Wi-Fi phones, trusted local HTTPS for iPhone motion, lifecycle events and shutdown. Tests use the committed SDK driver by relative path; installed projects use `@controller-plus/sdk/testing`. Godot and C checks use SDK `Session` protocol phones. Browser starters and pygame use the headless browser driver.

## Checks and packaging

`npm test` runs input, host, games, QR and feedback tests from a source checkout. Install the npm archive into a game with `npm install /path/to/controller-plus-sdk.tgz`. `tsc -p tests/tsconfig.json` checks the TypeScript examples if TypeScript is installed. `npm pack` prepares a local archive without publishing it. `python3 scripts/build_feedback.py` reproduces the original audio library.

The SDK is source-available, not under an OSI open-source license. [CONTRIBUTING.md](CONTRIBUTING.md) holds the proposed contribution terms; no outside contribution is accepted until they are approved.

Run `python3 scripts/setup_git.py` after cloning and read [SECURITY.md](SECURITY.md). Never store real join/host tokens in scenes, examples, tests or source. No hosted-server implementation, production credentials or private website belongs in this repository.
