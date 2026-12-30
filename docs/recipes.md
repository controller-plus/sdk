# Recipes

Use these patterns with the [browser helper](web-games.md) or [direct host](quickstart.md). Each recipe keeps player identity, input and private information separate. Start from the complete examples, then connect their state to your game loop.

## Contents

- [Party game lobby](#party-game-lobby)
- [Local multiplayer with eight phones](#local-multiplayer-with-eight-phones)
- [Racing with the wheel](#racing-with-the-wheel)
- [Flight with instruments](#flight-with-instruments)
- [Turn-based game](#turn-based-game)
- [Rhythm timing and calibration](#rhythm-timing-and-calibration)
- [Desktop and Steam games](#desktop-and-steam-games)

## Party game lobby

![Two open player slots, keyboard options and a button for adding phones](images/pick-sides.png)

The lobby below supports names, ready buttons, reconnecting seats and a host-controlled start. Only connected players count as ready. The host decides when to call `startRound`; players cannot start it with an arbitrary event. Export the invitation to your game UI as in the web guide.

<!-- example: lobby -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
export const room = await createRoom({ game: { id: 'lobby-example', name: 'Party lobby' }, maxPlayers: 8, localControllers: false });
export const seats = new Map();
export let phase = 'lobby';
function show(id) {
  if (phase !== 'lobby') return room.view(id, { kind: 'gamepad', title: 'Round started' });
  room.view(id, { kind: 'choices', title: 'Party lobby', text: 'Ready to play?',
    submitted: seats.get(id)?.ready || false, status: 'Ready. Waiting for the host.',
    choices: [{ id: 'ready', label: 'Ready', event: 'ready' }],
  });
}
function publish() { room.state({ phase, players: [...seats].map(([id, p]) => ({ id, name: p.name, ready: p.ready, connected: p.connected })) }); }
room.on('join', ({ playerId, name }) => {
  const p = seats.get(playerId) || { ready: false }; Object.assign(p, { name, connected: true });
  seats.set(playerId, p); show(playerId); publish();
});
room.on('leave', ({ playerId }) => { const p = seats.get(playerId); if (p) p.connected = false; publish(); });
room.on('removed', ({ playerId }) => { seats.delete(playerId); publish(); });
room.on('event', ({ playerId, event }) => {
  const p = seats.get(playerId);
  if (phase !== 'lobby' || event !== 'ready' || !p?.connected) return;
  p.ready = true; show(playerId); publish();
});
export function startRound() {
  const active = [...seats.values()].filter(p => p.connected);
  if (phase !== 'lobby' || active.length < 2 || !active.every(p => p.ready)) return false;
  phase = 'play'; for (const id of seats.keys()) show(id); publish(); return true;
}
```

Keep ready state under the stable seat ID when a phone reconnects. Decide whether a late join enters this round or watches until the next one; this simple example switches late joiners to the active gamepad. Show their name and connection status on the shared screen using text nodes. For typed game nicknames, use [Name entry](custom-controllers.md#name-entry).

## Local multiplayer with eight phones

Run the [complete direct server](quickstart.md#complete-server) with `maxPlayers: 8` on a computer reachable by the phones. Serve its `/join` and `/sdk/` assets; put the current QR on the shared screen. No hosted relay is required.

1. Set the advertised origin to the computer's LAN address and port. Join two phones first and verify distinct IDs.
2. Add the remaining phones. Allocate a game seat or viewport per ID; names alone do not identify seats.
3. Keep simulation and scores on the host. Store current input per player and release it on disconnect.
4. Resume a phone using its latest ticket. The direct host keeps the seat and private view; handle its return with `join` and `resumed: true`.
5. An offline reservation still occupies a slot. If the owner removes it, regenerate the QR because the join token rotates.

Eight networked SDK players do not imply eight XInput devices: this recipe reads input inside your game and is separate from desktop driver limits. Use a network without client isolation. Show waiting/reconnecting labels and allow touch controls when motion permission is unavailable.

## Racing with the wheel

![The wheel in Bumper Circuit: the brake with a large DRIFT button beside it on the left, a large BOOST button beside the gas on the right](images/wheel-controls.webp)

Bumper Circuit puts two big buttons beside the pedals with [`cockpit`](input-api.md#big-buttons-beside-the-pedals). The example below does the same with a horn.

Select Wheel as the game's preferred mode and read steering plus two pedals. The built-in wheel sends ordinary input; the game chooses its throttle/brake model. Its accelerator stays where the thumb leaves it, so the right thumb is free for the buttons, and it reads 0 while the brake is held. This example also keeps a face-button brake for gamepad players. Physical pads can join, but do not receive phone views.

<!-- example: racing -->
```js
import { createRoom, movement, NEUTRAL } from '@controller-plus/sdk/relay-host';
export const room = await createRoom({ game: { id: 'racing-example', name: 'Wheel racer' } });
export const cars = new Map();
room.on('join', ({ playerId, source }) => {
  const car = cars.get(playerId) || {}; // keep simulation fields on resume
  Object.assign(car, { steering: 0, gas: 0, brake: 0, input: NEUTRAL() });
  cars.set(playerId, car);
  if (source === 'phone') room.view(playerId, { kind: 'gamepad', title: 'Wheel racer', completeControls: true,
    modes: ['wheel', 'gamepad'], motion: 'steering', hint: 'Turn to steer. Right pedal accelerates; left pedal brakes.',
    cockpit: { left: { button: 'face.west', label: 'HORN' } } }); // read it as input.buttons[2]
});
room.on('input', ({ playerId, input }) => {
  const car = cars.get(playerId); if (!car) return;
  car.input = input; car.steering = movement(input)[0];
  car.gas = input.buttons[7]; car.brake = Math.max(input.buttons[6], input.buttons[1]);
});
function release(id) { const c = cars.get(id); if (c) Object.assign(c, { input: NEUTRAL(), steering: 0, gas: 0, brake: 0 }); }
room.on('leave', ({ playerId }) => release(playerId));
room.on('removed', ({ playerId }) => cars.delete(playerId));
room.session.on('disconnected', () => { for (const id of cars.keys()) release(id); });
export function instruments(playerId, { rpm, shift, lap, laps, position, racers, time } = {}) {
  if (room.players.get(playerId)?.source !== 'phone') return;
  // The simulation supplies finite numbers and a short ASCII race time such as 01:23.45.
  room.instruments(playerId, { rpm, shift,
    lcd: [`LAP ${lap}/${laps}`, `POS ${position}/${racers}`, `TIME ${time}`] });
}
```

For tilt, use [trusted local HTTPS](../examples/local-common/README.md#motion-on-iphone), even on a LAN. Plain LAN HTTP supports pairing and touch, but browser motion needs a secure page and permission. The browser selects Wheel from this new title/mode list. For tilt, tap **TAP FOR TILT**, allow motion and move the phone gently. After the first response, tap **CENTER** in their playing position. If tilt is unavailable, turn it off in **MENU → Controls** and drag the wheel.

RPM is normalized from 0 to 1; shift is a boolean prompt. The patch keeps the view's hint, modes, labels and layout. Updates coalesce at 20 Hz. Each LCD line must be printable ASCII and at most 20 characters. Send `{ lcd: null }` to restore the input bars. Keep a shift indicator on the game screen too, for other modes and older clients. For a local host with a shared race screen and phone tests, use [Wheel race](../examples/wheel-race/README.md).

## Flight with instruments

![The flight controls in Sky Slalom: the throttle with a large BOOST button beside it, a horizon in the middle, and FIRE and STEADY under the right thumb](images/flight-controls.webp)

Read roll and pitch from the left axes. Right-stick-up or right trigger provides throttle. The left trigger brakes: on a phone that is the throttle lever pulled below zero. This example uses the Sky Slalom convention, with south firing and east braking. It clears controls during connection loss and exports telemetry sending separately from input.

The example selects Flight on a new title/mode list. Players can choose Gamepad in MENU. Touch works over LAN HTTP. For tilt, use [trusted HTTPS](../examples/local-common/README.md#motion-on-iphone), tap **TAP FOR TILT**, allow motion and wait for the first response before tapping **LEVEL** in your comfortable hold. Turn tilt off in **MENU → Controls** for drag control. The [local Flight starter](../examples/flight/README.md) includes the complete server and phone test.

<!-- example: flight -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
export const room = await createRoom({ game: { id: 'flight-example', name: 'Flight controls' } });
export const planes = new Map();
const neutral = () => ({ roll: 0, pitch: 0, throttle: 0, fire: false, brake: false });
function show(id) {
  if (room.players.get(id)?.source !== 'phone') return;
  room.view(id, { kind: 'gamepad', title: 'Flight controls', completeControls: true,
    modes: ['flight', 'gamepad'], motion: 'flight',
    cockpit: { right: { button: 'face.south', label: 'FIRE', look: 'fire' } },
    hint: 'Bank to turn. Pull back to climb. LEVEL centers the phone.' });
}
room.on('join', ({ playerId }) => { planes.set(playerId, neutral()); show(playerId); });
room.on('input', ({ playerId, input }) => {
  if (!planes.has(playerId)) return;
  planes.set(playerId, { roll: input.axes[0], pitch: input.axes[1],
    throttle: Math.max(0, -input.axes[3], input.buttons[7]),
    fire: input.buttons[0] >= 0.5, brake: Math.max(input.buttons[1], input.buttons[6]) >= 0.5 });
});
room.on('leave', ({ playerId }) => planes.set(playerId, neutral()));
room.on('removed', ({ playerId }) => planes.delete(playerId));
room.session.on('disconnected', () => { for (const id of planes.keys()) planes.set(id, neutral()); });
export function instruments(playerId, { stall, roll, pitch, speed, altitude, rings, totalRings } = {}) {
  // Degrees come from the aircraft simulation, independently of the phone's input axes.
  room.instruments(playerId, { stall, attitude: { roll, pitch },
    lcd: [`SPD ${speed} ALT ${altitude}`, `RINGS ${rings}/${totalRings}`, 'FLY THROUGH RINGS'] });
}
export function acceptedRing(playerId, rings, totalRings) {
  room.instruments(playerId, { lcd: [`RINGS ${rings}/${totalRings}`, 'RING ACCEPTED'] });
}
```

Use finite degrees within roll −180…180 and pitch −90…90, and a boolean stall flag. Format speed, altitude and ring counts so each line fits 20 printable ASCII characters. Patches preserve omitted fields. Use `{ attitude: null, lcd: null, stall: null }` to restore phone tilt, input bars and the normal stall lamp. A full view with no instruments clears all game readouts. Send brief receipts after the game accepts an action. Keep warnings on the game screen too, for older clients and other modes. Send a stall cue only when the warning starts; players may mute it.

## Turn-based game

A turn lamp guides the active player, but the host enforces whose turn it is. This example rotates through connected seats after a valid action; an offline seat is skipped. A returning player keeps the same ID and rejoins the order.

<!-- example: turns -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { surface, column, lcd, keys } from '@controller-plus/sdk/surface';
export const room = await createRoom({ game: { id: 'turn-example', name: 'Take a turn' }, localControllers: false });
export let active = null, turnNumber = 1;
const connected = () => [...room.players.values()].filter(p => p.connected);
function show() {
  const players = connected();
  if (!players.some(p => p.id === active)) active = players[0]?.id || null;
  for (const p of players) room.view(p.id, { ...surface({ id: `turn/${turnNumber}`, turn: {
    you: p.id === active, name: room.players.get(active)?.name || '', color: '#5ee08a',
  }, root: column([
    lcd({ size: 100, title: `Turn ${turnNumber}`, text: p.id === active ? 'Your turn' : 'Wait for your turn' }),
    keys([{ id: 'play', label: 'PLAY', event: 'play', disabled: p.id !== active }]),
  ]) }), legacy: { kind: 'choices', title: 'Take a turn', text: p.id === active ? 'Your turn' : 'Wait',
    submitted: p.id !== active, choices: [{ id: 'play', label: 'Play', event: 'play' }] } });
}
room.on('join', show); room.on('leave', show); room.on('removed', show);
room.on('event', ({ playerId, event }) => {
  if (event !== 'play' || playerId !== active || !room.players.get(playerId)?.connected) return;
  const players = connected(), index = players.findIndex(p => p.id === active);
  active = players[(index + 1) % players.length]?.id || null; turnNumber++; show();
  room.state({ turn: turnNumber, active });
});
```

Freeze the eligible roster at a round boundary if joining mid-round would be unfair. Use a private LCD for a hand or clue, and only publish public progress. Validate target/cost/action rules before advancing a real game.

## Rhythm timing and calibration

Use `time` from the host's input event to score a button edge against beats scheduled in the same `performance.now()` clock. Do not score held-input refreshes as more taps. Input timestamps reduce variation from delivery delay; the estimate still includes the fastest observed delay and the player's audio/display path.

A stale-input release means delivery stopped, not that the player let go. A `recovered: true` sample restores held state without counting a tap or calibration sample; a new press requires a real release first.

Before scoring a song, play a steady beat and ask the player to tap along. Let several taps warm the clock estimate, then collect 16 signed differences `time - nearestBeatTime`. Use their median as that player's calibration. Subtract it from later input times: a player consistently 35 ms late gets a correction of 35 ms. Keep the sign; do not use a median of absolute differences.

This helper works with either `ControllerHost` or `RelayRoom`. `beatAt(time)` must return the nearest scheduled beat in the game's monotonic clock; `score(playerId, correctedTime)` owns note selection and the scoring window.

```js
export function rhythmInput(host, { beatAt, score }) {
  const players = new Map();
  const begin = playerId => players.set(playerId, {
    held: false, taps: [], correction: null, samples: 0,
  });
  const median = values => {
    const sorted = [...values].sort((a, b) => a - b), middle = sorted.length >> 1;
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  };
  host.on('join', ({ playerId }) => begin(playerId));
  host.on('leave', ({ playerId }) => { const p = players.get(playerId); if (p) p.held = false; });
  host.on('removed', ({ playerId }) => players.delete(playerId));
  host.on('input', ({ playerId, input, time, recovered }) => {
    if (!players.has(playerId)) begin(playerId);
    const p = players.get(playerId), down = input.buttons[0] >= 0.5;
    const edge = down && !p.held; p.held = down;
    if (recovered || !edge) return;
    const clock = host.clock(playerId);
    if (clock && clock.samples < p.samples && clock.samples === 1) {
      p.taps = []; p.correction = null; // source clock restarted
    }
    p.samples = clock?.samples ?? 0;
    if (clock && clock.samples < 8) return; // warm the one-way estimate
    if (p.correction === null) {
      const difference = time - beatAt(time);
      if (Math.abs(difference) > 250) return; // ignore a missed calibration beat
      p.taps.push(difference);
      if (p.taps.length === 16) p.correction = median(p.taps);
      return;
    }
    score(playerId, time - p.correction);
  });
  return { begin, calibration: playerId => players.get(playerId)?.correction ?? null };
}
```

Schedule beat times from the audio timeline mapped to the game clock; `Date.now()` is a different clock. Show calibration progress on the game screen. A surface with stable part/key IDs can show the latest result through `host.patchSurface(id, { surface: 'rhythm', parts: { score: { text: 'Perfect' } } })`; the controller stays held while its text changes.

Keep a calibration per player and audio setup. Repeat after resume, a device/audio change or a large route change. Inspect `host.clock(id).jitterMs` to see unstable delivery; do not silently widen scoring windows without limits. Earlier phones still provide arrival-based `time`; calibration removes a steady bias but cannot remove their network jitter. Clamp accepted note times to the current song and scoring window. A client-supplied stamp is not a trusted anti-cheat clock. In headless tests, `phone.now()` and `phone.pressAt(id, at)` let you check timing without claiming audible beat or touch-hardware validation.

The [runnable rhythm example](../examples/rhythm-timing/README.md) connects real phones to a local host, maps its clock to Web Audio, and supplies a deterministic judge. It rejects input over 400 ms old or in the future, waits for delivery grace before deciding a miss, and settles results in chart order. Keep delivery grace separate from the note's scoring window: a correctly timestamped packet may arrive after that window closes. Include calibration in the miss deadline and wait for the final note's delivery bound before showing results.

## Desktop and Steam games

For an installed game that already supports controllers or keys, use the [desktop app](https://controller.plus/docs/desktop.html). This path needs no game SDK integration. It does not provide game-specific private screens unless the game integrates them.

Follow the installation, driver and permission steps supplied with the exact companion release. Check its input test, then assign the intended controller or key mapping in the game. Compatibility varies by OS, backend and game; this SDK does not establish desktop release approval or driver availability.

SDK events, custom trackpads and game views do not bypass desktop permissions. Use [developer troubleshooting](troubleshooting.md#troubleshooting-for-developers) to distinguish an integration failure from a companion problem.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
