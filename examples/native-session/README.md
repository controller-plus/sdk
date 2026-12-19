# Native session: Dot Catch

A terminal C game on the optional [native session](../../integrations/native-session/README.md). Phones move a dot with the left stick, press the bottom button to grab the target (a cue plays on a hit), and the right button dashes with a short rumble. Seats are keyed by player ID: a phone that drops keeps its score and comes back to the same seat.

Needs Node 22+, CMake 3.16+, a C++20 compiler, Boost and OpenSSL (`brew install cmake boost openssl@3` on macOS). From the SDK root:

```sh
node examples/native-session/host.mjs
```

The launcher builds the game, starts your own `ControllerHost` on `http://127.0.0.1:49025` and prints the **QR code and join link**. Scan the QR with the Controller+ app or your phone camera, or open the link in a browser. For phones on your Wi-Fi, set `PUBLIC_ORIGIN=http://<your-computer-ip>:49025` (the phone cannot reach `127.0.0.1`). `PORT` changes the port, `NATIVE_SESSION_EXE` reuses a built game, `NATIVE_BUILD_PARENT` chooses where the build goes.

The host credentials go to the game over its private stdin pipe; the link is the only thing players see. If CMake cannot find OpenSSL on macOS, add `-DOPENSSL_ROOT_DIR=$(brew --prefix openssl@3)`. To build by hand:

```sh
cmake -S examples/native-session -B "$scratch/sample" -DCMAKE_BUILD_TYPE=Release
cmake --build "$scratch/sample" --parallel 2
```

Run without Node by opening a relay room from C: `"$scratch/sample/dot_catch" --relay` (or `--relay https://your-relay`). It prints the room code and join link and writes `dot-catch-invite.svg`, the relay's QR image. This creates a real room on the relay; it ends when you quit the game with Ctrl+C.

```sh
NATIVE_SESSION_EXE="$scratch/sample/dot_catch" SESSION_TEST_TMP="$scratch" node --test examples/native-session/test.mjs
```

The test runs the built game against the Node host with two SDK `Session` phones: seats, steering to the dot, a scoring press, feedback to the right phone only, leave and resume with the score kept, removal, and shutdown with the port released. Real phone cameras, speakers, vibration motors and a Wi-Fi network are device checks.
