# Remote (3DoF motion controller)

Remote is a **3DoF motion controller like a VR controller's rotation tracking, plus a pointer**. Turn your phone and its orientation turns 1:1 in the game. It tracks rotation around all three axes; it does not track position or integrate acceleration into a position estimate. Hold it in one hand, with the top of the phone pointing toward the game. Buttons, the pointer, and swing/flick gestures also support games that point and swing. Touch controls work with motion off.

## Ask for Remote

```js
host.setView(playerId, {
  kind: 'remote', hand: 'right', stick: false,
  buttons: [{ id: 'face.south', label: 'Swing' }, { id: 'face.east', label: 'Lob' }],
});
```

`buttons` contains one or two entries, in the order shown, with nonblank labels of at most 12 UTF-16 code units. `stick` is required. Optional `hand` suggests a hand; the player's saved Hand setting wins. Saved Buttons and Stick settings also override the game's suggestion. Without a Remote view, the defaults are Right, Two, Off and A/B. On a gamepad view, `modes: ['remote', 'gamepad']` selects Remote when that title/list first arrives. A supported mode chosen in MENU then stays selected during that game. `motion: 'remote'` without a mode list only supplies a MENU suggestion. Supporting browser controllers advertise `input.remote` in hello capabilities. A dedicated `kind: 'remote'` view opens Remote unless the player has explicitly chosen another mode. Other modes still send the same positional A/B input.


| Input | Meaning |
| --- | --- |
| `buttons[0]`, `buttons[1]` | A / B (`face.south`, `face.east`) |
| `axes[0]`, `axes[1]` | Optional stick, right/down positive; zero when off |
| `axes[2]`, `axes[3]` | Pointer, right/down positive, clamped to −1…1 |
| CENTER | Current heading becomes straight ahead, gravity stays down; also sends `remote-center` |
| VIEW | Pages the local motion display; sends no game button |
| MOTION | Enables, disables or retries local motion; sends no game button |
| MENU | Local settings; sends no game button |


## Layout

![Rally Court uses the orientation of your phone to turn the racket](images/tennis.webp)

