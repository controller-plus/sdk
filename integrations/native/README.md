# Native C/C++ core

This C99 library tracks normalized input, remaps controls and releases stale samples. It has no network, engine or OS dependency. Connect your WebSocket library and send the JSON v1 host handshake with runtime credentials. Keep host authority out of source and player views.

For a ready-made WebSocket client, roster handling and reconnects, see the optional [native session](../native-session/README.md) (C++ transport, plain C API).

Start with the runnable [native C game](https://controller.plus/sdk/examples/native-c/README.md). It includes a Node transport, runtime credentials, two-phone checks and shutdown. The [public header](include/controller_plus.h) defines the C layouts; rebuild callers and update handwritten FFI structs when those layouts change.

## Seats and input

Keep a `tr_roster` separately from the `tr_hub` input cache. Initialize the roster to zero. Decode `state` with `tr_decode_roster` and pass it to `tr_roster_apply`. Each `tr_player` has `id`, UTF-8 `name` and `connected`. A listed, disconnected player has a reserved seat.

The lifecycle callback reports `TR_JOIN` for a new active seat, `TR_LEAVE` for a disconnect, `TR_RESUMED` for a known seat returning, and `TR_REMOVED` when an ID disappears. Resumed replaces join in this callback. Removing a connected seat fires leave, then removed. Removal and reservation expiry use the same removed event; the frame contains no reason. Callbacks run after the roster update. Player pointers passed to callbacks are temporary.

```c
static void lifecycle(void *context, tr_lifecycle event, const tr_player *player) {
    tr_hub *hub = context;
    if (event == TR_LEAVE) tr_hub_disconnect(hub, player->id);
    if (event == TR_REMOVED) tr_hub_forget(hub, player->id);
    /* Update your game seats on TR_JOIN, TR_RESUMED and TR_REMOVED. */
}

/* Keep these objects across host reconnects. */
tr_hub hub;
tr_hub_init(&hub, 1.0);
tr_roster roster = {0}, snapshot;
if (tr_decode_roster(json, length, &snapshot) == 1) {
    tr_roster_apply(&roster, &snapshot, lifecycle, &hub);
    /* Draw the roster. The first state after welcome is the ready snapshot. */
}
```

Use `tr_roster_find` to look up a seat. The returned pointer lasts until the next roster update. A host drop calls for `tr_hub_disconnect_all` and `tr_roster_disconnect`. Keep known IDs until the next server roster so resumed and removed can be reconciled. While offline, actual server presence is unknown. Reapply the first roster after every host welcome, including an empty one.

`tr_decode_host_frame` returns 1 for device-input/device-left, 0 for another frame and -1 for malformed data. Check the result, then call `tr_hub_apply` with a monotonic timestamp. The legacy `tr_packet.removed` flag means device-left, not permanent seat removal. Input is a sample, not a seat event. Use roster callbacks to announce players. For roster-aware input, accept device-input only for connected roster IDs; a removal can first send a neutral sample. Initial connected samples can arrive before the first roster, so buffer them until reconciliation if immediate held input matters.

`tr_hub_apply` and `tr_hub_update` return **0 on success, -1 on failure** (invalid arguments or no available device slot). The decoder's success value is 1; these hub methods use a different contract.

`tr_hub_disconnect` neutralizes a temporary disconnect and keeps its ID while there is room. An empty slot is used first. If all 32 entries have IDs, the oldest disconnected slot is reused. Connected entries are never evicted, even when stale. `tr_hub_forget(hub, id)` clears the entry permanently; call it for removed or expired seats. Unknown IDs do nothing. Returned state pointers may be reused on a later allocation, so do not retain them across updates.

`tr_hub_state` neutralizes samples older than the configured timeout. A stale sample alone does not disconnect a device. `tr_hub_neutralize` releases controls for focus loss while preserving connections. Physical samples enter through `tr_hub_update`. The input hub and roster each support 32 IDs, with 64-byte ID buffers. Rosters over that limit are rejected in full. Recompile callers after updating the public structs.

Phone input is already shaped by its controls. Use `tr_move_vector(input, 0, move)` for zero extra deadzone. `tr_profile_default` uses a 0.12 deadzone for physical pads; set `profile.deadzone = 0` before applying that profile to phone input unless the game needs another deadzone.

## Host events

`tr_decode_event(json, length, &event)` decodes the actual engine host stream. It returns 1 for a recognized event, 0 for another frame type, or -1 for malformed data or a frame over 262,144 bytes. The output is unchanged on 0 or -1. Transport stays caller-owned.

| `event.type` | Data |
| --- | --- |
| `TR_HOST_DEVICE_INPUT` | `event.data.device`: player ID and normalized input. |
| `TR_HOST_DEVICE_LEFT` | `event.data.device`: ID, neutral state and `removed = 1` (temporary leave). |
| `TR_HOST_INVITATION` | `event.data.invitation`: token and optional `join_url`. |
| `TR_HOST_PLAYER_EVENT` | `event.data.player`: `player_id`, event name and raw payload object. |
| `TR_HOST_FEEDBACK_RESULT` | The same player event, plus `receipt.id` and `receipt.status`. |
| `TR_HOST_MOTION_STATE` | `data.motion.player_id` and `data.motion.motion`: typed `tilt` and boolean-like `receiving`. |
| `TR_HOST_VIEW_RESULT` | `data.view.player_id`, view `id` and typed `status`: shown, fallback or unsupported. |

The host forwards feedback results as `player-event` with event `feedback-result`, not as a separate wire frame. A recognized receipt has a valid feedback request ID and a status of `TR_FEEDBACK_PLAYED`, `TR_FEEDBACK_FALLBACK`, `TR_FEEDBACK_UNAVAILABLE` or `TR_FEEDBACK_RATE_LIMITED`. Invalid receipt contents remain ordinary player events so callers can inspect them. A receipt does not prove physical output.

`payload_json` and `payload_length` borrow the original input buffer; consume or copy them before reusing that buffer. Other decoded fields are copied. Validate game events against the player's seat and game phase. Continue using `tr_decode_roster` for `state` frames: the host sends authoritative rosters, not separate joined/resumed/removed wire events. Welcome, errors, catalogs and arbitrary public state remain caller-owned. Decode `status` without motion as an unrelated frame (0). Store the latest motion per connected player and clear it on leave/resume or host loss; it is unknown until reported again. A view result is a phone-reported diagnostic, not proof of display or a prerequisite for game rules.

## Input time and negotiated features

Add `"features":["input-time","surface-patch","motion-state","view-result"]` to the JSON host hello. Remember only the supported intersection returned in `welcome.features`; a missing list accepts none. Re-negotiate on every host connection. The C core owns no socket: callers must gate new commands/diagnostics and ignore timing metadata when timing was not accepted. It does not request binary wire format 1; relay hosts can forward phone binary input as JSON.

`tr_packet.time_kind` is `TR_TIME_NONE`, `TR_TIME_HOST` (direct `time`) or `TR_TIME_SOURCE` (relay `at`). The packet also copies optional `sequence`, `has_sequence` and `wire_sequence`. `tr_hub_apply(hub, packet, monotonic_seconds)` converts timing. `tr_hub_input_time(hub, id, &time_ms)` returns 1 for an active sample; `tr_hub_clock(hub, id, &estimate)` returns 1 after a timed sample and 0 while unknown. `tr_clock_estimate` contains `offset_ms`, `jitter_ms` and `samples`. For a custom cache, zero-initialize `tr_input_clock` and use `tr_input_clock_sample` / `tr_input_clock_read` directly.

Input times use the receiving game's monotonic milliseconds. For a relay, the adapter maps the phone's `at`; for a direct Node host, it maps the already-converted `time` from Node's clock. The direct route's offset and jitter therefore describe the Node-to-engine clock mapping, not the phone's original clock. Estimates retain up to 128 fresh samples from ten seconds, use the smallest arrival delay and report the 90th-percentile excess as jitter. Repeated sequences do not add samples; uint32 stamps and uint16 sequences unwrap. Resume and host loss clear the estimate. Untimed inputs use arrival time.

The fastest delivery delay remains in this one-way estimate. For rhythm scoring, collect tap-minus-beat differences, take their median and subtract that signed bias from later tap times. Calibrate per player/device, reject implausible scoring windows and recalibrate after reconnect. See [timing and calibration](https://controller.plus/docs/recipes.html#rhythm-timing-and-calibration).

The input structs grew in this release. Rebuild the library and all C/FFI callers together; do not load an older library with newer layouts. UTF-8 buffers hold copied view IDs of up to 64 UTF-16 units. The optional TR input32 codec is unchanged and carries no timing extension.

## Keep short taps

Reading only `tr_hub_state` once per render frame can miss a complete press/release between frames. Zero-initialize one `tr_button_edges` per player and feed **every** decoded sample before polling the counts:

```c
tr_button_edges edges = {0}; /* Keep this with the player's game state. */
/* In the input handler, after checking the connected roster ID: */
int recovered;
if (tr_decode_event_with_recovery(json, length, &event, &recovered) == 1 &&
    (event.type == TR_HOST_DEVICE_INPUT || event.type == TR_HOST_DEVICE_LEFT)) {
    tr_button_edges_apply(&edges, &event.data.device.state, recovered);
}
/* In the game loop: */
uint32_t presses = tr_button_edges_take(&edges, TR_SOUTH);
while (presses--) jump(); /* Your game's action. */
```

A recovered sample restores a held button after a delivery gap. It keeps the original press count, so one jump stays one jump. The threshold is 0.5. Held refreshes add no press; multiple taps remain separate counts until taken. Counts saturate at `UINT32_MAX`. Feed a neutral sample on host loss, leave, timeout or focus loss to release the held mask. Clear the whole accumulator when releasing a game seat. `tr_button_edges_update` returns 0 on success or -1 for invalid input; `tr_button_edges_take` returns and clears the selected count (0 for invalid arguments).

## Commands

The builders return the byte count without the trailing NUL, or -1 for invalid input, insufficient capacity or a frame over 16,384 bytes. Failure leaves the output empty. They build frames; your transport decides whether sending succeeds.

```c
char command[512];
tr_feedback hit = {0};
hit.mode = TR_FEEDBACK_CUE;
hit.id = "hit-42";
hit.cue = "game.hit";
hit.volume = 0.7f;
int bytes = tr_command_feedback(command, sizeof(command), player_id, &hit);
if (bytes > 0) {
    /* Send exactly bytes UTF-8 bytes on your ready host socket. */
}
```

`tr_command_feedback` supports cue, bounded rumble and stop, with optional request IDs. Stop uses `TR_CHANNEL_ALL`, `TR_CHANNEL_SOUND` or `TR_CHANNEL_VIBRATION`. `tr_command_view` takes one player's view JSON with a string `kind`. `tr_command_state` takes explicitly public JSON. `tr_command_remove` requests permanent seat removal. JSON strings are escaped. Raw view/state JSON is checked before embedding; game fields and server validation remain caller-owned.

`tr_command_instruments(buffer, capacity, player_id, patch_json, length)` builds a readout patch. It checks the [game readout fields](https://controller.plus/docs/input-api.html#gamepad-wheel-flight-and-remote): finite `rpm` in 0–1, boolean `shift`/`stall`, up to three printable ASCII `lcd` lines of at most 20 characters, `attitude` with roll in −180–180 and pitch in −90–90, and `charge` with a level in 0–1 for up to four of the buttons a game can have beside the pedals. Unknown fields and duplicate keys are rejected. Null removes a field; omitted fields stay unchanged. The host merges the patch into the saved gamepad view and sends phone updates at most 20 times a second, including the final trailing value. An unknown seat or non-gamepad view ignores a valid patch. The builder cannot report server acceptance.

```c
const char *patch = "{\"lcd\":[\"LAP 2/3\"],\"rpm\":0.8,\"shift\":null}";
int bytes = tr_command_instruments(command, sizeof(command), player_id, patch, strlen(patch));
/* Send bytes bytes if bytes > 0. Include <string.h> for strlen. */
```

`tr_command_patch_surface(buffer, capacity, player_id, patch_json, length)` builds the negotiated `surface-patch` command. This single feature includes LCD `title`, `text`, `sub`, `meter` and `flash`, plus key display fields:

```c
const char *patch = "{\"surface\":\"round-1\",\"parts\":{\"score\":{\"text\":\"Perfect\"}},\"keys\":{\"hit\":{\"badge\":\"100\"}}}";
int bytes = tr_command_patch_surface(command, sizeof(command), player_id, patch, strlen(patch));
/* Send only when welcome accepted surface-patch. */
```

It validates the display-only [surface patch fields](https://controller.plus/docs/protocol.html#surface-patches), null clears, IDs, Unicode lengths, duplicate fields/targets, the 160-target limit and the 14,000-byte patch budget. Target existence and the merged full-view budget are checked by the host. The host saves merged views, coalesces phone updates at 20 Hz with a trailing send and uses full views for older phones. If the host itself did not accept surface-patch, send the game's current full view with `tr_command_view` instead. Builders cannot report server acceptance.

`tr_command_view` passes through `layout: "compact"`, `move`, `buttons`, `start` and `captions`; it checks an optional top-level `id` (1–64 UTF-16 units) and the 14,000-byte view limit. Surface IDs remain separate from view-result IDs.

Surface text limits count UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. Full views pass these strings to the host, which reports `surface_text_too_long` before capping over-limit fields. Over-limit patches reject without truncation.

LCD `meter` accepts optional `label`, finite `value` in 0–1e9 and finite `max` in 1–1e9. `flash` accepts optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Each object replaces the whole field; partial or empty objects use full-view defaults. Null clears `sub`, `meter` or `flash`; omitted fields stay unchanged. Nested null values and unknown fields reject. All fields use the single `surface-patch` feature. Rebuild the native library used by Python after updating this validator.

`tr_decode_invitation` reads join-token into `tr_invitation`. Replace the displayed invitation when it returns 1. The developer host's JSON field is **`joinURL`**, decoded into the C member **`join_url`**. The relay may leave that member empty and send only `token`. Rebuild a token-only link using your configured player origin and room. Initial links, and links changed during a host outage, must come from your host's current credentials.

## Build

From this folder:

```sh
scratch=/absolute/path/to/scratch
cmake -S . -B "$scratch/native"
cmake --build "$scratch/native"
ctest --test-dir "$scratch/native" --output-on-failure
```

The default target remains the static `controller_plus` library. For ctypes, Rust FFI or Zig, opt into the shared target too:

```sh
cmake -S . -B "$scratch/native" -DCONTROLLER_PLUS_BUILD_SHARED=ON
cmake --build "$scratch/native" --parallel 2
ctest --test-dir "$scratch/native" --output-on-failure
```

`controller_plus_shared` produces `libcontroller_plus.dylib` on macOS, `libcontroller_plus.so` on Linux, or `controller_plus.dll` on Windows. Multi-configuration generators may put it in `Debug` or `Release`. Both library targets run the same native tests when shared is enabled. Load the absolute library path with `ctypes.CDLL` and declare `argtypes`/`restype` from the public header before calling it. The downloadable native source archive includes this CMake option.

The tests cover parsing, mapping, timeouts, more than 32 historical IDs, disconnect order, forget, roster reconciliation, invitations, instrument patches, host events, short taps, timing/wrap/reset, motion and view results, surface patches, Unicode limits and command bounds. Static libraries can be cross-compiled. Network stacks and physical-device APIs belong to the game.

The optional 32-byte TR codec is a separate transport extension. It is not wire format 1 and is not negotiated by standard phones. Use it only with peers that explicitly support it. This library does not install an OS driver.
