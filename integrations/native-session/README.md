# Native host session (optional)

`controller_plus_session` connects a C or C++ game to a Controller+ host: your own Node `ControllerHost` over `ws://` or `wss://`, or a relay room. It wraps the unchanged [C99 core](../native/README.md): the roster, held input, press counts and command builders are the same code, and the C library keeps building with no extra dependency. This one is optional and needs a C++20 compiler, Boost and OpenSSL. It is JSON v1 over WebSocket only: no WebRTC/peer path and no binary wire format.

A network thread owns the socket (Boost.Beast and Asio; no hand-written WebSocket framing or TLS). Everything else runs on **your game thread**: call `cp_session_poll` every frame and use all other `cp_session_*` functions from that same thread.

## Install and build

macOS: `brew install cmake boost openssl@3`. Debian/Ubuntu: `apt install cmake libboost-dev libboost-json-dev libssl-dev`. Needs Boost 1.80+ (1.90 tested), OpenSSL 3 and CMake 3.16+. SDL3 is only needed for the optional adapter.

```sh
scratch=/absolute/path/to/scratch
cmake -S integrations/native-session -B "$scratch/session" -DCMAKE_BUILD_TYPE=Release \
      -DOPENSSL_ROOT_DIR=/opt/homebrew/opt/openssl@3     # macOS Homebrew only
cmake --build "$scratch/session" --parallel 2
cmake --install "$scratch/session" --prefix /usr/local   # optional: headers, static and shared libraries
```

Targets: `controller_plus_session_static` (alias `controller_plus_session`) and `controller_plus_session_shared` (`libcontroller_plus_session.dylib/.so`, for LuaJIT, Python ctypes, Rust or Zig FFI). Both embed the C core. With Homebrew the shared library loads Boost.JSON, Boost.Container and OpenSSL as dynamic libraries from their install folders, so ship or install those beside it. Linking the static library needs `Boost::json`, `OpenSSL::SSL`, `OpenSSL::Crypto` and threads, and a C++ link step (set `LINKER_LANGUAGE CXX` for a C-only project, as the examples do). The plain core build is unaffected: `integrations/native` configures without C++ unless you pass `-DCONTROLLER_PLUS_BUILD_SESSION=ON`.

## A game in 30 lines

```c
#include "controller_plus_session.h"

cp_options options; cp_options_init(&options);
char error[256];
cp_session *session = cp_session_open_credentials(credentials_json, length, &options, error, sizeof error);
if (!session) { fprintf(stderr, "%s\n", error); return 1; }   /* the message never contains the token */

while (running) {
    cp_event e;
    while (cp_session_poll(session, &e)) {
        if (e.type == CP_EVENT_JOIN || e.type == CP_EVENT_RESUMED) show_seat(e.player_id, e.name);
        if (e.type == CP_EVENT_LEAVE)   pause_seat(e.player_id);   /* keep the score */
        if (e.type == CP_EVENT_REMOVED) delete_seat(e.player_id);  /* gone for good */
    }
    float move[2];
    cp_session_movement(session, "p1", move);                      /* zero extra deadzone */
    for (uint32_t n = cp_session_presses(session, "p1", TR_SOUTH); n; n--) jump("p1");
    cp_session_cue(session, "p1", "game.jump", 1.0f, NULL);
}
cp_session_close(session);    /* neutral input, normal WebSocket close, token zeroized */
```

`examples/native-session` is a complete terminal game with a Node launcher that shows the QR code and join link. `controller_plus::Session` in `controller_plus_session.hpp` is the C++17 RAII wrapper over the same functions.

## What the session guarantees

