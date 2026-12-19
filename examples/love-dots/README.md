# Dot Dash (LÖVE and LuaJIT)

Every phone is a dot. Left stick moves it, the bottom button dashes (sound and rumble on that phone only), stars score, the phone's display shows the score. A phone that leaves keeps its seat, score and place, and a button held while it returns does not dash. Players are tracked by player ID.

## Run it

1. Build the native session library and set `CONTROLLER_PLUS_LIBRARY` to it: [integrations/lua/README.md](../../integrations/lua/README.md#1-get-the-native-session-library).
2. In the SDK folder run `npm ci` once, install LÖVE 11.x from [love2d.org](https://love2d.org), then:

```sh
node examples/love-dots/launch.mjs
```

The launcher starts the local host (phone page, QR, WebSocket) on port 49040 and runs `love` on this folder. It passes the private host credentials to the game on standard input. Scan the QR in the game window, or open the link the launcher prints. For real phones on your Wi-Fi add `--origin http://<LAN address>:49040 --bind 0.0.0.0`. Esc quits the game and the launcher stops the host.

## Files

- `main.lua`: the LÖVE callbacks `love.load`, `love.update`, `love.draw`, `love.quit`.
- `game.lua`: the rules. No LÖVE calls except the drawing object passed to `draw`.
- `launch.mjs`: the Node host and launcher (copy it for your own game).
- `tests/`: `headless.lua` runs `main.lua` under plain LuaJIT with a recording stand-in for `love` (not a LÖVE run); `game.test.mjs` plays it with two simulated phones, including leave, resume, a host connection drop while holding a button, and removal.

```sh
CONTROLLER_PLUS_LIBRARY=/path/to/lib node --test examples/love-dots/tests/game.test.mjs
```

To run Dot Dash in the actual engine with two simulated phones on a Mac, set `LOVE_BIN` to the LÖVE executable and `CONTROLLER_PLUS_LIBRARY` to the native session library. From the SDK root, run `node --test examples/love-dots/tests/engine.test.mjs`. The test opens the game, checks each player receives their own view, triggers a dash and verifies that only that player gets the rumble request.
