# Python

Python 3.10+ bindings for the [native C core](https://controller.plus/sdk/integrations/native/README.md), using `ctypes`. There is no compiled Python extension. Input, roster reconciliation, event decoding, press counts and command validation run through the shared C library. Returned Python states, players and event payloads are detached copies.

Start with the runnable [pygame game](https://controller.plus/sdk/examples/pygame-starter/README.md) for a QR, two to four phones, movement, feedback, leave/resume and shutdown.

## Install and build

From the SDK root, choose an absolute scratch path outside the checkout:

```sh
export scratch=/absolute/path/to/scratch
mkdir -p "$scratch"
export TMPDIR="$scratch/tmp"
export PIP_CACHE_DIR="$scratch/pip-cache"
mkdir -p "$TMPDIR" "$PIP_CACHE_DIR"
python3 -m venv "$scratch/venv"
"$scratch/venv/bin/python" -m pip install ./integrations/python
cmake -S integrations/native -B "$scratch/native" -DCONTROLLER_PLUS_BUILD_SHARED=ON -DCMAKE_BUILD_TYPE=Release
cmake --build "$scratch/native" --parallel 2
export CONTROLLER_PLUS_LIBRARY="$scratch/native/libcontroller_plus.dylib"
```

Linux uses `libcontroller_plus.so`; Windows uses `controller_plus.dll` and may place it in `Release/`. Match the library architecture to Python. Use the shared library built from the **same SDK source** as the bindings: C struct layouts are part of the ABI and have no runtime version query. Rebuild after updating the SDK. The package version follows this checkout's current SDK version; installation does not publish anything.

Library lookup is: an explicit `library=` file/directory, then `CONTROLLER_PLUS_LIBRARY`, then the platform filename beside `controller_plus/__init__.py`. A copied library beside the installed package is useful for distributing a game. No system-library search or toolchain download occurs. The package wheel excludes native binaries; supply the matching shared library separately, or copy it beside the installed module as part of your game's platform-specific packaging.

## Connect the game

Keep the SDK's Node `ControllerHost` beside the Python process. It already serves the phone page, QR and WebSocket protocol, and owns seats and feedback delivery. Python connects as the game host over JSON WebSocket. Reusing that server avoids a second phone-server implementation. The one runtime dependency is `websocket-client`; the standard library does not provide a complete WebSocket client. `pygame-ce` is needed only by the example.

Pass `ControllerHost.credentials()` to the authorized Python process through an anonymous pipe or another private runtime channel. It contains `endpoint`, `room`, `hostToken` and `joinURL`. Never place the host token in a game asset, source file, log, phone view or public state. Show only the player `joinURL`/QR. See the [host protocol](https://controller.plus/docs/protocol.html) for compatible relays.

```python
from controller_plus import Button, HostConnection, Lifecycle, PlayerEvent

# credentials is received privately from your Node host at runtime.
with HostConnection(credentials) as room:
    while game.running:
        for event in room.poll():
            if isinstance(event, Lifecycle):
                game.seat_changed(event.kind, event.player)
            elif isinstance(event, PlayerEvent) and event.receipt:
                game.feedback_result(event.player_id, event.receipt)
        for player_id, player in room.players.items():
            if player.connected:
                game.move(player_id, room.movement(player_id), game.dt)
                for _ in range(room.presses(player_id, Button.SOUTH)):
                    game.dash(player_id)
                    room.rumble(player_id, low=0.5, high=0.2,
                                duration_ms=120, request_id=game.next_feedback_id())
        game.draw()
```

`poll()` applies every input sample before returning, so a whole tap between game frames remains in `presses()`. Repeated held samples add no press. `presses()` returns and clears one button's pending count. `state()` returns four axes and sixteen buttons. `movement()` uses the C left-stick plus D-pad helper, normalizes diagonals and defaults to no additional phone deadzone. Movement is sampled with frame delta time, not multiplied by packet count.

Call `poll()` and all game-facing methods from **one game thread**. The I/O thread only queues messages and handles pings. Phones stay connected while your game loads a level: messages wait, up to 4 MB, which is over a minute of four players moving their sticks. Beyond that the connection ends, clears input and reconnects for a fresh roster. A sample keeps its arrival time while it waits, and a press made more than a second before your game reads it is not counted. Input expires after one second by default (`timeout=` changes this). Focus loss can call `room.hub.neutralize()`.

`ready` requires welcome **and the first roster**, including an empty roster. `HostEvent` reports `welcome`, `ready`, `roster`, `disconnected` and `error`; its `data` carries the corresponding frame or error details. The client uses JSON v1 and negotiates `input-time`, `surface-patch`, `motion-state` and `view-result`. `features` holds the accepted names and is empty with an older host. Unknown valid frames are ignored; binary wire format 1 is not requested.

## Open a room without a server of your own

`create_relay_room` opens a room on a Controller+ relay, so nothing has to run beside your game:

```python
from controller_plus import HostConnection, create_relay_room

opened = create_relay_room("my-game", "My Game", max_players=4)
print("Code:", opened.join_code)           # six characters, typed under ENTER CODE
with open("join.svg", "w") as picture:
    picture.write(opened.qr_svg)           # the join link as a QR code
with HostConnection(opened.credentials) as room:
    ...                                    # the loop above; leaving the block ends the room
```

The room opens on the relay that answers this computer fastest. The first room of a run takes up to about a second longer for that, and the call waits for the answer, so make it while your game loads. `relay="https://controller.plus"` names a relay instead. When no room can be opened, `RelayRoomError` says why in `code` and, when the relay is busy, how many seconds to wait in `retry_after`.

## Seats and output

`players` is a fresh dictionary of `Player(id, name, connected)` values. `reserved` means a listed seat is offline. `Lifecycle.kind` is `join`, `leave`, `resumed` or `removed`. A connected seat removed from the roster emits leave, then removed. A quick phone refresh can keep its connection continuously seated; a later roster need not contain a leave/resumed transition. Names may change without a lifecycle event, so redraw them from `players`.

An observed host disconnect immediately makes `ready` false and reads neutral. An unresponsive socket times out after eight seconds without a JSON reply; held input still expires after one second. The next `poll()` emits leaves, drops pending actions and keeps known IDs locally offline. Automatic reconnect reconciles the next roster and buffers initial input replay until then. Restore current views on readiness; do not replay old sound/rumble. `reconnect=False` disables retries. Authentication/expiry/version errors stop retries and arrive as errors. `close()` stops retries, interrupts receive, joins the I/O thread and clears input; context-manager exit calls it too.

| HostConnection method | Purpose |
| --- | --- |
| `set_view(id, view)` | Send a private view; the host validates game-specific fields. |
| `instruments(id, patch)` | Strict gamepad readout patch; null deletes fields. Node coalesces updates at 20 Hz. |
| `patch_surface(id, patch)` | Strict display-only surface patch; requires negotiated support. Node saves/coalesces updates at 20 Hz. |
| `publish(public_state)` | Publish explicitly public JSON. Keep secrets separate. |
| `remove(id)` | Request permanent removal; wait for the removed lifecycle event. |
| `cue(id, cue, volume=1, request_id=None)` | Play a built-in/catalog cue. Optional arguments are keyword-only. |
| `rumble(id, low=…, high=…, duration_ms=…, request_id=None)` | Bounded vibration request. All strengths/duration are required. |
| `stop_feedback(id, channel='all', request_id=None)` | Stop sound, vibration or both. Optional arguments are keyword-only. |

These return `True` when accepted by the local socket, `False` while offline or after send failure. Neither value is server acceptance or phone delivery. Invalid/oversized commands raise `ValueError`, even while offline. Native builders cap command frames at 16,384 UTF-8 bytes; private views must also fit the host's 14,000-byte view budget. Keep publication below 180 commands/second and use the relay's smaller state budget when applicable.

`PlayerEvent` exposes the game event's `name` and copied `payload`. Validate seat, phase and payload before using an event. Valid feedback results also include `FeedbackReceipt(id, status)` and kind `feedback-result`; other/invalid receipt payloads remain ordinary events. A receipt does not prove audible sound or physical vibration. Keep important outcomes visible on screen too.

`Invitation(token, join_url)` reports a changed invitation. Refresh the QR when it arrives. A relay may send only a token, leaving `join_url` empty; rebuild it from your configured player origin and room. Initial invitations and rotations missed during host loss must come from current host credentials, not a stale saved link.

## Input times and phone diagnostics

An input returned by `HostConnection.poll()` has `InputEvent.time` in local `time.monotonic() * 1000` milliseconds. `source_time` preserves the received stamp and `time_kind` says `host`, `source` or `none`; custom transports use `Hub.apply(event, at=arrival_seconds)` then `Hub.input_time(id)` for the converted time. Standalone decoding cannot know arrival and leaves `time=None`. `room.clock(id)` and `hub.clock(id)` return `ClockEstimate(offset_ms, jitter_ms, samples)`, or None while unknown.

Input times use the receiving game's monotonic milliseconds. For a relay, the adapter maps the phone's `at`; for a direct Node host, it maps the already-converted `time` from Node's clock. The direct route's offset and jitter therefore describe the Node-to-engine clock mapping, not the phone's original clock. Estimates retain up to 128 fresh samples from ten seconds, use the smallest arrival delay and report the 90th-percentile excess as jitter. Repeated sequences do not add samples; uint32 stamps and uint16 sequences unwrap. Resume and host loss clear the estimate. Untimed inputs use arrival time.

The fastest delivery delay remains in this one-way estimate. For rhythm scoring, collect tap-minus-beat differences, take their median and subtract that signed bias from later tap times. Calibrate per player/device, reject implausible scoring windows and recalibrate after reconnect. See [timing and calibration](https://controller.plus/docs/recipes.html#rhythm-timing-and-calibration).

`MotionEvent(player_id, Motion(tilt, receiving))` has kind `status`. Tilt is `on`, `off`, `needs-permission`, `denied` or `unavailable`. `room.players[id].motion` is the latest immutable report, or None before a report on this connection. Motion replay before the initial roster is retained; leave/host loss clears it. `ViewResult(player_id, id, status)` has kind `view-result`, with `shown`, `fallback` or `unsupported`. These are phone claims for diagnostics; game rules must not wait for them.

Views are dictionaries and accept `layout="compact"`, `move`, positional `buttons`, `start`, `captions` and top-level `id` (1–64 UTF-16 units). `patch_surface` follows the [surface patch fields](https://controller.plus/docs/protocol.html#surface-patches), with None deleting a field. Target existence and the merged-view budget belong to Node. The host saves changes for phone resume and uses full views for older phones. If the host itself did not negotiate surface-patch, `room.patch_surface` returns False; send the current full view with `set_view` instead. `Commands.patch_surface` only builds JSON, so custom transports must check negotiation themselves.

Surface text limits count UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. Full-view dictionaries preserve these strings; the host reports `surface_text_too_long` before capping over-limit fields. Over-limit patches raise `ValueError` without truncation. Rebuild the native shared library after updating the binding.

The single `surface-patch` feature includes LCD `sub`, `meter` and `flash`. Meter dictionaries accept optional `label`, finite `value` in 0–1e9 and finite `max` in 1–1e9. Flash dictionaries accept optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Each dictionary replaces the whole field; partial or empty dictionaries use full-view defaults. `None` clears the whole field, omitted fields stay unchanged, and nested `None` values or unknown fields reject. Patches allow at most 160 targets and 14,000 UTF-8 bytes.

## Use your own transport

Use one `NativeLibrary(library=…)` and share it across `Hub`, `Roster`, `ButtonEdges` and `Commands`. `decode_event(raw, library=native)` wraps `tr_decode_event` and returns `InputEvent`, `Invitation`, `PlayerEvent`, `MotionEvent`, `ViewResult` or `None` for another valid frame. Malformed frames raise `ValueError`. Payload memory is copied before returning.

`Roster.apply(raw)` wraps `tr_decode_roster`/`tr_roster_apply`, returning lifecycle changes or `None` for another frame. `find(id)` and `players` return copies. Gate input on connected roster IDs and buffer replay before the first roster, as `HostConnection` does. `Roster.disconnect()` preserves offline seats for later reconciliation.

`Hub.update(id, State(axes=…, buttons=…), at=monotonic_seconds)` accepts physical/native samples. `Hub.apply(input_event)` handles decoded phone samples. It automatically feeds the C button accumulators. `state`, `movement` and `presses` poll them. `disconnect(id)` releases temporary input and pending actions; `forget(id)` permanently releases its native slot; `disconnect_all()` and `neutralize()` clear pending actions too. The C hub/roster hold at most 32 current IDs; disconnected input slots can be reused.

Standalone `ButtonEdges.update(state)`/`take(button)` wraps the C accumulator directly. Feed every sample and a neutral state after timeout/leave; counts saturate at `UINT32_MAX`. `Commands.view`, `instruments`, `patch_surface`, `state`, `remove`, `cue`, `rumble` and `stop` return bounded JSON strings for your WebSocket library to send. No method installs an OS driver or requires vendor credentials.

## Test

After installing the package and exporting the shared-library path above, from the SDK root:

```sh
ctest --test-dir "$scratch/native" --output-on-failure
"$scratch/venv/bin/python" -B -m unittest discover -s integrations/python/tests -v
```

Tests use a newly compiled C layout probe, native parsing/roster/edge/command checks, and a real Node WebSocket host on loopback port 49632. They include host loss/reconnect, early held-input replay, authentication errors, leave/resume/removal, invitation rotation, timing, Unicode patch limits, motion replay and view results. Set `CONTROLLER_PLUS_PYTHON_TEST_PORT` to another port in 49600–49699 if needed. The test host is part of the SDK checkout, so run these tests from the source distribution. The [starter's two-phone test](https://controller.plus/sdk/examples/pygame-starter/README.md) adds headless pygame and one Chrome.

To require a minimum installed controller version when opening a room, pass `requires={"controller": "1.19.0"}`. To set a different minimum for each platform, use `requires={"controller": {"ios": "1.19.0", "android": "1.20.1"}}`. Omit this argument if an older phone can play.
