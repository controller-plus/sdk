# The Practice games

Sixteen small pixel games that run on the phone itself, four for each controller: gamepad, wheel, flight stick and Remote. Players open them with **PRACTICE**. [How Practice behaves next to your game](../docs/practice.md)

One C core draws every picture and makes every sound. The browser controller runs it as `web/pocket.wasm`. The iPhone and Android apps compile the same files. There is no libc, no heap and no clock inside: sixty times a second a game gets the controls, moves its world by one step and paints 192 by 128 pixels (160 by 144 on the Remote) out of eighteen colours.

| Path | What it holds |
| --- | --- |
| `pocket.h`, `pocket.c` | The core: controls, pictures, sounds, the game list, pause and results |
| `games/` | One file per game |
| `catalog.c` | The order of the games |
| `web/wasm.c` | The browser's door to the core |
| `tools/` | Building and playing without a phone |

## Try a change

`play.py` needs Python with Pillow and a C compiler. It lets the game's own player play a round with memory checks on, then saves twelve moments of it.

```bash
python3 pocket/tools/play.py gem-rush --seconds 40 --sheet gem-rush.png
python3 pocket/tools/play.py gem-rush --rounds
```

`--player idle` holds nothing and `--player mash` presses at random. A round should end soon for the first, a little later for the second, and last a minute or more for the game's own player.

Build the browser's file with [Zig](https://ziglang.org) 0.15 or later, then open the controller and press PRACTICE.

```bash
pocket/tools/build-web.sh web/pocket.wasm
```

## Add a game

Copy the shape of an existing file in `games/`: a name, one sentence of at most 44 letters, the controller it belongs to, up to three named keys and the four functions `start`, `step`, `draw` and `bot`. Add it to `catalog.c`. Write `{A}` and `{B}` where the sentence means those keys. The controller prints the player's own letters or shapes there.