| Situation | Behavior |
| --- | --- |
| Seats | Keyed by the host's stable player ID (`p1`). Display names are never used for identity, so two players named "Sam" stay separate. |
| `CP_EVENT_READY` | The first authoritative roster of a connection. Samples that arrive before it, or just before the roster that seats their player, are held and applied in order after it. Commands return `CP_NOT_READY` until then. |
| Host connection lost | `CP_EVENT_LEAVE` per seat, then `CP_EVENT_DISCONNECTED`. Input is neutral at once, unconsumed presses are cleared, every command is refused, and queued outgoing frames are dropped. It retries after `retry_delay_ms` unless an error is fatal. |
| Reconnect | A new `WELCOME` and roster. Seats still held by the host come back as `CP_EVENT_RESUMED`. A button held through the outage is learned as held but **not counted as a press**: edges lost during an outage are never replayed. |
| Phone leaves and returns | Neutral on `LEAVE`, same seat on `RESUMED`. The first sample after resume only seeds the held mask; a real press after it counts once. |
| Stale release healed by the host | `INPUT` with `recovered = 1` restores the held state without a press. |
| `CP_EVENT_REMOVED` | Permanent (removed or expired seat). Drop the seat's game state. |
| Level load | Phones stay connected while the game reads nothing. Frames wait, up to 4 MB, which is over a minute of four players moving their sticks. A press made more than a second before the game reads it is not counted. Beyond 4 MB the connection drops and reconciles from a new roster (`ERROR code=queue_overflow`), never a partial history. |
| Bounds | Incoming frames over 262,144 bytes close the connection. Outgoing frames: 16,384 bytes, 256 queued, 1 MiB. At most 512 frames before the first roster. `cp_session_send` accepts only a JSON object. |

Errors arrive as `CP_EVENT_ERROR` (`code`, `message`, `fatal`). Fatal codes (`unauthorized`, `invalid_resume`, `room_expired`, `room_closed`, `version_mismatch` and similar) stop retrying. Transport errors such as `transport_error` (including a failed certificate check) and `timeout` retry. Unanswered pings close a stale socket after 8 seconds.

## Credentials and invitations

`cp_options.host_token` grants host authority. Pass it by an anonymous pipe, a private file or process memory, never a command-line argument, environment variable, log or player-facing screen. The library does not log it, keeps it out of events and errors, and overwrites its copy on close. `cp_session_join_url()` returns the **player** invitation (not secret); it follows `CP_EVENT_INVITATION` when the host rotates the link after a removal. A relay may send only a token without a link: rebuild the link from your relay origin and room if `cp_session_join_url` returns 0.

**Developer host.** Run `ControllerHost` in Node (see [node-host](../../docs/sdk-node-host.md)), pass `JSON.stringify(host.credentials())` to your game on stdin, and show `host.qrText()` or `host.qrSVG()` to players. `examples/native-session/host.mjs` does exactly this. Players open the link in a browser (the host serves `/join` through `serveControllerAssets`) or scan it in the Controller+ app.

**Relay room, created from C.** `cp_room_create` makes the same `POST <relay>/relay/api/rooms` call as the JavaScript `createRoom` and returns the room, endpoint, host token, player link, six-character join code and the service's QR SVG. `cp_session_open_room` connects with it, `cp_room_free` zeroizes the token, and `cp_session_end_room` ends the room on the relay. Rooms count against your network's open-room limits, so end them when you finish. Leave `cp_room_options.relay` NULL and the room opens on the Controller+ relay that answers this computer fastest. The first room of a run takes up to about a second longer for that, and the call waits for the answer, so make it while your game loads. Or name a relay. Only `https://` relays are accepted, plus `http://` on loopback for local relays; the answer's WebSocket endpoint must be `wss://` or loopback `ws://`.

## TLS

`wss://` and `https://` verify the **certificate chain and the host name** (for IP hosts, an IP subject alternative name), with TLS 1.2 or newer. There is no switch to turn that off, and none is suggested anywhere. Trust comes from the OpenSSL default store (on macOS Homebrew, its `cert.pem`; set `SSL_CERT_FILE` to point elsewhere). For a private CA, a developer's own certificate authority, put the CA in a PEM file and set `cp_options.ca_file` (or `cp_room_options.ca_file`): it adds to, and never replaces, normal verification. A server whose certificate does not name the host you dialed is refused even if its chain is trusted.

