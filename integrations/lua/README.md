# Controller+ for Lua, LuaJIT and LÖVE

Phones as game controllers for a Lua game. Each phone owns one player, named by a stable **player ID** (never by its name). A button held when the host connection comes back is learned without a press. Leaving a game puts the seat at neutral, and a returning phone gets its seat back. Private screens, sound and rumble go to one phone through the same JSON protocol as every other Controller+ engine.

The Lua package contains no WebSocket or TLS code. The shared **native session** library (C ABI version 1, in `integrations/native-session`) does all network work: it connects to your own ControllerHost or a relay room, verifies `wss://` certificates and host names, validates every frame and reconnects. This package is the Lua face of it.

## Pick your runtime

| Your Lua | How it reaches the native library | Status |
| --- | --- | --- |
| **LuaJIT** (including LÖVE 11, which embeds LuaJIT) | `ffi` backend, `controller_plus/ffi_backend.lua`. Nothing to compile except the native library. | Run against a real ControllerHost on macOS arm64 (see Status). |
| **Plain Lua 5.1 to 5.4** (no `ffi`) | The small C module `controller_plus_core` (`csrc/controller_plus_lua.c`), built with CMake. | Passed live two-phone tests with Lua 5.4.9 and with the LuaJIT 5.1 C API. Stock 5.1, 5.2 and 5.3 still need a run. |
| **Another embedding** | `cp.use(raw)` accepts any object with the same functions as the FFI backend. | Used by the unit tests with a fake. |

Plain Lua can not open a native library by itself, so it always needs the C module. Both backends give the same Lua API.

## 1. Get the native session library

You build it once from this SDK's source. It needs a C++20 compiler, CMake 3.16+, OpenSSL 3 and Boost 1.80+ with the `json` library (Boost.Beast and Asio are headers). No account, key or network access is needed. Use one build process (`-j1`) on a busy machine.

```sh
cmake -S integrations/native-session -B build/native -DCMAKE_BUILD_TYPE=Release
cmake --build build/native --target controller_plus_session_shared -j1
```

The result is `build/native/libcontroller_plus_session.dylib` (macOS), `.so` (Linux) or `controller_plus_session.dll` (Windows, possibly under `Release/`). Its CPU architecture must match your Lua or LÖVE (an arm64 LÖVE needs an arm64 library).

| Platform | Install the build tools | Tested |
| --- | --- | --- |
| macOS | `brew install cmake openssl@3 boost`. If CMake can not find OpenSSL add `-DOPENSSL_ROOT_DIR="$(brew --prefix openssl@3)"`. | Yes, macOS arm64, AppleClang. |
| Linux (Debian, Ubuntu) | `sudo apt install build-essential cmake libssl-dev libboost-dev libboost-json-dev` | No. |
| Windows | Visual Studio 2022 Build Tools, then `vcpkg install openssl boost-json boost-beast boost-asio` and pass `-DCMAKE_TOOLCHAIN_FILE=<vcpkg>/scripts/buildsystems/vcpkg.cmake` | No. |

Tell Lua where the library is, in one of three ways: `export CONTROLLER_PLUS_LIBRARY=/full/path/to/libcontroller_plus_session.dylib`, or pass `library = "..."` to `cp.open`, or keep the file in the folder you run from. Do not ship someone else's prebuilt copy: build it from the source you reviewed.

For a LÖVE game that you ship, put the library next to the game executable and pass its full path with `library =`. Packaging and fused builds are untested.

### Plain Lua only: build the C module

```sh
cmake -S integrations/lua -B build/lua -DCMAKE_BUILD_TYPE=Release \
  -DLUA_INCLUDE_DIR=/path/to/lua/include \
  -DCONTROLLER_PLUS_SESSION_LIBRARY=$PWD/build/native/libcontroller_plus_session.dylib
cmake --build build/lua -j1
```

Put `controller_plus_core.so` (or `.dll`) on `package.cpath`. The module is linked to the native library by its full path. `cp.open` uses it when `ffi` is missing, or when you pass `backend = "module"`.

## 2. Try the sample

Dot Dash is in `examples/love-dots`. Every phone is a dot. The left stick moves it, the bottom button dashes, stars score, the phone shows the score on its display. Walk away and come back to keep your seat. It needs Node 22 and `npm ci` once in the SDK folder.

```sh
node examples/love-dots/launch.mjs      # starts the host, then runs `love examples/love-dots`
```

