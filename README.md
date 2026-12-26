![Controller+ game SDK with a private drawing screen](docs/images/cover.png)

# Controller+ SDK

**One player has a gamepad. The other has a phone.** Let them play together. Give each phone the controls it needs, from a steering wheel to a private drawing pad.

**[Unity starter](docs/puck-duel.md)** · [Web starter](docs/choose-sides.md) · [All integration guides](docs/index.md) · [Engine compatibility](docs/integrations.md#engine-readiness)

**Do you maintain an open-source game?** [Request phone controls for your game](https://github.com/controller-plus/sdk/issues/new?template=game-controls.yml). Tell us what players should be able to do, like steering a kart on a TV with a phone.

Puck Duel was tested with **Unity 6000.7.0f1 and Input System 6.7.0** on macOS. The package declares Unity 2021.3 and Input System 1.7.0 as minimums.

**Commercial games are welcome.** The [Controller+ SDK Integration License](LICENSE.md) permits you to modify the SDK and distribute it with your game.

For phone input over WebRTC, use the [complete Unity project](https://github.com/controller-plus/examples/tree/main/unity/PuckDuel) or [enable it in your game](integrations/unity/README.md#phone-input-over-webrtc). The same phone can switch back to the relay during play.

## Try Puck Duel

[Play on a Mac](https://controller.plus/downloads#puck-duel) · [Open the Unity project](https://github.com/controller-plus/examples/tree/main/unity/PuckDuel) · [How the picker works](docs/puck-duel.md)

![Mira’s phone on the teal side and a wireless controller on the orange side](docs/images/duel-pair.png)

The QR codes in these pictures open the [Puck Duel downloads](https://controller.plus/downloads#puck-duel). To join a match, scan the code in your own game.

Start against the automatic bot. If the side is open to join, a gamepad that Unity recognizes takes that side, even during a rally. The score stays put and both players get a fresh serve. A bot you chose explicitly stays until you pick **Open to join**.

| **Choose a controller** | **Take the shot** |
| --- | --- |
| ![The left phone player opens the right controller list. A teal outline surrounds the orange card.](docs/images/duel-options.png) | ![Mira uses Burst from the left. The player on the gamepad defends the right goal with the score at 2 to 1.](docs/assets/puck-duel/duel-rally.png) |
| Left can edit Right without losing its phone. Only Swap exchanges players. | Tap Burst on the phone or press X on the pad. A late arrival keeps the score intact. |

In Unity Package Manager, select **Install package from disk** and choose [integrations/unity/package.json](integrations/unity/package.json). Then import **Puck Duel** from Samples, open `PuckDuel.unity` and press Play. The [setup guide](docs/puck-duel.md) covers Input System settings and offline play.

[Design a local multiplayer lobby](https://github.com/controller-plus/examples/blob/main/docs/local-coop-ux.md) · [Read the picker code](integrations/unity/Runtime/ControllerPlusPicker.cs)

## Put a different screen in each hand

| [Draw the clue](docs/custom-controllers.md) | [Guess the word](docs/private-views.md) |
| --- | --- |
| ![The artist sees an umbrella prompt and a drawing canvas](docs/assets/surfaces/artist-720.webp) | ![Another phone shows a keyboard for guessing the drawing](docs/assets/surfaces/guess-720.webp) |

[Try Ink Heist](https://controller.plus/play#game=ink-heist). The artist sees the secret word. Other players see the sketch on the shared screen and type their guesses on their phones.

[Sound and vibration](docs/feedback.md) · [Test with simulated phones](docs/testing.md)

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

![In the browser picker, River keeps Left while Morgan chooses an input on Right](docs/images/browser-options.png)

## Build and contribute

Run `npm run typecheck` to check the TypeScript examples. Run `npm pack` to make a local archive. The [shipping guide](docs/shipping.md) covers using a fixed copy in a game.

We welcome bug reports and proposals. Include the engine, version, input devices and a small example. By submitting a pull request, you agree to the [contributor license](CONTRIBUTING.md). You keep ownership and allow All Blue LLC to use and relicense your contribution commercially. [Report security issues privately](SECURITY.md).

## License

The [Controller+ SDK Integration License 0.1](LICENSE.md) allows commercial game integration, modification and distribution within games and their development tools. Keep the license and notices. It prohibits malicious harm to players and unauthorized interference with Controller+ clients. The five standalone apps have separate noncommercial licenses.
