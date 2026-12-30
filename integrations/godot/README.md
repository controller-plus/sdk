# Godot 4 integration

Copy `addons/controller_plus` into your project and enable the plugin. It adds the `ControllerPlus` autoload. Supply endpoint, room and host token at runtime from your own ControllerHost. Show only the player join link or QR. Keep host tokens out of scenes, source and project settings.

Or open a room without a server of your own. It opens on the Controller+ relay that answers this computer fastest:

```gdscript
var room: Dictionary = await ControllerPlus.open_relay_room("my-game", "My Game", 4)
if room.has("error"):
    show_message(room.message)
else:
    code_label.text = room.joinCode                  # six characters, typed under ENTER CODE
    var picture := Image.new()
    picture.load_svg_from_string(room.qrSVG, 4.0)    # the join link as a QR code
    qr.texture = ImageTexture.create_from_image(picture)
```

`close()` ends the room. The first room of a run takes up to about a second longer, while the add-on finds the nearest relay. A fourth argument names a relay instead.

Connect signals before calling `connect_host` or `open_relay_room`:

```gdscript
ControllerPlus.controller_joined.connect(pair_phone)
ControllerPlus.controller_left.connect(pause_phone)
ControllerPlus.controller_resumed.connect(resume_round)
ControllerPlus.controller_removed.connect(release_seat)
ControllerPlus.roster_snapshot.connect(draw_roster)
ControllerPlus.roster_changed.connect(draw_roster)
ControllerPlus.invitation_changed.connect(refresh_invitation)
var result: Error = ControllerPlus.connect_host(endpoint, room_id, temporary_host_token)
if result != OK:
    handle_connection_error(result)
```

These callbacks belong to your game. `controller_joined(id)` still fires whenever a phone becomes active, including resume. Pair its input there. `controller_resumed(id)` adds a notification for a known seat; do not create a second player from it. `controller_left(id)` fires once when active phone input ends, including host connection loss. It does not free the seat. `controller_removed(id)` means the ID disappeared from the server roster after removal or expiry. The wire roster does not say which reason applied.

`get_roster() -> Array[ControllerPlusHub.Player]` returns detached entries with typed `id: String`, `name: String`, `connected: bool` and `reserved: bool`. Reserved means disconnected but still listed. Use IDs for seats and names for display. `phones` contains active input only.

`connection_changed(true)` means commands can be sent. `roster_snapshot(players)` follows the first valid roster after each host connection, even when empty. `roster_changed(players)` reports later roster frames and local disconnects. On host loss, inputs are cleared and known seats become locally disconnected. Their actual server status is unknown until the next snapshot. On return, active phones emit joined again, known seats also emit resumed, and missing IDs emit removed. A neutral input frame cannot revive an offline seat.

Call `remove_player(id) -> Error` to release an abandoned seat. Wait for removed; sending is not confirmation. Removal rotates the invitation. `invitation_changed(token, join_url)` carries the new token and the developer host's URL. A relay may send only a token; then `join_url` is empty. Rebuild that link from your configured player origin and room. Initial invitations come from host credentials. Fetch the current invitation on host return if rotation may have happened while offline; the wire protocol does not replay missed token changes.

Read input with `move_vector(id)`, `pressed(id, "primary")` and `input_for(id)`. `bindings` maps actions to canonical button positions. `remap` changes a player's button mapping. Guard `Input.get_connected_joypads()` before indexing, then use `assign_physical` / `unassign_physical`. Stale input releases after one second. `neutralize()` releases controls without disconnecting seats. `close()` clears the network roster and ends the connection. Physical assignments remain game-owned.

Private views and public state stay separate:

```gdscript
ControllerPlus.feedback_result.connect(func(id: String, request: String, status: String):
    record_feedback(id, request, status))
var sent: Error = ControllerPlus.play_feedback(player_id, "game.hit", 0.7, "hit-42")
ControllerPlus.set_private_view(player_id, {"kind": "waiting", "title": "Next round"})
ControllerPlus.publish_state({"round": 2})
```

