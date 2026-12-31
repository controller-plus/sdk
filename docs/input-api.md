# Read and map input

**Phones and regular gamepads** · [Unity air hockey and side picker](puck-duel.md) · [Browser picker](choose-sides.md) · [Custom input mapping](sdk-actions.md)

![A compact gamepad view with one analog stick and a button named Burst](images/duel-stick.png)

Use [Connection quality and reconnects](connection-quality.md) for per-player ping, mobile-data warnings that clear on Wi-Fi, and pausing reserved seats without losing scores or roles.

Keep one full input state per player and sample it from the game loop. Phone and physical-controller input use four axes and sixteen buttons. Button identity is positional, so a player's letter-label preference does not change what your game reads.

## Contents

- [Positions and values](#positions-and-values)
- [Held input and press edges](#held-input-and-press-edges)
- [Named actions and physical controllers](#named-actions-and-physical-controllers)
- [Gamepad, wheel, flight and Remote](#gamepad-wheel-flight-and-remote)
  - [Big buttons beside the pedals](#big-buttons-beside-the-pedals)
  - [A menu on the phone](#a-menu-on-the-phone)
- [Choose the sticks, buttons and shoulders](#choose-the-sticks-buttons-and-shoulders)
- [Volume buttons](#volume-buttons)
- [Motion and custom events](#motion-and-custom-events)
- [Errors and reconnects](#errors-and-reconnects)

## Positions and values

Axes are `[leftX, leftY, rightX, rightY]`, −1…1, right/down positive. Buttons are 0…1 in [the complete controls table](sdk-controls.md#input-and-constants). In particular, 0 is the bottom face button, 1 right face, 6 left trigger/brake, 7 right trigger/gas, 8 Select, 9 Start and 12–15 D-pad up/down/left/right.

`movement(input)` combines the left stick and D-pad, clamping each component. Normalize the vector if diagonal speed must equal straight speed. `evaluateActions` does that for vector2 actions. `NEUTRAL()` returns fresh zero-filled arrays. Default physical deadzone is 0.12; phone input is already shaped by its controls, so do not apply an extra deadzone without a game-specific reason.

## Held input and press edges

This complete relay module records movement and counts a jump once per press. Repeated held frames do not produce extra jumps. The game may read `players` in its own animation/physics loop.

<!-- example: input-edges -->
```js
import { createRoom, movement, NEUTRAL } from '@controller-plus/sdk/relay-host';
export const room = await createRoom({ game: { id: 'input-example', name: 'Input example' } });
export const players = new Map();
function remember(remote) {
  const p = players.get(remote.id) || { jumps: 0, connected: false };
  const returning = remote.connected && !p.connected;
  if (!remote.connected || returning) { p.input = NEUTRAL(); p.move = [0, 0]; }
  Object.assign(p, { name: remote.name, connected: remote.connected }); players.set(remote.id, p);
  if (returning && remote.source === 'phone')
    room.view(remote.id, { kind: 'gamepad', title: 'Input example', completeControls: true });
}
function reconcile() {
  for (const id of players.keys()) if (!room.players.has(id)) players.delete(id);
  for (const remote of room.players.values()) remember(remote);
}
room.on('join', ({ playerId }) => {
  const remote = room.players.get(playerId); if (remote) remember(remote);
});
room.on('input', ({ playerId, input, recovered }) => {
  const p = players.get(playerId); if (!p) return;
  if (!recovered && input.buttons[0] >= 0.5 && p.input.buttons[0] < 0.5) p.jumps++;
  p.input = input; const [x, y] = movement(input), length = Math.max(1, Math.hypot(x, y));
  p.move = [x / length, y / length];
});
function release(p) { p.input = NEUTRAL(); p.move = [0, 0]; p.connected = false; }
room.on('leave', ({ playerId }) => { const p = players.get(playerId); if (p) release(p); });
room.on('removed', ({ playerId }) => players.delete(playerId));
room.on('player-connection', ({ playerId }) => {
  const remote = room.players.get(playerId); if (remote) remember(remote);
});
room.session.on('state', reconcile);
room.session.on('disconnected', () => { for (const p of players.values()) release(p); });
reconcile(); // the first roster may arrive before these listeners are attached
```

If updates stop, the host releases held controls for safety. When a sample has `recovered: true`, update movement and the stored buttons but skip new press actions. For example, a player can hold Jump, lose the connection briefly and center the stick. When that sample arrives, Jump stays held without starting a second jump.

If the player keeps Attack down and presses Jump as updates resume, the host can send two events with the same time. The first has `recovered: true` and restores Attack alone. The second has both buttons down. Compare each event with the last one and only Jump fires. Process both events in order, even if the game renders just once.

This works when the next sample follows the last accepted one in sequence. A gap could hide a release and another tap, so the host treats the new sample as fresh.

After the game reconnects, reconcile from `room.players`: a phone that stayed connected may not emit another `join`. Update connection flags while keeping jump counts, and delete records only when their seats are gone.

Do not multiply movement by the number of input events. Analog traffic is coalesced; quiet neutral controllers send no continuous input. Choose behavior for disconnects: freeze the player, pause a turn, or hand control to a bot. Keep score/name/seat by player ID for a valid resume.

## Named actions and physical controllers

`ControllerManager` combines devices, remaps buttons/axes and evaluates named actions. Use `assign(deviceId, playerKey)` when several inputs belong to one game player. Default actions include move, aim, primary, secondary, pause and triggers. [Actions reference](sdk-actions.md) has all methods, validation and a complete example.

For a direct engine connection, `manager.bindSession(hostSession)` consumes the host's refresh stream and clears disconnected devices. Poll browser physical pads every game frame with `manager.pollGamepads()`. If you already use RelayRoom's built-in physical-pad watcher, do not also add the same pads through a second path.

RelayRoom emits physical input when it changes, not periodic refreshes. Passing those events alone into a manager with its default one-second timeout can falsely release a held button. Use your room input Map as above, or explicitly manage freshness. Do not turn a stale-data check into a timer that fabricates new network input.

## Gamepad, wheel, flight and Remote

Send `kind: 'gamepad'` to allow the player's built-in controls. `completeControls: true` requests all controls including both sticks. `labels: 'classic'`, `'standard'` or `'playstation'` suggests lettering (PlayStation shapes are drawn by controllers that can; older ones show classic letters).

![The regular wheel: a brake, arrows, the wheel, the four round buttons A, B, X and Y, and the gas, with L and R in the top corners](images/wheel-regular.webp)

*The regular wheel, for a game that does not say which buttons it uses. If yours needs only one or two, send [`cockpit`](#big-buttons-beside-the-pedals) and they get as large as the pedals.*

`faceLabels` names all four positional keys, either with letters or with what they do. Bumper Circuit sends `BOOST`, `BRAKE`, `DRIFT` and `RESET`. Each name has up to eight characters from A to Z, digits, spaces and hyphens, and starts with a letter or digit. The names are printed on the Gamepad, Wheel and Flight keys in the browser and in the iPhone and Android apps. Phone apps before 1.28.0 print names of one or two characters and otherwise keep their usual letters. The large Flight key uses the south label in the browser from SDK 0.40.3 and in the phone apps from 1.29.1. Earlier versions always print FIRE on that key. The player's own lettering can override `labels`, but not `faceLabels`: they say what each button sends (a desktop app that swaps A and B, for example).

`modes: ['wheel', 'gamepad']` or `['flight', 'gamepad']` lists supported modes in preference order. The browser switches to the first mode when the title or mode list changes. During that game, a player's MENU choice stays selected while it remains in the list. Resending the same title/list preserves it. An omitted list leaves the current mode alone. `motion: 'steering'`, `'flight'` or `'remote'` describes motion use; keep touch/gamepad alternatives usable without sensor permission. See [the demo games](games.md) for examples.

When the player picks another listed mode in **MENU → Shape** (**Mode** in the browser controller), supporting controllers send `controller-mode` with `{ mode }`, and send it again after joining or rejoining. In Remote mode the payload may also include `hand: 'left' | 'right'`; the browser controller reports the saved Hand choice and sends the event again when it changes. Other modes omit `hand`. An older controller that omits it means Right.

The standard demo binding forwards this event to `binding.setMode(playerId, mode, {hand})` for Remote, supplying `'right'` when absent. Other modes receive an empty options object. Racket Demo updates both its arm model and private view from this hand. A custom host can use the same call. Older phone apps (1.7.0 and earlier) do not send `controller-mode`, so keep each listed mode's controls usable.

For a smaller controller, request `layout: 'compact'`. Supply one to four positional face buttons, each with a name of up to 12 characters. `move` is `'stick'` (the default) or `'dpad'`; `start: true` adds START. The compact pad otherwise shows only movement, the named buttons and MENU for settings.

```js
host.setView(playerId, {
  kind: 'gamepad', layout: 'compact', move: 'stick', start: true,
  buttons: [
    { id: 'face.south', label: 'Jump' },
    { id: 'face.east', label: 'Dash' },
  ],
});
```

The names and colours follow button positions. Jump above is button 0; Dash is button 1. Movement still uses leftX/leftY; the D-pad uses buttons 12–15. Labels shrink before narrowing to fit, including wide 12-character names.

Any gamepad view can add `captions`, for example `{ 'stick.left': 'Move', 'stick.right': 'Aim', 'face.south': 'Jump' }`. The full and classic pads print these names beside the controls. Caption keys include the face buttons, sticks, `dpad` (the whole cross), shoulders, triggers, Select and Start. Keep names short; they shrink and narrow to fit. A face button that already shows the same word leaves its caption out, so `BOOST` on the key and `Boost` in `captions` print once. Captions do not change input or the player's button lettering preference.

Change names, captions and colours whenever the game needs it, such as Jump turning into Open beside a door. The stick and buttons the player holds stay held. A view with other controls (another `layout`, `move`, set of buttons or `parts`) is a new controller, and everything on the old one is let go first.

In **MENU → Controls**, Layout **Auto** follows the game, including compact requests. Full, Classic, Stick and 2 buttons keep the player's chosen layout. Mode remains the player's choice too; a compact request does not switch a wheel or flight controller into gamepad mode.

Before joining, players can press **[PRACTICE](practice.md)** on the scan screen to try the controls without sending input to your game. The red **BACK** key returns to the game list and a second press leaves Practice.

On the first QR or link join, the browser asks for a name before connecting. Play remembers it. Skip remembers “Player”. Change it under **MENU → Help and more → Your name**. A returning seat sees a welcome message after reload or reconnect.

![Spanish name prompt with Jugar and Omitir on the browser controller](images/name-es.png)

A Spanish browser shows **Jugar** and **Omitir**. Connection progress, reconnect guidance and the disconnect action follow the browser language too. The game supplies its own action labels. Some settings and help pages are still in English.


| Mode | Normal input mapping |
| --- | --- |
| Wheel | Steering leftX; gas button 7; brake button 6. The gas stays where the thumb leaves it, and reads 0 while the brake is held. With **MENU → Controls → Gas pedal** on **Returns** it goes back to 0 when the thumb lifts. The D-pad, the face buttons, L and R keep their button IDs, and so do the buttons of a [`cockpit`](#big-buttons-beside-the-pedals). |
| Flight | Roll leftX, pitch leftY (positive pushes down), throttle rightY (up is more throttle) and/or right trigger. The lever pulled below zero is the left trigger, a brake. The D-pad, the face buttons, L and R keep their button IDs; south fire, east brake in the demo convention. |
| Gamepad | Normal sticks, D-pad, triggers and buttons. |
| Remote | A/B as buttons 0/1, optional stick as leftX/leftY, pointer as rightX/rightY; CENTER also sends `remote-center`. |


Optional `instruments` on a gamepad view describes game telemetry. It does not change controller input.


| Field | Value |
| --- | --- |
| `rpm` | A finite number from 0 to 1. Drives the wheel's RPM lights. |
| `shift` | A boolean. Flashes the wheel's shift lights. |
| `stall` | A boolean. Blinks the flight stall lamp. |
| `lcd` | Up to three strings. Each allows at most 20 printable ASCII characters (space through `~`). Replaces the wheel/flight input bars or the gamepad status lines. Beside [big buttons](#big-buttons-beside-the-pedals), one or two lines are drawn larger than three. |
| `charge` | The [boost gauge](#big-buttons-beside-the-pedals) reads from 0 to 1. For example, `{ 'face.south': 0.65 }` fills 65% of the line. |
| `attitude` | `{ roll, pitch }` in degrees. Roll is −180 to 180; pitch is −90 to 90. Positive roll banks right; positive pitch raises the nose. Drives the flight horizon. Both numbers must be finite. |


Use `room.instruments(playerId, patch)` or `host.instruments(playerId, patch)` to change only these fields. Other view settings and instrument fields stay as they are. Each supplied field replaces its previous value; `null` deletes that field. Supply both angles when replacing `attitude`.

```js
room.instruments(playerId, { rpm: 0.8, lcd: ['LAP 2/3', 'POS 1/8', 'TIME 01:23.45'] });
room.instruments(playerId, { lcd: null, attitude: null });
```

Updates coalesce at most 20 times a second per player. The last value is sent even if updates stop. The saved view includes pending changes, so a reconnect gets the latest readout. These methods return `false` for unknown seats or a view other than gamepad; RelayRoom also returns `false` for a local physical gamepad. Invalid patches throw before changing the saved view.

An absent or null `lcd` restores the normal display. An absent or null `attitude` restores the phone's tilt. A full `view` replaces the previous view, including its instruments. Local menus and temporary device messages still take priority on native screens. Text uses the existing pixel font and truncates to fit the glass. Older clients ignore the new fields. Keep warnings visible on the game screen too. See the [racing and flight recipes](recipes.md#racing-with-the-wheel).

### Big buttons beside the pedals

![The wheel in Bumper Circuit: the brake with a black DRIFT key beside it on the left and a red charge line around BOOST on the right](images/wheel-controls.webp)

*Bumper Circuit on a phone. The line around BOOST shows the charge. The white mark shows how much you need.*

Most driving and flying games need one or two buttons besides the pedals. Name them in `cockpit`, and the player gets those, each as wide as two thumbs, in place of the arrows, the four round buttons, SELECT, L and R:

```js
room.view(playerId, {
  kind: 'gamepad', title: 'Night race', completeControls: true,
  modes: ['wheel', 'gamepad'], motion: 'steering',
  cockpit: {
    left: { button: 'face.west', label: 'DRIFT', look: 'tire' },
    right: { button: 'face.south', label: 'BOOST', look: 'boost', needs: 0.1 },
  },
  faceLabels: { 'face.south': 'BOOST', 'face.east': 'BRAKE', 'face.west': 'DRIFT', 'face.north': 'RESET' },
});
// Whenever it changes: the boost is 65% full.
room.instruments(playerId, { charge: { 'face.south': 0.65 } });
```

Your game reads them like any other button: DRIFT is button 2 and BOOST is button 0. In Wheel, `left` stands beside the brake and `right` beside the gas. In Flight, `left` stands beside the throttle and `right` under the right thumb.

| Field | Value |
| --- | --- |
| `button` | `face.south`, `face.east`, `face.west`, `face.north`, `shoulder.left`, `shoulder.right` or `menu.select` |
| `label` | The word on the button, up to 10 characters |
| `look` | In the browser, `'plain'` (the default) and `'tire'` have black caps. `'fire'` has a red cap. `'boost'` has a charge gauge around a black cap. |
| `needs` | Minimum charge to start a boost, from 0 to 1. Your game gets every press and must check the charge. |

Each big button and START has a concave cap in a knurled steel ring. The regular Flight controller uses the same red cap for FIRE. Labels shrink and then narrow to fit. With reduced motion, caps and gauges change immediately.

The charge line is gray below the mark and red when ready. Hold BOOST and the inner ring lights as soon as there is enough charge. It stays lit below the mark until you let go or the charge runs out. Without a `charge` reading, BOOST is always ready.

For two buttons on one side, give a list: `right: [{ button: 'face.south', label: 'FIRE', look: 'fire' }, { button: 'face.west', label: 'STEADY' }]`. The first one is the main one.

What a player does once in a while, such as putting the car back on the road, belongs in [a menu](#a-menu-on-the-phone) that START opens.

The browser controller shows `cockpit` from SDK 0.44.0, the iPhone and Android apps from version 2.1.0. Older apps ignore it and print your `faceLabels` on four round buttons, so send both. They have no ring either: send the level as a display line too, such as `BOOST [######----]`. A phone that shows the ring leaves that line out. A player who picks Gamepad gets the full gamepad with your `faceLabels`.

In Unity, Godot and Unreal, send the whole view with these fields in it: `SetView` with your own JSON, `set_private_view` and `SetPrivateViewJson`. `charge` goes there too, inside `instruments`. Between two views, `Instruments`, `instruments` and `InstrumentsJson` change `charge` on its own.

### A menu on the phone

![The phone while the game is paused: arrows on the left, the list RESUME and RESET CAR on the display, a green check and a red back arrow on the right](images/game-menu.webp)

*START was pressed in Bumper Circuit. The wheel makes room for a menu pad until the player goes on.*

A steering wheel has no arrows, and a list needs them. While your game's menu is open, send it as `menu`, and the phone turns into a menu pad with arrows, a green check, a red back arrow and your list on its display:

```js
const driving = { kind: 'gamepad', title: 'Night race', completeControls: true, modes: ['wheel', 'gamepad'] };
const rows = [
  { label: 'RESUME', help: 'Drive on.' },
  { label: 'RESET CAR', value: '+2 SEC', help: 'Back on the track.' },
];
// START was pressed. `at` is the chosen row.
room.view(playerId, { ...driving, menu: { title: 'PAUSED', rows, at: 0 } });
// Closed again: a view without `menu` brings the wheel back.
room.view(playerId, driving);
```

Your game keeps the list and the chosen row. The arrows are buttons 12 to 15, the check is button 0, the back arrow is button 1 and START is button 9. After an arrow, send the view again with the new `at`. A player can also tap a row on the display. Then your game receives the event `menu` with `{ row: 1 }` and does what that row says.

| Field | Value |
| --- | --- |
| `title` | Up to 20 characters |
| `rows` | 1 to 12 rows: a string, or `{ label, value, help }` with up to 28, 14 and 90 characters. `help` is the sentence under the list while its row is chosen |
| `at` | The number of the chosen row, starting at 0 |

The menu pad appears in Gamepad, Wheel and Flight. When it opens and when it closes, every button and pedal is let go, so a gas that was standing at full goes to 0. Ignore a button that is still down from choosing a row, or RESUME fires a boost.

Older apps ignore `menu`. Name their four buttons with `faceLabels` (`OK`, `BACK`, `UP`, `DOWN`) and put the chosen row in `instruments.lcd` while the menu is open. [pause-menu.mjs](../examples/games/pause-menu.mjs) does all of this in about 100 lines. The four driving and flying games use it, also for a keyboard and a real gamepad on the shared screen.

### Choose the sticks, buttons and shoulders

![A browser gamepad with a movement stick, four action buttons, and L and R](images/stick-actions.png)

Hold R to fire while moving with your left thumb. Your right thumb can jump without letting go of fire. In your game, map both R and the west face button to fire.

```js
room.view(playerId, {
  kind: 'gamepad',
  parts: { left: 'stick', right: 'buttons-4', shoulders: 'lr' },
  completeControls: true,
  faceLabels: {
    'face.south': 'JUMP', 'face.west': 'FIRE',
    'face.east': 'SWAP', 'face.north': 'DASH'
  },
  captions: {
    'stick.left': 'MOVE', 'shoulder.left': 'AIM', 'shoulder.right': 'FIRE',
    'menu.select': 'SWAP', 'menu.start': 'PAUSE'
  }
})
```

On the browser controller, choose **Gamepad → Layout → Auto**. Set both `left` and `right`. Common values are `stick`, `dpad`, `buttons-2`, `buttons-4`, `buttons-6`, `buttons-9` and `none`. For combinations such as `stick-dpad`, see [PART_IDS](../web/gamepad-parts.mjs). The `shoulders` choices are `none`, `lr` (default) and `lr-triggers`. This stick layout keeps SELECT and START. Use a compact layout instead when you only need movement and a few actions.

In Unity, give the same three names to the view builder: `ControllerPlusView.Gamepad("Graveyard", parts: ("stick", "stick", "lr"), completeControls: true)`. The [Unity guide](../integrations/unity/README.md#guns-wheels-keypads-and-private-screens) shows that one on a phone.

Supply all four `faceLabels`. Each starts with a capital letter or digit and uses up to eight characters from A to Z, digits, spaces and hyphens. A controller that ignores `parts` can use the full pad requested by `completeControls`. Keep actions on standard positions for that case. The player can override Auto in MENU.

## Volume buttons

In the Android app, from version 1.32.0, the phone's volume buttons can press two buttons of the controller. Name the two in the view:

```js
room.view(playerId, {
  kind: 'gamepad', completeControls: true,
  faceLabels: { 'face.south': 'JUMP', 'face.east': 'DASH', 'face.west': 'HORN', 'face.north': 'MAP' },
  volumeKeys: { up: 'face.north', down: 'face.west' },
});
```

Volume up now opens the map and volume down sounds the horn. Your game reads buttons 3 and 2, held and released, exactly as from the screen. MAP and HORN stay on the screen and move along, so everybody can play without the volume buttons. The phone tells the player once: `VOL+ MAP` and `VOL- HORN`.

Android reports a volume button about 0.15 seconds after the finger. Give it something that can wait, such as a map, a horn or a gear. Keep jumps and shots on the screen.

Only the Android app does this. iPhones and browsers ignore the field, so you can send the same view to every phone.

| View | What `up` and `down` can name |
| --- | --- |
| `gamepad` (Wheel and Flight too) and `remote` | `face.south`, `face.east`, `face.west`, `face.north`, `shoulder.left`, `shoulder.right`, `trigger.left`, `trigger.right`, `menu.select`, `menu.start` |
| `surface` | The `id` of one of its keys, as in [custom controllers](custom-controllers.md#volume-buttons) |

You can leave out `up` or `down`. A name that is not in the table is ignored, and the rest of the view works as usual.

The player decides last. **MENU → Controls → Volume buttons** can keep them for the volume, or make them L and L2 in every game. In the menu and outside a game they always change the volume.

If your game explains its controls, ask whether a player's phone has them:

```js
import { hasVolumeKeys } from '@controller-plus/sdk/relay-host';

room.on('join', player => {
  if (hasVolumeKeys(player)) showTip(player.playerId, 'Volume up opens your map.');
});
```

`hasVolumeKeys` takes what `join` brings, an entry of `room.players` or `host.players`, or a record of `trackPlayers`. It is false for iPhones, browsers and gamepads at the computer, and wherever the connection does not say what the phone can do. Use it only for such tips: the player may have kept the buttons for the volume.

## Remote

Use `kind: 'remote'` with one or two named positional buttons and `stick: true|false`. The portrait controller mirrors for the player's hand. The game receives ordinary input plus validated `swing`, `flick` and `remote-center` events. `remotePointer`, `remoteSwing` and `createRemotePlayer` read these values and supply an A-press fallback without sensors. See [the Remote guide](remote.md) for the layout, shared algorithm and vectors, units, permission flow and a complete helper example. Any view can carry a [status notice](status-codes.md#notices-from-a-computer-or-game).

## Motion and custom events

Optional `motion` contains three-value gyro/accel arrays and/or a four-value orientation quaternion. JSON validation bounds gyro/accel to −100…100 and quaternion components to −1…1. Do not assume motion is present or gate base gameplay on permission. [Remote](remote.md) fixes its units: device-frame gyro in rad/s, gravity-free acceleration in g and a device-to-world Z-up xyzw quaternion with centered yaw. Older gamepad/wheel/flight adapters keep their existing conventions; agree on their units before reading their raw motion. The built-in wheel/flight already convert motion into ordinary axes.

Surface keyboards, votes and drawing use `event` messages, not extra button indices. Validate event payloads against player and phase. See [surface event shapes](custom-controllers.md#events-and-payloads). Never infer success from a button disappearing locally; send a receipt after the game accepts an action.

### Tilt readiness

Listen for motion status rather than inferring readiness from steering axes:

```js
host.on('status', ({ playerId, motion }) => {
  if (!motion) return; // another status kind
  const next = motion.tilt === 'on'
    ? (motion.receiving ? 'Tilt ready' : 'Move the phone, or drag to steer')
    : ({ off: 'Drag to steer, or turn on tilt in MENU',
        'needs-permission': 'Tap the wheel and allow motion, or drag to steer',
        denied: 'Allow motion in browser settings, or drag',
        unavailable: 'Drag to steer' })[motion.tilt];
  showSteeringHint(playerId, next); // your per-player game UI
});
```

`on` means enabled; `receiving` means samples are arriving now. They answer different questions. Before a report arrives, show an unknown state rather than assuming tilt is off. Clear cached guidance on leave/resume and keep touch steering available. The latest report is `host.players.get(id).motion`; RelayRoom emits the same motion fields. See [motion negotiation](protocol.md#motion-state-and-view-results).

In the browser, Wheel and Flight start with tilt enabled if the device supports it without a prompt. For `needs-permission`, tell players to tap the wheel or tap the dial. The first touch anywhere on that controller still works and asks for permission when the player lifts their finger. After a refusal the player can drag and the page won't ask again automatically. **MENU → Controls → Tilt steering** lets them retry or turn tilt off.

If a player has already allowed motion and your game changes their controller, for example from Remote to Wheel, tilt stays on. The wheel stays straight until the phone is held about level. The flight stick also waits until the phone rests in a flying hold, and that hold becomes level. A player who turned tilt off keeps it off.

## Errors and reconnects

Invalid arrays/ranges produce `invalid_axes` or `invalid_buttons`; motion errors produce `invalid_motion`. Fix serialization at the sender rather than clamping untrusted data after it has affected the simulation. Relay binary stale input releases after about 1.2 seconds plus its sweep interval; the direct host uses one second plus its sweep. Always clear on explicit leave/host loss too.

Names and routes may update independently of input. Show reconnect status beside the existing player name; keep the seat while the ticket is valid. Read [connections](connections.md) for route metrics and [developer troubleshooting](troubleshooting.md#troubleshooting-for-developers) for stuck controls or missing actions.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