[Try Rally Court](https://controller.plus/play#game=rally-court) and turn your wrist to change the racket angle.

Remote has a bounded gray shell, a raised thumb deck and two light olive LCDs (`#b8c6a2`, ink `#203323`). The status/game LCD shows REMOTE, the actual player and connection, measured route/ping when available, and the game readout. Without a game it reads `NO GAME CONNECTED` and `MENU → SCAN QR`. Longer notices and connection details live on the LCDs in MENU.

The scanner’s **REMOTE** key opens the local controller before pairing. Its three pages and CENTER work without a game; use MENU → SCAN QR CODE to connect. In the iPhone and Android apps, the green SCAN QR key takes VIEW's place until a game is joined.

The physical key row is **CENTER · VIEW · MOTION · MENU**, mirrored for the left hand with upright text. Portrait stacks the status LCD, keys, motion LCD and deck. Landscape puts the instrument rail beside the deck. Remote and its MENU preserve the current screen orientation; neither requests a portrait lock. Safe areas leave room for notches and the home indicator.

Press **VIEW** to cycle **PHONE 3D** → **TURN SPEED °/s** → **ACCELERATION g** → PHONE 3D. Each graph shows three signed current values and four seconds of real history. Turn speed has one decimal and acceleration two. °/s means degrees turned in one second. g means acceleration compared with gravity; resting phone reads about zero. The gyro conversion is display-only: `degrees/second = radians/second × 180/π`. Game input and gesture speeds remain in rad/s.

All three axes share the smallest range step containing the largest absolute real sample in that window: ±90, 180, 360, 720, 1440, 2880 or 5760 °/s; ±0.5, 1, 2, 5, 10, 20, 50 or 100 g. The range includes its unit and a visible zero. Missing sample intervals break traces. Missing values show `--`; real measured zero may show zero. History is bounded to 500 samples and coalesced in 8 ms bins. VIEW changes only the display. CENTER preserves the selected page and raw history.

PHONE 3D applies the transmitted centred quaternion directly to a phone and a tripod rooted at the phone's centre, independently of pointer range or smoothing. Device +X is across the portrait screen to the right, +Y toward its top, +Z out of the screen. The shared colours are X red `#8e201c`, Y green `#125127`, Z blue `#20448b`. Mirroring controls never mirrors the phone or sensor axes. The phone has half-width 0.43, half-height 0.86 and half-thickness 0.075, a screen, bezel, speaker and rear camera. The fixed orthographic basis is screen x = `0.8660254 X + 0.5 Y`, screen y = `0.25 X − 0.4330127 Y − 0.8660254 Z` (screen y down), depth = `0.4330127 X − 0.75 Y + 0.5 Z`. The floor and down reference stay fixed. Its footer reads `CENTER SETS FORWARD`.

**CENTER is always CENTER**, including without a game. Tap on release, or hold for 500 ms to fire once before release; the release after a hold cannot fire again. It sets heading, retains tilt/gravity, resets touch and pointer aim, updates the preview and next input immediately, and emits one `remote-center` when connected. It gives one button haptic tick when supported and enabled. **MENU → SCAN QR** opens pairing; **MENU → DISCONNECT** leaves the game.

Tilt never drifts: gravity anchors it. Heading comes from the gyro and can creep slowly over minutes, as on any camera-less motion controller; CENTER resets it on every platform. The phone apps and browsers use no compass, like Daydream-style controllers, because indoor magnetic jumps cannot be told apart from slow creep reliably.

Current numeric readings use at least 12 CSS px; essential units, scales, page counts and instructions use at least 10. Physical keys have at least 44×44 CSS px targets. Controls keep their collars and clearance inside the raised deck on small phones, with an optional stick and one or two buttons.

Button 1 (`face.south`) is the primary action: its preferred diameter is 124 units against Button 2's 80. It sits lower toward the holding hand, with Button 2 above toward the other side and the stick above them. The left-hand layout mirrors the deck. Fitting keeps at least 44 CSS pixels per key and 16 CSS pixels beyond each collar inside the rounded deck.

Axis labels follow their projected tips continuously, extending 11 units in the axis direction and easing into the glass edges. Their halo keeps them readable over the phone; they never search for a different clear position. Label, dot and leader opacity uses smoothstep from zero at an 8-unit projected length to full at 22. Below 11 units the label offset contracts with the projection so its hidden coordinates also stay continuous. Sensor conversion, CENTER and transmitted values stay unchanged.

The current geometry is implemented in [remote-layout.mjs](../web/remote-layout.mjs). Use the [test driver's control descriptors](testing.md#page-api-v1) for touch coordinates rather than copying pixel positions. Real-phone checks are still needed for grip and reach.

The LCD shows up to three validated `instruments.lcd` lines (20 ASCII characters each), plus the player's name, seat, route and current code. Dedicated Remote views carry readouts in `setView`; the existing `instruments()` patch API remains for gamepad views, whose readouts also appear when the player selects Remote. Readout updates use text nodes and remain readable by screen readers without announcing every score update. A connection or game notice uses a short code and directs the player to MENU for its full text in Connection details.

Initial touches outside controls do nothing. Captured button touches remain held during a slide until release/cancel.

With motion off, drag the motion glass to aim, or use the optional stick. The glass names the next step: tap **MOTION**, allow motion access, or use a phone with motion sensors. The MOTION key stays on the face even during connection errors. A is an ordinary button; the host helper below turns its press edge into a medium swing. No fake sensor values are sent. Motion appears in every sensor-backed Remote input frame; while permission is off, missing, denied or samples have stopped, `motion` is absent. Motion and the graphs clear after 1.2 seconds without samples. Use negotiated `motion-state` for explicit readiness.

## Motion units

These units are fixed for Remote. They do not reinterpret older gamepad/wheel/flight adapters.

- Device axes: x right across the portrait display, y toward its top, z out of the glass.
- `orientation`: unit quaternion `[x,y,z,w]`, active device-to-world rotation. World X is right, Y forward, Z up. Gravity points −Z. CENTER removes yaw only, so Z stays upright; pointer pitch also stores the center elevation. The first valid sample centers automatically. Quaternion signs `q` and `−q` are equivalent.
- `gyro`: device-frame rotation rate, rad/s, each component −100…100.
- `accel`: device-frame user acceleration after removing gravity, in g (`1 g = 9.80665 m/s²`), each component −100…100.
- `t`: nonnegative monotonic milliseconds on the same clock as `input-time`, before binary wrapping. Hosts forward gesture `t` unchanged; it is **not** the host's converted input `time`. Validate game scoring against its own clock/phase.

Browser orientation is the W3C intrinsic Z-X′-Y″ rotation: `q = qZ(alpha) × qX(beta) × qY(gamma)` after converting degrees to radians. Do not compensate for screen orientation: Remote uses portrait device axes. DeviceMotion gyro is `[beta,gamma,alpha] × π/180`, not `[alpha,beta,gamma]`. Prefer `event.acceleration / 9.80665`. If only `accelerationIncludingGravity` exists, subtract `rotate(conjugate(rawQ), [0,0,1])` after dividing by 9.80665. This assumes the browser's resting accelerometer measures upward support (+g). Reject null/nonfinite readings; never turn null into a sensor zero. A raw orientation sample must exist before motion is sent.

iOS: use CMDeviceMotion with `xArbitraryZVertical` (the gyroscope and the accelerometer alone; X is arbitrary), with device-frame rotationRate and userAcceleration; keep the device-movement calibration display off. Do not use `xArbitraryCorrectedZVertical`: its compass correction turns the heading by degrees near a computer, a TV or a speaker, which a phone aimed at a screen cannot have. The slow creep of a gyroscope's heading is what CENTER is for. Android: game rotation vector, gyroscope and linear acceleration divided by 9.80665. Convert the platform's active/passive quaternion convention into device-to-world xyzw before running these vectors. These native adapter conversions need device verification.

## Algorithm 1

The reference implementation is [`src/remote.mjs`](../src/remote.mjs). The portable [JSON vectors](../testing/motion-vectors/vectors.json) and [runner contract](../testing/motion-vectors/README.md) pin these numbers. Use double precision and compare within `0.000001`, except the six rounded CENTER pose vectors, which specify `0.00001`.

### Pointer

Normalize q. Reject samples unless t is finite in `0…Number.MAX_SAFE_INTEGER`, quaternion components are within −1…1 and its norm differs from 1 by at most 0.01, and both motion vectors contain three finite values within −100…100. Ignore duplicate/backward sample times completely.

1. Rotate the top edge `f = rotate(q,[0,1,0])` and the back `g = rotate(q,[0,0,-1])`. Choose `v = f` when `hypot(f.x,f.y) >= hypot(g.x,g.y)` (including ties), otherwise `v = g`. Heading is `h = atan2(v.x,v.y)`. Pitch always comes from the top edge: `p = atan2(f.z,hypot(f.x,f.y))`. This same rule supplies the initial centre, CENTER and pointer heading on every platform. It uses the flatter axis in upright grips and through either pitch pole; never substitute a cached heading or remove the full inverse pose.
2. First sample stores center `(h0,p0)`. CENTER stores the current `(h,p)` and zeros the smoothed pointer. With no pose yet, the next sample supplies the center.
3. Centered output quaternion is `qZ(h0) × rawQ`, normalized. It keeps world Z up. Pointer target is `x = clamp(wrap(h−h0)/(25π/180))`, `y = clamp(−(p−p0)/(18π/180))`. Wrap is `atan2(sin(angle),cos(angle))`.
4. Smooth each pointer component: `value += (target−value) × (1−exp(−dt/25))`, with dt in ms. First sample, or a gap over 250 ms, snaps to target. No gyro/acceleration filter is applied. Output vectors keep the current full-rate readings; input transport coalesces them at its ordinary cadence.

### Swings

Rotate gyro and accel by the centered output quaternion into world coordinates. Rotate `[0,1,0]` to f. Aim velocity is `v = worldGyro × f`. Speed is `hypot(deviceGyro)` in rad/s.

- Start a swing when speed is **at least 3** and `hypot(v.x,v.z)` is **at least 2**. This rejects a pure roll around the phone's pointing axis. Swing detection cancels a pending flick.
- Keep the greatest speed and the direction and t at that peak. Equal peaks keep the first sample.
- If `abs(v.x) >= abs(v.z)`, negative v.x is a right hand's forehand and a left hand's backhand. Positive v.x is the reverse. Otherwise negative v.z means overhead (downward stroke), positive v.z underhand.
- End after speed stays **below 2 for at least 40 ms**. The interval from start to the first low sample must be **at least 40 ms** and the peak **at least 4.5**. Emit `swing` with `power = clamp((peak−3)/9,0,1)`, `speed = peak`, peak `dir`, current `hand`, peak `t`.
- If elapsed time since start exceeds **500 ms**, cancel and enter the cooldown below. A rejected short/weak candidate ends without an event.

### Flicks

A flick is a linear pulse, not an additional event for the same swing. In centered world coordinates take `[max(0,ay), max(0,az), max(0,−az)]`; their maximum is strength in g. Direction is the first maximum in order **forward, up, down**. Sideways or backward acceleration alone does not start a flick.

- When no swing is pending, speed is **below 3**, and strength is **at least 0.8**, start a flick. Keep the greatest strength and its direction/t; equal peaks keep the first sample.
- End after strength stays **below 0.35 for at least 20 ms**. The interval from start to first low must be **at least 20 ms**, the peak **at least 1.2**, and total candidate duration **at most 180 ms**. Emit `flick` with `power = clamp((peak−0.8)/2.2,0,1)`, peak `dir` and peak `t`.
- Cancel if duration exceeds 180 ms or angular speed reaches 3. A qualifying swing takes priority on that sample.

### Rearming and delivery

After an accepted gesture or CENTER, cancel both candidates and block detection for **300 ms from completion/CENTER**. Rearm only after both that time has passed and speed has stayed **below 2** and flick strength **below 0.35** for **100 continuous ms**. A sensor gap over **250 ms** cancels candidates and requires that same quiet period; it does not change the pointer center. A hand change cancels candidates. Pausing, backgrounding or losing sensor samples cancels candidates and requires a quiet period before gestures resume.

Sensors that stop and start again, as when the player answers a message and returns, measure heading from a new, arbitrary zero. Take the next sample's heading as straight ahead and keep the center's elevation, which gravity holds. `RemoteMotion.restart()` does this.

Emit events as soon as their ending condition is observed by the next sensor sample. No extra network-frame wait or gesture timer. Event t identifies the peak, so detection latency (40 ms swing / 20 ms flick low interval) does not move the recorded hit. Debounce is shared between both gesture types. Input uses the existing InputPacer; do not add another input timer or force a frame on every sample. Events use the ordinary reliable event channel. This stays within the existing 180-message/s limit at ordinary sensor rates.

```js
const events = [
{ event: 'swing', payload: { power: 0.5, speed: 7.5, dir: 'forehand', hand: 'right', t: 1200 } },
{ event: 'flick', payload: { power: 0.5, dir: 'forward', t: 1400 } },
{ event: 'remote-center', payload: { t: 1800 } },
];
```

Validation reserves these three names. Payloads accept only the fields shown. Power is 0…1, swing speed 0…200 rad/s (a defensive bound), directions/hand are enumerated, and t is finite and nonnegative. Unknown custom event names retain the ordinary object-payload rules. Both ControllerHost and RelayRoom validate reserved events before delivering them. A notice uses the same [status contract](status-codes.md) on any view.

## Helpers and a touch fallback

For 1:1 rotation, apply `input.motion.orientation` to your game's phone, hand, racket or other object. Convert the documented Z-up world axes into your engine's axes once; do not drive this rotation from the clamped pointer. No extra recentring is needed after `remote-center`: subsequent motion already uses the phone's new heading.

Import `remoteAngles`, `remotePointer`, `remoteSwing` and `createRemotePlayer` from the root, `/remote`, or `/relay-host`. `remoteAngles(input)` returns `{ yaw, pitch, roll }` in **radians**, or `null` without a valid orientation. Yaw is positive to the right, pitch positive upward, and roll positive about the device's +Y (forward) axis. The decomposition is `qZ(-yaw) × qX(pitch) × qY(roll)`, with pitch in −π/2…π/2. At either pitch pole, yaw and roll are coupled; the helper sets roll to zero and folds it into yaw. Use the quaternion for unrestricted rotation without Euler singularities.

```js
import { remoteAngles } from '@controller-plus/sdk/remote';
host.on('input', ({ playerId, input }) => {
  if (input.motion?.orientation) setObjectQuaternion(playerId, input.motion.orientation);
  const angles = remoteAngles(input);
  if (angles) setHeadingAndElevation(playerId, angles.yaw, angles.pitch);
});
```

`remotePointer(input)` returns a clamped `[x,y]`; `remoteSwing(frame)` returns the validated swing or null for a different event. It throws on a malformed swing. Keep one `createRemotePlayer()` per seat for pointer and swing games:

```js
import { createRemotePlayer } from '@controller-plus/sdk/remote';
const players = new Map();
host.on('join', ({ playerId }) => {
  if (!players.has(playerId)) players.set(playerId, createRemotePlayer());
});
host.on('input', ({ playerId, input }) => {
  const p = players.get(playerId);
  if (p) p.update(input); // no orientation means touch fallback
});
host.on('event', frame => players.get(frame.playerId)?.event(frame));
host.on('leave', ({ playerId }) => players.get(playerId)?.reset());
host.on('removed', ({ playerId }) => players.delete(playerId));
// In your game loop:
for (const [playerId, p] of players) {
  aimPlayer(playerId, p.pointer);
  for (const swing of p.readSwings()) hitTowardBall(playerId, swing.power, swing.aim);
}
```

`update(input, { motion, t })` can explicitly override motion readiness from negotiated motion status and supply a game clock for fallback hits. Without motion, A's rising edge queues one medium swing (`power: .5`, `speed: 7.5`, `fallback: true`); held frames queue no more. An active left stick aims; otherwise the pointer does. Actual events queue `fallback: false`. `readSwings()` drains the bounded queue (latest 32). `recenter()` stores the current aim as a local zero; later updates are relative to it; `remote-center` from the phone clears that local offset because the phone has already centered. `reset()` clears held edges, aim and queued swings on leave. The helper cannot decide which ball to hit; the game uses `aim` and its own ball position.

## Aim at the screen

A game can let the player aim the phone at the screen like a light gun. Most players hold it like a gun: on its long edge with the screen to the side, one hand under it, a thumb on the trigger key and the far end towards the screen. Others hold it flat like a TV remote, or upright with the screen towards them. Shots at marked spots (the middle of the screen, then its four corners) tell the game which line of the phone is the barrel, where the screen is and how large it looks from where the player stands. After them the aim is where the phone points. A quicker line-up uses two corners (top left, bottom right): three shots instead of five. [Run and Gun Demo](run-and-gun-demo.md) lines up with four corners and [Shooter Demo](shooter-demo.md) with two.

```js
import { AIM_CORNERS, remoteAim, aimBarrel, aimMap, aimPoint, aimCentre, steadyAim } from '@controller-plus/sdk/remote';

const LEAST = { width: 16 * Math.PI / 180, height: 9 * Math.PI / 180 };
let axis = null, steady = null, shots = [], map = null;
// Once per input; dt is the time since the last one, in seconds.
function aim(input, dt) {
  const pointing = axis && remoteAim(input, axis);  // { yaw, pitch } in radians, or null
  if (!pointing) { steady = null; return null; }
  steady = steadyAim(steady, pointing, dt);         // calms a hand a little
  return map ? aimPoint(map, steady) : null;        // [x, y] as fractions of the screen
}
// Draw a target at the middle, then at each of AIM_CORNERS in turn. On the shot at each:
function lineUpShot(input) {
  shots.push(input.motion.orientation);
  if (shots.length < 1 + AIM_CORNERS.length) return;
  const [middle, ...corners] = shots;
  axis = aimBarrel(middle, corners[0], corners[2]); // which line of the phone is the barrel
  const centre = remoteAim(middle, axis);
  map = aimMap(corners.map(q => remoteAim(q, axis)), { centre, least: LEAST, aspect: 16 / 9 });
  shots = [];
}
```

Show the target to shoot so that it is plainly a target to aim at: a newcomer who is told to point the phone at it may still press the key without aiming. [Run and Gun Demo](run-and-gun-demo.md) and [Shooter Demo](shooter-demo.md) pop each target up on a stick, sway it, close four brackets in on it and jolt it each time the people on two cards under it fire: a person aiming the phone at that target from the hip and held up like a gun (`examples/games/hold-picture.mjs`, `drawLineup`). Ask players to line up the way they will play and from where they will play, and say why: the shots show the game where the screen is from there.

Put the target on the phone too: while the player lines up, send `aimAt: [u, v]` in the Remote view, the spot of your screen to point at, as fractions from its top left. With motion on, the Remote's aim glass then shows "AIM AT THE TV" and a little person aiming the phone at that spot of a TV, from the hip and then held up like a gun; leave `aimAt` out once the gun is lined up. The browser Remote and the phone apps from 1.18.0 draw it; older apps ignore it. Both gun games send it.

`aimBarrel(centre, first, second)` reads the line of the phone the player points with from the poses of three shots, the middle, the top left corner and the bottom right one: `'top'`, `'bottom'`, `'back'`, `'front'`, `'right'` or `'left'` (the phone's top or bottom edge, its back or its glass, its right or left side). The barrel is the line that stayed within 60° of level and tipped down from the top left target to the bottom right one; the phone's long axis wins a near tie. Do not decide the barrel from one pose: a line across the barrel turns left and right with it but does not tip when the player aims lower, so a phone on its long edge that is read along its back gives a gun that cannot aim up or down. A phone that clearly turned left between the two corner shots took them the wrong way round and is read so. When the phone did not tip between the corner shots, `aimBarrel` falls back to `aimAxis(centre)`.

`aimAxis(input)` is that first guess from one pose: `'top'` while the top edge is within 60° of level, however the phone is rolled about it, and `'back'` for a phone held upright. One pose cannot tell which end of the phone leads.

`remoteAim(input, axis)` returns where that line points in the centred Remote world: `yaw` to the right and `pitch` upward, in radians. `input` is an input or its orientation; `axis` is one of the six names, or a direction in the phone's own axes (x to the right of the screen, y to its top, z out of the glass). Without `axis` it reads the back. Rolling the phone about the line changes nothing. It returns null without a valid pose, and when the line points straight up or down.

`AIM_CORNERS` is `[[0.1, 0.14], [0.9, 0.14], [0.9, 0.86], [0.1, 0.86]]`: where to draw the four corner targets, clockwise from the top left, as fractions of the screen with x to the right and y down. `aimMap(corners, options)` takes the pointing held for a shot at each (with `centre`, which four corners need) and returns the map, plain data that a saved game can keep. Each half of the screen gets its own size from the two corners on that side (`sides`: `left`, `right`, `top`, `bottom`), so a player who sits to one side of the screen, which makes its near half look larger than its far half, still aims true: with the screen 1 m to the side of a player 2.4 m away, the aim between the targets misses by at most 3.5% of the screen, where two corners miss by 9%. Each half is measured twice, so a shaky hand counts for less: shots up to half a degree off miss by about a quarter less than with two corners. A half the shots measured the wrong way round is taken from the other half and marked in `short`.

`AIM_TARGETS` is `[[0.1, 0.14], [0.9, 0.86]]`: the quicker line-up's two corner targets, the top left and the bottom right. `aimMap(first, second, options)` (or `aimMap([first, second], options)`) takes the pointing held for a shot at each. Pass `{targets}` to use two other spots; they must mirror each other about the middle of the screen. This map gives the whole screen one size, as if the player were in front of its middle. Any size, height and distance is exact; a player standing 20 cm to one side at 2.4 m loses a few hundredths of the screen's size at its far corners.

- `centre` is the pointing held for a shot at the middle of the screen. It says where straight ahead is. With two corners the map is set so that all three shots sit on their spots as well as they can: one careless corner shot then moves the middle by a third of its error, not by half. With four corners it is where the halves meet.
- `aspect` is the shape of the picture the targets are fractions of, width over height (16 / 9 for a 16:9 picture). With it, a side that the shots measured at less than 0.6 of what the other side and that shape say is taken from the other side, and marked in `short`: a player who turned the phone but hardly tipped it still gets a screen of the right shape.
- `least` is the smallest size the screen is taken to be, `{width, height}` in radians as seen from the player. With it a line-up is never refused. Shots that are closer together than that (a small or distant screen, a player who moved their hand sideways instead of turning the phone, a second shot on the wrong side of the first) give a screen of the least size around them, and the map says so in `short: {x, y}`. Tell the player to turn the phone itself, and let them play. A hand cannot hold a phone steady enough for a screen that looks smaller than about 16° by 9°.
- Without `least` the two shots must be the two corners: the second 4° to 120° to the right of the first and 2.5° to 100° below it, else null. With or without it, a shot more than 80° to a side of straight ahead gives null.

`aimPoint(map, pointing)` returns `[x, y]` as fractions of the screen. Values outside 0…1 are off the screen: clamp them to keep a crosshair in view, or use them to notice a shot past the edge. It returns null when the phone points more than 80° to a side of the screen's middle.

`steadyAim(previous, pointing, dt)` calms a hand without making the aim lag: a one-euro filter on each angle, with a cut-off of 5 Hz at rest (about 30 milliseconds behind a still hand) that rises by 60 Hz for every radian per second of turning. A phone's fused orientation carries almost no noise of its own, and heavier smoothing only makes a crosshair hang behind the hand. Pass its result back as `previous`. A first pose, or a gap of more than 0.25 seconds, starts again from the pose itself. The result also carries `yawRate` and `pitchRate` in radians per second. Options: `calm` (hertz at rest), `quick` (hertz per radian a second) and `sense` (the cut-off of the turning speed itself, 8 Hz).

CENTER turns the phone's whole frame, so an old map would point elsewhere. After a `remote-center` event, call `map = aimCentre(map, steady)` for the poses of the next 0.3 seconds: wherever the phone points becomes the middle of the screen, and the size of the screen is kept. The same call follows the slow creep of a gyro's heading whenever the game knows the player is aiming at the middle.

Follow every sample. A host steps its game less often than a phone sends poses. Keep every pose with the time the host gives it (`host.on('input', ({input, time}) => …)`), place them on the game's clock, and draw the crosshair from the pose a moment ago carried on by its own turning, as `examples/games/shooter.mjs` and Racket Demo do. A crosshair that moves only when the game steps feels dead.

Pressing the screen pushes the phone, and a player presses when they see the crosshair on the target, which is a moment after the phone pointed there. Read a line-up shot from the poses of 120 to 30 milliseconds before the key went down. Judge a shot in play where the phone pointed about 70 milliseconds before the key went down, by the key's own time and not the time the game noticed it, against where the targets were at that moment.

Do not ask for the Remote's upright ready pose (`autoCentre`, `centre.prompt`) in a game that is aimed this way: the player holds the phone as they like, and the shots read how. Set `hold: 'point'` in the Remote view, so that the phone itself stops asking for the upright pose (see [the ready pose](#the-ready-pose)).

## Estimate a hand position

The base Remote supplies rotation, not a tracked location. The optional host-side arm helper adds an estimated hand position and a short accelerometer stroke. It needs no camera, extra permissions or network service. Use it for a racket, wand or other one-handed object; keep touch and stick controls available when motion is absent.

```js
import {createRemoteHand, updateRemoteHand, centerRemoteHand}
  from '@controller-plus/sdk/remote';

const hands = new Map();
host.on('join', ({playerId}) => {
  hands.set(playerId, createRemoteHand({hand: 'right', scale: 1}));
});
host.on('input', ({playerId, input, time}) => {
  const previous = hands.get(playerId);
  if (!previous) return;
  const next = updateRemoteHand(previous, {input, time});
  hands.set(playerId, next);
  if (input.motion?.orientation) {
    drawHand(playerId, next.phone, input.motion.orientation);
    // Velocity is metres/second. Add rotation × your tool's real lever for impact.
    moveTool(playerId, next.phone, next.velocity);
  }
});
host.on('event', ({playerId, event, payload}) => {
  if (event === 'controller-mode' && payload.mode === 'remote' && hands.has(playerId)) {
    const hand = payload.hand === 'left' ? 'left' : 'right';
    const previous = hands.get(playerId);
    if (previous.hand !== hand) {
      hands.set(playerId, createRemoteHand({hand, scale: previous.scale}));
    }
  }
  if (event === 'remote-center' && hands.has(playerId)) {
    hands.set(playerId, centerRemoteHand(hands.get(playerId)));
  }
});
host.on('leave', ({playerId}) => hands.delete(playerId));
```

These functions return new plain JSON values and leave their arguments untouched. Keep one state per seat, save it with `JSON.stringify`, and pass the restored value to the same update function. Use every host input event's **`time` in milliseconds**, including multiple events between game ticks. Do not substitute a gesture's phone-clock `payload.t` or a render-frame delta. Duplicate/backward timestamps and gaps over 250 ms start a new integration window with zero velocity and deviation. Missing accel or gyro does the same while retaining the orientation-based arm. Missing/invalid orientation clears integration and retains the last arm pose. Invalid time throws.

`createRemoteHand({hand, scale})` defaults to right hand and scale 1. Hand is `left` or `right`; scale accepts 0.5–2 and multiplies all body lengths. The phone reports its saved Hand in `controller-mode` events on join, rejoin and Hand changes. The handler above starts a fresh estimate when that hand changes. The state contains only JSON values.

| State field | Meaning |
| --- | --- |
| `shoulder`, `elbow`, `wrist`, `phone` | Joint positions and phone centre, in metres |
| `arm` | Phone centre from the arm alone |
| `deviation` | Final phone position minus `arm`, in metres |
| `velocity` | Final hand velocity, in metres/second; zero on restart |
| `still` | Low acceleration and rotation have lasted at least 80 ms |
| `time`, `orientation`, `quietSince`, `acceleration`, `driftVelocity` | Serializable filter history; retain it for the next update |

Positions use the centred Remote world: **+X right, +Y forward towards the screen, +Z up**, chest centre at the origin. `orientation` remains device-to-world xyzw. Acceleration arrives gravity-free in device-frame g; the helper rotates it to world space and multiplies by 9.80665. It never changes the Remote's quaternion or its heading filter. `centerRemoteHand(state)` clears the integration window; the phone continues to supply its already-centred heading.

The shoulder is 0.19 m to the holding side and 0.03 m in front of the chest centre. Upper arm, forearm and wrist-to-phone lengths are 0.30, 0.27 and 0.08 m. The handle's top direction spreads yaw across the shoulder (half) and forearm (0.95), with the remaining orientation at the wrist. Pitch lowers or raises the joints with a forward preference for an upright grip. Shoulder-to-wrist reach stays between 0.16 and 0.568 m at scale 1, keeping a bend at full extension and preventing the elbow from folding into the shoulder. The elbow follows its natural bend plane. The wrist and phone stay in front of the chest. If a measured stroke would send either arm segment through it, the helper keeps the reachable part of that stroke. The left arm mirrors the right, including cross-body reach.

For a phone held top up, screen towards you, the hand rests in front of that side of the chest. Turning the handle across your body moves the hand across it; pointing at the screen extends the arm; pointing down lowers it. These are inferred poses, not measurements of your shoulder or elbow.

A damped complementary filter double-integrates world acceleration into the relative stroke, using substeps no longer than 1/480 s. Its spring pulls the estimate back towards the arm; deviation is capped at 0.35 m before anatomical reach constraints. Quiet means gyro magnitude below 0.18 rad/s and acceleration magnitude below 0.065 g for 80 ms. Quiet samples zero inertial velocity and decay deviation with a 0.14 s time constant. This rejects a constant 0.05 g resting bias and settles within about a second. Actual arm motion still contributes to the reported hand velocity.

Use the estimate for a short swing, not a location maintained across a rally. It cannot recover arbitrary movement from orientation alone, and sensor bias, gravity-removal errors and real grip affect accuracy. A pure 0.3 m synthetic push over 0.4 s produces about 0.22 m in the regression fixture. Real-phone sensor and grip checks are separate from these deterministic tests. [Racket Demo](racket-demo.md) shows drawing, timestamped contact and touch fallback together.

## Browser permission

Motion requires a secure page and supported browser APIs. On iOS Safari, tap the **MOTION** key on Remote or turn on **MENU → Controls → Motion**. Both permission requests start inside that tap; no prompt is requested during QR join. A denied request, an insecure page, missing sensors or stopped samples shows a short code and touch instructions. A and touch aim work throughout. MENU offers Connection details. [Report a problem](status-codes.md#report-a-problem) appears only when the host supplies its support email.

The main LCD shows player/connection information and the game readout. The second LCD holds the three motion pages. Tap the main LCD for Connection details; long messages and the settings guide use MENU's scrollable LCD. No third notice LCD sits on the controller face.

Motion LCD states are `MOTION OFF` / `Tap MOTION to turn on.` / `Drag here to aim.`, `STARTING MOTION` / `Move your phone.` / `Drag here to aim.`, `MOTION BLOCKED` / `Tap MOTION for settings.` / `Drag here to aim.`, `NO MOTION SENSOR` / `Drag here to aim.`, or `MOTION STOPPED` / `Tap MOTION to retry.` / `Drag here to aim.`. Off and stopped states clear the pose and traces. A retry restarts sampling and asks for a fresh orientation.

After a blocked request, MOTION opens controller-style help naming this site's Motion or Motion & Orientation permission. Allow it in browser/site settings, return here and press RETRY. Some browsers require a reload; then tap MOTION again. A browser page cannot open native permission settings automatically.

The raised thumb deck includes the full button and stick collars, with at least 0.3 of each control's diameter clear beyond its collar. Short phones use a wider button arrangement; landscape places the LCDs beside the deck. Left-hand mode mirrors the controls. MENU also offers Contact & desktop app and a scrollable Settings guide, using the same LCD and physical keys.

Headless Chrome checks event conversion, gestures, input, menus and screenshots. It cannot verify sensor alignment, grip comfort, Safari prompts or sensor noise on real phones.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)


## The ready pose

Every Remote uses one pose: phone upright, top edge up, screen facing you, while you face the game screen. Gravity supplies tilt. Heading comes from the last CENTER and can creep on a controller without camera tracking.

```js
import {remoteCentre} from '@controller-plus/sdk/remote';
const centres = new Map();
host.on('input', ({playerId, input}) => {
  const centre = remoteCentre(input.motion, centres.get(playerId));
  centres.set(playerId, centre);
  if (centre.centred) readyToServe(playerId);
});
```

Keep a separate previous result per player. `remoteCentre(pose, options)` accepts `{orientation, gyro, accel}` in the usual Remote units, or an orientation quaternion alone. It returns `{centred, tiltOff, headingOff, still}`. Both offsets are degrees. Tilt is the angle of the phone's top axis from world +Z. Heading is `atan2(back.x, back.y)` after projecting the phone's back axis onto the floor; its sign tells the phone which arrow to show. Missing or invalid orientation returns false, 180°, 180°, false. Missing rate/acceleration keeps `still` false.

The lamp enters at tilt and absolute heading ≤12° and leaves when either exceeds 18°. Pass the previous `centred` value as options for this hysteresis. Boundaries use a 0.0000001° arithmetic tolerance across languages. Stillness means gyro magnitude below 15°/s and gravity-free acceleration magnitude below 0.065 g. The browser, Swift and Kotlin use byte-identical shared centre vectors. Host bindings in `examples/games/common.mjs` add the result as `binding.inputs[playerId].centre`, which games read through their ordinary `inputs` argument. Custom hosts can call the helper directly; it adds no wire fields.

The phone's upper LCD has a permanent slot beside REMOTE. It shows a lit **CENTER**, a directional **CENTER?** when upright and still but heading is off, or faint unlit lettering. A key press rebases heading and updates the lamp immediately using the last real sample. Pressing CENTER while flat preserves that tilt; it does not claim the phone is upright.

A Remote view may include:

```js
const view = {
  kind: 'remote', stick: true,
  buttons: [{id: 'face.south', label: 'Swing'}],
  centre: {prompt: 'Top up, screen to you. Face the TV.'},
  autoCentre: true,
};
```

The optional prompt is one printable line, at most 48 UTF-16 code units. The phone shows it in the notice slot while not centred; connection and feedback notices take priority. It must not displace the game's three LCD rows. Older clients ignore the optional fields.

A game that has the phone pointed at the screen, such as a [light gun](#aim-at-the-screen), sets `hold: 'point'`. The phone then shows nothing about the upright pose: no CENTER lamp, no HOLD UPRIGHT TO CENTER under the 3D phone, no tick when it passes through upright. Those would contradict what the game tells the player. The CENTER key still sends `remote-center`. `hold: 'upright'` is the default. Phones older than kit 0.13.3 ignore the field and keep their cues.

A game that needs a second thumb sets `stick: true` with `stickHand: 'other'`: the stick is then for the hand that supports the far end of a phone held sideways like a gun. It sits in the very corner of that end, as large as a controller's stick (a well of 150 pixels at full size) and drawn as one, apart from the keys, which are laid out as without a stick. Nothing else comes within 40 pixels of its well: the status screens and the small keys move over and narrow to make room, to 200 pixels at the least. A touch anywhere in its corner takes it. The player moves with one thumb and aims and fires with the other hand. Held upright it is in the top corner too (top left for a right hand), as large: the four small keys stand two by two beside it, 40 pixels clear, and the status screen keeps its whole width 40 pixels under it, then the aim glass, then the keys' deck low by the hand. On a screen too small for it (sideways the keys would fall under 44 pixels or the well under 100; upright there is no room for a 100-pixel well and two 52-pixel keys), the stick stays on the keys' deck. A player's saved Remote settings (one or two keys, stick on or off) do not apply to such a view: it is shown as the game names it. `stickHand: 'same'` is the default. Phones older than kit 0.15.3 ignore the field and show the stick on the deck. [Run and Gun Demo](run-and-gun-demo.md) is built on it.

When the game is gone while its phone is still in the room (the game's page was closed or reloaded), the Remote's VIEW key turns red, reads DISCONNECT and leaves the room, as SELECT does on the other controllers, and the status LCD reads `GAME NOT RESPONDING` and `DISCONNECT TO LEAVE`. It is VIEW again when the game comes back. When the game has closed its room, the LCD reads `GAME CLOSED` instead. A press keeps the meaning it began with: one that began as VIEW never leaves the room. CENTER stays CENTER and still centres.

Automatic heading correction is off unless the view requests it. After a ready return it requires tilt ≤10°, a lit lamp, acceleration below 0.065 g, gyro below 0.8°/s, and a heading stable within 0.5° for 600 ms. The stricter gyro gate prevents a deliberate slow turn from looking like a rest. Correction moves the heading reference at most 20°/s and stops once the error is under 0.05°. Another stroke (≥15°/s) or tilt out of ready (≥18°) arms the next correction. Gaps over 250 ms restart the hold. Aiming outside the lit region and moving holds never trigger correction. The lamp and correction use the same centred state.

A camera-less phone cannot distinguish every arbitrarily slow intentional movement from sensor creep. Synthetic turn, held-aim and long-rally checks constrain this implementation; real recorded sensor sequences remain a separate device validation task. The existing gesture and hand filters are unchanged.