Subscribe to results before sending. `play_feedback(id, cue, volume = 1.0, request_id = "")`, `rumble(id, low, high, duration_ms = 150, request_id = "")` and `stop_feedback(id, channel = "all", request_id = "")` accept optional request IDs. `feedback_result(player_id, request_id, status)` forwards valid phone receipts. The same receipt still reaches `player_event`. Status is `played`, `fallback`, `unavailable` or `rate_limited`. It does not prove physical output.

`instruments(player_id, patch) -> Error` updates gamepad readouts without replacing the controls:

```gdscript
ControllerPlus.instruments(player_id, {"lcd": ["SPARKS 2/3", "CAMP LIT"], "rpm": 0.8})
ControllerPlus.instruments(player_id, {"lcd": null, "attitude": null})
```

Patches use the same strict [game readout validation](https://controller.plus/docs/input-api.html#gamepad-wheel-flight-and-remote) as the JavaScript host. They accept only `rpm`, `shift`, `stall`, `lcd`, `attitude` and `charge`. Null deletes a field; omitted fields and other view settings remain unchanged. The add-on copies patches, merges pending fields and sends at most one instruments command every 50 ms per player, including the last value when updates stop. The host merges each patch into its saved gamepad view and applies the same phone update limit. Reserved seats receive saved readouts on resume. A valid patch for an unknown seat or a non-gamepad view is ignored by the host.

`OK` from `instruments` means sent or accepted into the coalesced pending patch. Pending patches survive automatic host reconnection; explicit `close()`, seat removal and a later full `set_private_view` discard them. A full view replaces previous readouts. On `ERR_UNCONFIGURED`, resend the current patch after readiness. Invalid patches return `ERR_INVALID_PARAMETER` before changing pending data.

All command helpers return `Error`; existing calls may ignore the return. Except for the coalesced instruments and surface-patch helpers, `OK` means the socket accepted the frame. `ERR_UNCONFIGURED` means the host is not ready. Invalid feedback arguments or frames over 16,384 UTF-8 bytes return `ERR_INVALID_PARAMETER`; socket errors pass through. The server still validates views, catalogs and commands. Nothing queues effects across a disconnect. Restore current views and catalogs on readiness.

Rejected host commands currently arrive as `{ "v": 1, "type": "error", "code": "…", "message": "…" }` through `connection_error(message)`. The host does not echo an ID or command name and does not acknowledge successful commands, so a rejection cannot reliably be tied to one view or catalog update. The add-on has no correlated command-result signal. To support one, the host protocol would need an optional request ID on each command, an echoed ID on errors, and a success/result frame for every ID-bearing command (including ignored targets). That change must be implemented by the host before an engine can expose reliable results. Feedback request IDs correlate phone receipts only.

## Timing, motion and view results

The add-on offers `input-time`, `surface-patch`, `motion-state` and `view-result` in its host hello. `features` contains the names accepted by welcome; it is empty with an older host and clears on disconnect.

`input_received(player_id, input, time)` emits every accepted input sample, including samples replayed before the first roster. `input` has detached axes/buttons. `time` and `input_for(id).time` use `Time.get_ticks_usec() / 1000.0`. Stale/neutral reads and physical samples use the local clock. `clock(id)` returns `{offsetMs, jitterMs, samples}` or an empty dictionary before timing is known.

Input times use the receiving game's monotonic milliseconds. For a relay, the adapter maps the phone's `at`; for a direct Node host, it maps the already-converted `time` from Node's clock. The direct route's offset and jitter therefore describe the Node-to-engine clock mapping, not the phone's original clock. Estimates retain up to 128 fresh samples from ten seconds, use the smallest arrival delay and report the 90th-percentile excess as jitter. Repeated sequences do not add samples; uint32 stamps and uint16 sequences unwrap. Resume and host loss clear the estimate. Untimed inputs use arrival time.

The fastest delivery delay remains in this one-way estimate. For rhythm scoring, collect tap-minus-beat differences, take their median and subtract that signed bias from later tap times. Calibrate per player/device, reject implausible scoring windows and recalibrate after reconnect. See [timing and calibration](https://controller.plus/docs/recipes.html#rhythm-timing-and-calibration).

`status(player_id, motion)` forwards `{tilt, receiving}`. Tilt is `on`, `off`, `needs-permission`, `denied` or `unavailable`. Each detached roster player's `motion` holds the latest report, or `{}` before a report on this connection. Reports replayed before the initial roster are retained. Leave and host loss clear motion.

A dictionary sent by `set_private_view` may include a top-level `id` of 1–64 UTF-16 units. `view_result(player_id, view_id, result)` reports `shown`, `fallback` or `unsupported`. These are phone claims for diagnostics; do not wait for them to advance game rules.

## Compact controls and surface patches

Dictionary views pass through all gamepad options:

```gdscript
ControllerPlus.set_private_view(id, {"kind": "gamepad", "id": "round-1",
    "layout": "compact", "move": "stick", "start": true,
    "buttons": [{"id": "face.south", "label": "Jump"}],
    "captions": {"stick.left": "Move", "face.south": "Jump"}})
ControllerPlus.patch_surface(id, {"surface": "quiz-1",
    "parts": {"score": {"text": "Perfect", "sub": "Next question",
        "meter": {"label": "Score", "value": 3, "max": 10},
        "flash": {"text": "Correct", "tone": "good", "id": "answer-3"}}},
    "keys": {"hit": {"badge": "100"}}})
```

Use compact controls or a surface as the current view; the patch example assumes the matching surface is already set. `patch_surface` accepts only the display fields in the [protocol](https://controller.plus/docs/protocol.html#surface-patches); null clears a field. Invalid shapes/values return `ERR_INVALID_PARAMETER`. The host checks target existence and the merged view budget. `OK` means sent or retained in the local pending patch, not server acceptance. The add-on copies/coalesces fields per player at 20 Hz and sends the final pending values. A full view, seat removal, close or host loss cancels pending surface patches. Resend current data after readiness. The host saves merged views and provides full-view updates to older phones, preserving the latest data on phone resume. An older host returns `ERR_UNAVAILABLE`; send your current full view through `set_private_view` instead.

Surface text limits count UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. Full-view dictionaries preserve these strings; the host reports `surface_text_too_long` before capping over-limit fields. Over-limit patches reject without truncation.

The single `surface-patch` feature includes LCD `sub`, `meter` and `flash`. Meter objects accept optional `label`, finite `value` in 0–1e9 and finite `max` in 1–1e9. Flash objects accept optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Each object replaces the whole field; partial or empty objects use full-view defaults. Null clears the whole field, omitted fields stay unchanged, and nested null values or unknown fields reject. The patch budget remains 14,000 UTF-8 bytes and 160 targets.

From the SDK root, run the action and network checks with:

```sh
node integrations/godot/tests/run.mjs /absolute/path/to/scratch
```

Set `GODOT_BIN` if needed and `CONTROLLER_PLUS_TEST_PORT` to select one port instead of the default free port in 49400–49499. The runner checks that `plugin.cfg` matches the SDK version, copies the project into scratch and runs one headless Godot at a time against SDK Session phones. It covers actions, lifecycle, readout and surface patch bursts, UTF-16 boundaries, LCD replacements/clears, negotiation with new/older hosts, local timing, motion replay, view results, compact fields and host reconnects. On macOS a write sandbox restricts Godot to the copied project; these memory-only tests do not write user data to Application Support. Linux user data and all logs stay in scratch. No editor or browser is started. Physical controllers, phone sound and vibration need separate hardware checks.

The optional fifth argument to `open_relay_room` sets the minimum installed controller version, for example `{"controller": "1.19.0"}` or `{"controller": {"ios": "1.19.0", "android": "1.20.1"}}`. Existing calls allow older apps to join.