Plain `ws://` is for loopback and trusted LANs. Anyone on the path can read the host token and input on it, so use `wss://` across any network you do not control.

## API summary

See [`controller_plus_session.h`](include/controller_plus_session.h), the authority for layouts. Keep it in step with LuaJIT/FFI declarations: `cp_abi_version()` returns `CP_ABI_VERSION` (1) and `struct_size` fields guard each options struct.

| Group | Functions |
| --- | --- |
| Open/close | `cp_options_init`, `cp_session_open`, `cp_session_open_credentials`, `cp_session_open_room`, `cp_session_close` |
| Frame loop | `cp_session_poll` (events), `cp_session_ready`, `cp_session_roster`, `cp_session_features`, `cp_session_join_url` |
| Input | `cp_session_state`, `cp_session_movement`, `cp_session_presses`, `cp_session_clock` |
| Commands | `cp_session_cue`, `_rumble`, `_stop_feedback`, `_view`, `_instruments`, `_patch_surface`, `_state_public`, `_remove`, `_end_room`, `_send` |
| Rooms | `cp_room_options_init`, `cp_room_create`, `cp_room_free` |

Commands return `CP_SENT` (handed to the socket, not received or obeyed by the phone), `CP_NOT_READY`, `CP_INVALID` (bad argument or a frame the core builder rejects, including over-limit views), `CP_NOT_NEGOTIATED` (surface patch with a host that did not grant it) or `CP_BUSY` (outgoing queue full). Feedback receipts arrive as `CP_EVENT_FEEDBACK_RESULT` and are not proof of physical output. `payload_json` of a custom `CP_EVENT_PLAYER_EVENT` is borrowed until the next poll; validate it against the seat and game phase.

## LuaJIT and other FFI

The header is plain C: fixed-size arrays, no bitfields, no callbacks. `ffi.cdef` has no preprocessor, so substitute these constants and drop the `#` lines: `TR_MAX_DEVICES 32`, `TR_ID_SIZE 64`, `TR_NAME_SIZE 128`, `CP_CODE_SIZE 48`, `CP_MESSAGE_SIZE 192`, `CP_URL_SIZE 2049`, then load `controller_plus.h` before `controller_plus_session.h`. `tests/lua/probe.lua` does this and runs a session with LuaJIT. Allocate `cp_event` and `tr_state` once and reuse them.

## SDL3 adapter

`sdl/controller_plus_sdl3.h` (header only, `-DCONTROLLER_PLUS_SESSION_SDL3=ON` builds its check) turns each connected phone into a standard SDL3 gamepad (a virtual joystick SDL maps itself). Feed it every event, call `cp_sdl_pads_update` once per frame, and read pads with the usual `SDL_Gamepad` API. `SDL_RumbleGamepad` on that pad sends rumble to the phone. A seat that leaves, is removed or loses the host connection is detached like an unplugged pad. Initialize SDL with `SDL_INIT_GAMEPAD`. SDL2 is not supported by this header.

## Tests

```sh
cmake -S integrations/native-session -B "$scratch/session" -DCMAKE_BUILD_TYPE=Release -DCONTROLLER_PLUS_SESSION_TESTS=ON -DCONTROLLER_PLUS_SESSION_SDL3=ON
cmake --build "$scratch/session" --parallel 1
SESSION_TEST_TMP="$scratch" node --test --test-concurrency=1 integrations/native-session/tests/
SESSION_TEST_TMP="$scratch" node --test examples/native-session/test.mjs   # after building the example into "$scratch/sample"
```

The tests build a real Node `ControllerHost`, connect the compiled C session, and drive it with real SDK `Session` phones, a TCP forwarder that cuts the game's connection, and a TLS host with a generated test CA (needs the `openssl` command). They use local ports 49020 to 49025. The relay-room test talks to a small local stub that imitates the room API: it checks the request and the answer handling, not the real service.
