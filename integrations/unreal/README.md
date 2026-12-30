# Unreal Engine 5 integration

Copy `ControllerPlus` into your project's `Plugins` folder and enable it. Call `ConnectGameHost` with endpoint, room and temporary host token from your own ControllerHost at runtime. Display only its player join link or QR. Keep host tokens out of Blueprint defaults, config assets and source.

The plugin sends normal gamepad events to Unreal Input and Enhanced Input. Physical pads keep their usual handling. Create local players in your game, then call `AssignPlayerIndex` for each active phone. The plugin does not create local players or OS drivers.

## Player lifecycle

`GetPhoneRoster` returns `FControllerPlusPlayer` entries with `Id`, `Name`, `bConnected` and `bReserved`. A listed, disconnected seat is reserved. `GetPhonePlayers` lists active mapped input devices only; at most 16 are mapped. Use IDs for seats and names for display.

Drain `DrainLifecycleEvents` every game tick. It returns JSON objects with these `type` values:

| Type | Fields and meaning |
| --- | --- |
| `join` | `playerId`, `name`. A new seat connected. |
| `leave` | `playerId`, `name`. Active input ended; keep the seat. |
| `resumed` | `playerId`, `name`. A known seat returned. Reassign its new input device. |
| `removed` | `playerId`, `name`. The ID disappeared after removal or expiry. |
| `connection` | `connected`. Host command readiness changed. |
| `snapshot` | `players`. First valid roster after each host welcome, even when empty. |
| `roster` | `players`. A later roster frame. |
| `invitation` | `token`, `joinURL`. The invitation changed. |

Join and resumed are separate event types. Each roster row has id, name, connected and reserved. The queue keeps the newest 256 events; `GetPhoneRoster` remains the current roster even if the queue fills.

A Blueprint flow can use:

```text
ConnectGameHost(endpoint, room, temporaryHostToken)
On Tick, parse each JSON object from DrainLifecycleEvents:
  join or resumed: AssignPlayerIndex(playerId, existingLocalPlayerIndex)
  leave: pause that player's input
  removed: release that seat
  snapshot or roster: redraw GetPhoneRoster()
  invitation: refresh the player QR
To release an abandoned seat: RemovePlayer(playerId)
```

On host loss, controls are released and mapped phone devices are disconnected. Known IDs remain locally disconnected until the next roster. Their actual server status is unknown while offline. Returning active seats emit resumed; missing IDs emit removed. A neutral input frame cannot create an offline player.

`IsHostConnected` reports readiness. `RemovePlayer` returns whether the ready socket accepted the command, not whether the server removed the seat. Wait for removed. The roster gives no removal reason. The developer host sends a new invitation URL after removal. A relay may send only a token; `joinURL` is then empty. Rebuild it using your configured player origin and room. Initial invitations, and changes missed while offline, must come from current host credentials.

## Views and feedback

`SetPrivateViewJson` targets arbitrary view JSON to one phone, including surfaces. `PublishStateJson` sends explicitly public state. Keep roles, clues and answers private. `DrainPlayerEvents` still returns raw player-event JSON; lifecycle events have their own queue.