The launcher starts a local host and passes its **private** credentials to the game on standard input (one JSON line). Players scan the QR drawn in the window (loaded from the host's own `/qr.png` on loopback) or open the link printed in the terminal. Real phones on your Wi-Fi need `--origin http://<this computer's LAN address>:49040 --bind 0.0.0.0` (the default listens on loopback only). Keep the window focused, Esc quits. `love` comes from [love2d.org](https://love2d.org) (LÖVE 11.x); install it by the method you trust for your platform.

Without LÖVE, the same game code runs under LuaJIT with a recording stand-in for `love`:

```sh
node examples/love-dots/launch.mjs --command "luajit examples/love-dots/tests/headless.lua /tmp/stop"
```

## 3. Use it in your game

```lua
local cp = require("controller_plus")

function love.load()
  -- credentials: the JSON of ControllerHost.credentials(), from a pipe, never from source code
  session = assert(cp.open{
    credentials = cp.read_credentials(io.stdin),
    actions = cp.actions{ jump = "south", fire = { "west", "r2" } },
  })
  scores = {}                      -- keyed by player ID
end

function love.update(dt)
  for _, e in ipairs(session:poll()) do          -- once per frame
    if e.type == "removed" then scores[e.id] = nil end   -- seat gone for good: drop progress
    if e.type == "join" then session:view(e.id, { kind = "gamepad", completeControls = true }) end
  end
  for _, p in ipairs(session:connected()) do
    local x, y = session:move(p.id)
    if session:pressed(p.id, "jump") > 0 then          -- presses since the last poll
      session:cue(p.id, "ui.confirm")
      session:rumble(p.id, 0.4, 0.2, 120)
    end
  end
end

function love.quit() session:close() end         -- releases input, stops the thread
```

Rules the API keeps for you:

- **Seats are keyed by `player.id`.** `session:player(id)`, `session:seats()` (join order, away seats stay listed with `connected = false`), `session:connected()`. Names are for display only.
- **`poll()` once per frame.** It returns events (`ready`, `join`, `resumed`, `leave`, `removed`, `input`, `invitation`, `player-event`, `feedback-result`, `motion`, `view-result`, `disconnected`, `error`) and refreshes held state and press counts. `leave` keeps game progress, only `removed` ends it.
- **Presses are counts, held is a level.** `pressed(id, name)` is the number of fresh presses since the previous poll; `down(id, name)`, `button`, `axis("lx"|"ly"|"rx"|"ry")` and `move(id)` read the held state. A seat that is away, or a host that is not ready, reads neutral. A button already held when the host connection comes back never counts as a press. A phone that rejoins its seat starts neutral, so a press after it returns is an ordinary press.
- **Names are your game's actions.** Buttons are `south east west north l1 r1 l2 r2 select start l3 r3 up down left right` (positions, not brand glyphs). An unknown action or button raises an error, so a typo is not silent.
- **Commands return `true` or `false, reason`** (`not_ready`, `invalid`, `not_negotiated`, `busy`, `closed`): `cue`, `rumble`, `stop_feedback`, `view`, `instruments`, `patch_surface`, `publish`, `remove`, `end_room`. `true` means the frame left the socket, not that the phone played it. Look for the `feedback-result` event. Values are checked in Lua first (ranges, finite numbers, UTF-8, a 256 KB cap); the native library checks them again.
- **Connection state:** `session.status` is `connecting`, `ready`, `reconnecting`, `failed` (fatal error such as a wrong host token, no retry) or `closed`. `session.last_error` has a `code` and a `message` that never contains a token.
- **Relay rooms:** `cp.open_room{ game_id = "my-game", game_name = "My Game" }` creates a room on the Controller+ relay that answers this computer fastest (or the one in `relay =`) and returns the session and a room table with `join_url`, `join_code` and `qr_svg`. A local instance of the Controller+ relay exercised creation, the QR and six-character code, two seats, targeted rumble, a receipt and room shutdown.

`cp.json.encode` builds views and patches from Lua tables (`cp.json.array{}` marks an empty array, `cp.json.null` deletes a field). There is no JSON parser here: network JSON is only ever parsed by the native library. A `player-event` carries its payload as raw JSON text. Parse it with your own library and check every field.

## Security notes

- The host token is private authority. Read it from a pipe or a protected file, never print it, and never send it to a phone. `cp.open` copies it into the native session, which zeroizes it on close. Error messages never contain it.
- For `wss://` the native library is built to verify the certificate chain and the host name against the system roots; this package only passes the URL through and was not tested against TLS. A private CA is trusted with `ca_file = "/path/ca.pem"`, never by switching verification off. There is no such switch in this package.
- Keep the example host on loopback unless phones must reach it (`--origin` with a LAN address). Allow the Node host through your firewall only on a network you trust.
- The library loader refuses a native library with another ABI version.

## Tests

`integrations/lua/scripts/smoke.sh` builds the native library (one process), compares the `ffi.cdef` against the real headers (62 sizes and offsets), runs the unit tests, then plays against a local `ControllerHost` with SDK `Session` phones. Run it from the SDK folder:

```sh
NATIVE_SESSION_DIR=integrations/native-session LUA_INCLUDE_DIR=/path/to/luajit/include integrations/lua/scripts/smoke.sh "$HOME/cp-lua-smoke"
```

| Test | What it proves |
| --- | --- |
| `tests/check_layout.lua` | The hand copy of the C declarations matches the headers byte for byte. |
| `tests/unit.lua` | The Lua layer, against a **fake** backend (synthetic). |
| `tests/session.test.mjs` | Real host, real phones: ownership by ID, press, feedback to the right phone, host connection drop while holding a button, leave and resume while holding, removal, wrong token, clean stop. Run with `CP_BACKEND=module` for the C module. |
| `examples/love-dots/tests/game.test.mjs` | Dot Dash's own code (`main.lua` callbacks `love.load`, `love.update`, `love.draw`, `love.quit`) under LuaJIT with a recording **stand-in for `love`**. Not a LÖVE run. |

## Status

Tested on macOS arm64 with LuaJIT 2.1, Node 22 and the native library built with AppleClang. Dot Dash ran in LÖVE 11.5 with two simulated phones. Stock Lua 5.4.9 passed all 49 unit checks and three live session checks. The native session used for both was `f6e3074`. Linux, Windows, physical QR scanning, hardware output and packaged games still need tests. See [engine integrations](../../docs/integrations.md).
