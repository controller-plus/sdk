![Controller+ game SDK with a private drawing screen](docs/images/cover.png)

# Controller+ SDK

Give each player a choice. One can scan a QR code and steer with a phone while another plays with a USB or Bluetooth gamepad. Your game can also send a private hand of cards, a voting keypad or a drawing surface to one phone.

**[Unity starter](docs/puck-duel.md)** · [Web starter](docs/choose-sides.md) · [All integration guides](docs/index.md) · [Engine compatibility](docs/integrations.md#engine-readiness)

Puck Duel was tested with **Unity 6000.7.0f1 and Input System 6.7.0** on macOS. The package declares Unity 2021.3 and Input System 1.7.0 as minimums.

**Commercial games are welcome.** The [Controller+ SDK Integration License](LICENSE.md) permits you to modify the SDK and distribute it with your game.

## Try a two-player game

[Download Puck Duel](https://controller.plus/downloads#puck-duel) · [Complete Unity project and other examples](https://github.com/controller-plus/examples)

![Puck Duel controller picker with split keyboard and side switching](docs/images/puck-duel-picker.png)

[Puck Duel](docs/puck-duel.md) is a complete Unity air hockey sample. Pick a side with the left stick, click a player card to change controllers, or press **Tab** to swap. The next phone takes the open side automatically. Each phone gets a left joystick. You can also share one keyboard with **WASD** and the **arrow keys**. First to five goals wins.

In Unity Package Manager, select **Install package from disk** and choose [integrations/unity/package.json](integrations/unity/package.json). Then import **Puck Duel** from Samples, open `PuckDuel.unity` and press Play. The [setup guide](docs/puck-duel.md) covers Input System settings and offline play.

## Choose an integration

| Your game | Start here |
| --- | --- |
| Unity | [Add phones to an existing game](docs/unity.md#add-phones-to-a-game-you-already-have) or [use the two-player picker](docs/puck-duel.md) |
| Browser | [Choose sides](docs/choose-sides.md) · [Web game](docs/web-games.md) · [Phaser](docs/phaser-arena.md) |
| Your own server | [Node host and local QR](docs/quickstart.md) · [Protocol](docs/protocol.md) |
| Other engines | [Godot](docs/godot.md) · [Unreal](integrations/unreal/README.md) · [GameMaker](integrations/gamemaker/README.md) · [Construct](integrations/construct/README.md) |
| Other languages | [C and C++](integrations/native-session/README.md) · [Python](docs/python.md) · [.NET](docs/dotnet.md) · [Java](integrations/jvm/README.md) · [Lua](integrations/lua/README.md) · [Haxe](integrations/haxe/README.md) |

## Run the web picker

With Node.js 22 or newer, run these commands from the repository root.

```sh
npm ci
node examples/pick-sides/start.mjs
```

Open the address the server prints. Try the two keyboard layouts or press a button on a connected gamepad. Choose **Add phones** to open a hosted room. To use your own network instead, start with the [local Node host](docs/quickstart.md).

The picker is optional. [ControllerManager](docs/sdk-actions.md#controllermanager) maps several devices to one player. Unity games can keep their own Input Actions. The ready-made side picker ships for Unity and web games.

## Put a different screen in each hand

| One player draws | Another guesses |
| --- | --- |
| ![A phone displaying a drawing canvas and pencil colors](docs/assets/surfaces/artist-720.webp) | ![A phone displaying a hidden word and the guessing keyboard](docs/assets/surfaces/guess-720.webp) |

[Private screens](docs/private-views.md) · [Custom controls](docs/custom-controllers.md) · [Sound and vibration](docs/feedback.md) · [Test with simulated phones](docs/testing.md)

## Build and contribute

Run `npm run typecheck` to check the TypeScript examples. Run `npm pack` to make a local archive. The [shipping guide](docs/shipping.md) covers using a fixed copy in a game.

We welcome bug reports and proposals. Include the engine, version, input devices and a small example. By submitting a pull request, you agree to the [contributor license](CONTRIBUTING.md). You keep ownership and allow All Blue LLC to use and relicense your contribution commercially. [Report security issues privately](SECURITY.md).

## License

The [Controller+ SDK Integration License 0.1](LICENSE.md) allows commercial game integration, modification and distribution within games and their development tools. Keep the license and notices. It prohibits malicious harm to players and unauthorized interference with Controller+ clients. The five standalone apps have separate noncommercial licenses.