`InstrumentsJson(playerId, patchJson)` patches gamepad readouts, for example `{"lcd":["LAP 2/3"],"rpm":0.8,"shift":null}`. It validates `rpm`, `shift`, `stall`, `lcd`, `attitude` and `charge` against the [game readout limits](https://controller.plus/docs/input-api.html#gamepad-wheel-flight-and-remote); null removes a field. The integration merges calls before sending, with at most 32 player slots, 20 updates per second per player and 100 in total. The host saves the resulting view and sends the final value. Unknown seats and non-gamepad views ignore valid patches. A full view replaces readouts. False means invalid arguments or a full/disconnected queue; true means queued, not a server acknowledgement. This helper has not been compiled in Unreal.

Outgoing commands have 112 normal slots and 16 priority slots for stops and removal. A rolling send budget reserves capacity for priority traffic. UTF-8 bytes remain charged until `OnMessageSent`; normal traffic leaves 16 KiB of the 256 KiB transport budget for priority messages. Queued frames retry during ticks. Reconnect and close discard pending output.

`SendFeedbackJson` accepts cue, rumble or stop JSON. Include `"id":"hit-42"` to correlate a phone's `feedback-result` player event. Read its payload `id` and `status` through `DrainPlayerEvents`. Receipts do not prove physical output. `RegisterFeedbackCatalogJson` accepts an object with an entries array. These Boolean send helpers now return false when the host is not ready or the encoded command is too large. True means the socket accepted a send; server validation can still fail.

Native force-feedback is bounded and renewed while active. Zero strength stops vibration only. Restore current views and catalogs on readiness; effects are not replayed across disconnects. Use existing Unreal mappings, deadzones and rebinding UI.

## Timing, motion and surface patches

The plugin offers all four SDK extensions and uses only those accepted in welcome. Drain `DrainControllerEvents()` each tick for a separate queue of the latest 256 input and diagnostic JSON objects:

| Type | Fields |
| --- | --- |
| `input` | `playerId`, full `input`, `time` in local monotonic milliseconds. |
| `status` | `playerId`, `motion: {tilt, receiving}`. |
| `view-result` | `playerId`, view `id`, `status`: shown, fallback or unsupported. |

`InputNowMs()` reads the matching local clock (`FPlatformTime::Seconds() * 1000`). Socket arrival is recorded before the game-thread queue. `GetLastInputTime(id, timeMs)` returns whether an active input time exists. `GetInputClock(id, estimate)` returns whether timing is known; the estimate has `OffsetMs`, `JitterMs` and `Samples`. Unreal's normal input dispatch is unchanged; use the queued input time for rhythm judgments.

Input times use the receiving game's monotonic milliseconds. For a relay, the adapter maps the phone's `at`; for a direct Node host, it maps the already-converted `time` from Node's clock. The direct route's offset and jitter therefore describe the Node-to-engine clock mapping, not the phone's original clock. Estimates retain up to 128 fresh samples from ten seconds, use the smallest arrival delay and report the 90th-percentile excess as jitter. Repeated sequences do not add samples; uint32 stamps and uint16 sequences unwrap. Resume and host loss clear the estimate. Untimed inputs use arrival time.

The fastest delivery delay remains in this one-way estimate. For rhythm scoring, collect tap-minus-beat differences, take their median and subtract that signed bias from later tap times. Calibrate per player/device, reject implausible scoring windows and recalibrate after reconnect. See [timing and calibration](https://controller.plus/docs/recipes.html#rhythm-timing-and-calibration).

Roster entries also expose `bMotionKnown`, `Tilt` and `bReceiving`. Motion is unknown before this connection's report; pre-roster replay is retained, and leave/host loss clears it. View results are phone-reported diagnostics, not proof of display or a game-rule prerequisite.

`SetPrivateViewJson` accepts top-level `id` (1–64 characters), gamepad `layout: "compact"`, `move`, positional `buttons`, `start` and `captions`, as well as surfaces. `PatchSurfaceJson(id, patchJson)` validates display fields and limits from the [protocol](https://controller.plus/docs/protocol.html#surface-patches), including null clears. The host checks target existence/merged budget, saves the updated view and coalesces phone updates at 20 Hz with a trailing send. Older phones receive full views. False includes an older host that did not negotiate surface-patch; send the current full view instead. True means the socket accepted the command. Restore current views after reconnect.

Surface text limits count UTF-16 units: LCD title/text/sub **80/512/256**, key labels **96**, tips **256**, flash text **120**, meter labels **24**, covers **80**. Full-view JSON preserves these strings; the host reports `surface_text_too_long` before capping over-limit fields. Over-limit patches return false without truncation.

The single `surface-patch` feature includes LCD `sub`, `meter` and `flash`. Meter objects accept optional `label`, finite `value` in 0–1e9 and finite `max` in 1–1e9. Flash objects accept optional `text`, `tone` (`normal`, `good`, `bad`, `alert`, `dim`) and `id` (up to 40 UTF-16 units). Each object replaces the whole field; partial or empty objects use full-view defaults. Null clears the whole field, omitted fields stay unchanged, and nested null values or unknown fields reject. Patches allow at most 160 targets and 14,000 UTF-8 bytes.

Unreal Header Tool, engine compilation, Enhanced Input play tests and physical rumble remain unverified here. Reading the source cannot establish those results.
