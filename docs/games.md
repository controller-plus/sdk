# Demo games

The SDK includes games and controller playgrounds. Each works with one player; games that need teammates add computer players or a solo puzzle. Game modules contain rules and phone views. Your host supplies the room, player roster and shared display.

| [Bumper Circuit](https://controller.plus/play#game=bumper-circuit) | [Sky Slalom](https://controller.plus/play#game=sky-slalom) | [Orbit Crew](https://controller.plus/play#game=orbit-crew) |
| --- | --- | --- |
| ![Karts taking a corner](images/bumper-circuit.webp) | ![A plane in a canyon](images/sky-slalom.webp) | ![Ships defending a reactor](images/orbit-crew.webp) |


| Game ID | Players | Phone controls |
| --- | --- | --- |
| `racket-demo` | 1 | Aim at wall targets, swing for power, and keep a rally going with motion, keys or a stick. |
| `gamepad-demo` | 1–4 | [A 3D island toy](gamepad-demo.md): each player's controller drawing lights up control by control, with a beach ball and goals. |
| `shooter-demo` | 1 | The phone is a light gun, held like a gun: three shots line it up with the screen, then shoot cans off a fence and keep them in the air. Motion, the aim glass, keys or a stick. |
| `plane-demo` | 1 | Flight or gamepad, tilt, throttle, live attitude. An endless trail of rings, named loops and rolls, fireworks; assisted, no timer or game over. |
| `car-demo` | 1 | Wheel or gamepad: tilt to steer a little car down an endless desert road, with big DRIFT and BOOST buttons, boost pads, jump ramps and nitro. Optional lane gates build a points chain; no timer, finish or result. |
| `run-and-gun-demo` | 1 | [A first-person shooter in a western town](run-and-gun-demo.md): held like a gun, the phone aims and fires while a stick under the other thumb walks; the crosshair stays in the middle and the view follows the phone. Outlaw boards flip up all round and fire if you are slow; stars to grab, tumbleweeds to shoot or step away from, more help with every shot. |
| `bumper-circuit` | 1–8 | Wheel or gamepad bumper-car race round a funfair circuit at night: rocket starts, drift boosts, apex streaks, slipstream, boost pads, CPU racers that follow a racing line and overtake, and catch-up. |
| `sky-slalom` | 1–4 | Flight or gamepad, throttle, attitude display. An air race through 24 striped rings down a red-rock canyon at noon, with small red dare rings for time off, against CPU pilots or split screen. |
| `orbit-crew` | 1–6 | Gamepad: fly, FIRE (the ship aims for you), SHIELD knocks enemy shots back, DASH. Three waves, then the mothership. |
| `midnight-table` | 1–8 | A covered role screen, then point at your suspect; the most-pointed player is out. Surface or gamepad. |
| `ink-heist` | 1–8 | Pick a word, draw it on the phone, or type guesses while letters appear. Surface or gamepad. |
| `signal-vault` | 1–6 | Private clues, a PIN-style code pad that shows which dials were right, and a shared hold. Surface or gamepad. |
| `rally-court` | 1–4 | The phone is the racket: its face aims, a swing hits; keys and gamepad too. |


## Choose and run a round

Import `GAMES`, `GAME_LIST`, `createGame` and `restoreGame` from `@controller-plus/sdk/games`, or `/sdk/examples/games/index.mjs` in a browser. `createGame(id, players, seed, options = {})` returns `{ module, state }`. Players need `id` and `name`; the function checks the game's player-count limits. `GAME_LIST` contains the definitions; `GAMES[id]` supplies the module.

With an existing direct `host` and at least one connected phone:

<!-- example: demo-game -->
```js
import { createGame } from '@controller-plus/sdk/games';
const players = host.state().room.players.filter(p => p.connected);
const { module: game, state } = createGame('bumper-circuit', players, 42);
const round = game.connect(host, state, { autoStart: false });
// From your simulation loop, with elapsed seconds:
round.tick(1 / 60);
// Read state.public for the shared screen. Keep the rest private.
// When leaving this round:
round.close();
```

Every module exposes `connect(api, state, options)`, accepting a `ControllerHost` or `RelayRoom`. The returned binding has `inputs`, `tick(dt)`, `sync()` and `close()`. It binds public input/lifecycle events, sends private views and feedback, and publishes public state. By default it owns its timer; use `autoStart: false` when your game loop calls `tick`. Close the binding before a rematch. It does not close the room or your shared renderer.

Plane Demo and Car Demo start immediately and run until the host closes them. Each draws an endless, chunked Three.js world with its own renderer: Plane Demo `plane-3d` (`examples/games/plane-scene.mjs`, over the world in `demo-world.mjs`) and Car Demo `car-3d` (`examples/games/car-scene.mjs`, over the road and physics in `car-drive.mjs`). Each exports `render(ctx, state.public, options)` for the TV's 2D canvas; the renderer composites an offscreen WebGL frame and adds live input/calibration help. See [the free roam guide](free-roam-demos.md) for local startup, controls, integration and tests.

Sky Slalom draws with `slalom-3d` (`examples/games/slalom-scene.mjs`): one view per person (full screen, two stacked or four quadrants), CPU pilots seen in the world. The next ring is yellow and black, the one after it white and red; each is tethered to the sand so its height reads at a glance. A ring the pilot is heading for draws the plane in, threading one gives a short burst of speed, the plane pulls up over rock on its own, rock is solid where it is drawn, and whoever is behind flies up to 15% faster. Missing a ring adds 3 seconds; popping a balloon takes one off (the state still calls them `drones`). Rings 3, 7, 11, 15, 19 and 23 have a small solid red ring 42 units to one side (`gate.dare`): threading it takes 2 seconds off and gives the same burst of speed, flying between the two misses both, and the ring assist draws a red ring in at less than half strength. The canyon is derived from the course (`slalom-city.mjs`), so a saved race restores the same canyon. As in Plane Demo, the phone in Flight has three large keys, BOOST beside the throttle and FIRE and STEADY under the right thumb, and the lever pulled below zero slows the plane down. A gamepad, and a phone in Gamepad mode, have a BRAKE key as well; there L and R reach BRAKE and BOOST.

Racket Demo follows the phone’s angle to aim at wall targets. Swings add power, the wall returns the ball, and each wall hit adds to the rally. See [the racket guide](racket-demo.md) for controls, local startup and integration.

Shooter Demo has the phone held like a gun (on its long edge, a thumb on the trigger key) and aimed at the screen. Three shots (the middle of the screen, its top left, its bottom right) line the aim up with that screen, a crosshair then follows the phone, and a round of cans and bottles lasts 60 seconds. It draws with `shooter-3d` (`examples/games/shooter-scene.mjs`). See [the shooter guide](shooter-demo.md) for the line-up, the rules and integration, and [Aim at the screen](remote.md#aim-at-the-screen) for the helpers it is built on.

Run and Gun Demo is a first-person shooter on Shooter Demo's gun: you walk a little western town and shoot the outlaw boards that flip up in its windows and on its roofs before they fire. Its Remote view asks for a stick under the other thumb (`stickHand: 'other'`): on a phone held sideways like a gun the stick sits in the very corner of the far end, so one thumb walks while the phone aims and the other thumb fires; the crosshair stays in the middle and the view follows the phone, turning on while it points past a side of the screen. Shot boards and cans drop stars to walk over, tumbleweeds roll in to be shot or stepped away from, and a shot counts from further off than in Shooter Demo. It draws with `run-and-gun-3d` (`examples/games/town-scene.mjs`). See [its guide](run-and-gun-demo.md).

Ink Heist, Midnight Table and Signal Vault export `lobbyView(again, {mode})` for the phones of a room that has not started. It shows the game's own controller with START and deals nothing: no role, word or code is created until you call `createGame`. With `mode: 'surface'`, START sends the `start-game` event; with `mode: 'gamepad'` or `'keyboard'` it is button 9.

Midnight Table and Ink Heist need a private screen for every person: a phone, or a host with a separate screen per player. Never draw their roles or words on a shared screen. Signal Vault supports players at the computer's keyboard or gamepads: give their roster entries `source: 'keyboard'` or `source: 'gamepad'`. The game publishes only those players' clues in `state.public.localClues`, and the shared screen prints each one beside its name; phone clues stay private.

Ink Heist and Midnight Table also accept a `modes` map keyed by player ID: `surface` or `gamepad`. Signal Vault accepts `controller: 'gamepad'` in `createGame` options, and its binding has `setMode(id, mode)`. These are demo settings. `surface` and `keyboard` in game definitions are not values for a phone's built-in `view.modes` list.

Rally Court also has its own host and 3D scene; use [the tennis guide](rally-court.md). The other shared-screen renderer is [render.mjs](../examples/games/render.mjs); [scene.mjs](../examples/games/scene.mjs) adds animation, interpolation and sound.

While your room waits for players, `createScene` lets the chosen game play itself behind its title, without a sound. Give it the title with `scene.setLobby({ gameId, title, players })`. `genre` and `description` add the small line above the title and up to three lines below it. For words that are not English, add their `language` (such as `tr` or `ar`): it decides the capitals and the reading direction. Add the join code as a picture in `qr` and as text in `room`, with `minPlayers` and `maxPlayers`, and the screen shows it large while players are missing, then in a corner as long as a seat is free. After a round, `scene.push(null)` goes back to it. `createScene(canvas, { attract: false })` shows a still picture instead, and so does a computer that asks for reduced motion.

Each definition's `help` lists what to press and what it does, for every kind of controller: `help.wheel` of Bumper Circuit starts with `['Tilt', 'Steer']` and `['GAS', 'Drive']`. [controller.plus/play](https://controller.plus/play) prints that list beside the game.

`JSON.stringify(state)` omits the random function but retains its state in `rngBox`. Pass the parsed state to `restoreGame(id, savedState)` to rebuild that function. Save the whole state privately; only `state.public` belongs in broadcasts. Persistence and room credentials remain your host's responsibility.

## Let the game select its controller

| [Ink Heist](https://controller.plus/play#game=ink-heist) | [Signal Vault](https://controller.plus/play#game=signal-vault) | [Midnight Table](https://controller.plus/play#game=midnight-table) |
| --- | --- | --- |
| ![A drawing of a key](images/ink-heist.webp) | ![A combination lock](images/signal-vault.webp) | ![Four players around a table](images/midnight-table.webp) |
| ![The artist’s canvas](assets/surfaces/artist-720.webp) | ![The player’s dials and code entry](assets/surfaces/vault.webp) | ![Private role and voting controls](assets/surfaces/vampire.webp) |

Car Demo and Bumper Circuit send `modes: ['wheel', 'gamepad']`; Plane Demo and Sky Slalom send `['flight', 'gamepad']`. Orbit Crew sends `['gamepad']`, and Rally Court sends `['remote', 'gamepad']`. Their wheel and flight controls have [big buttons](input-api.md#big-buttons-beside-the-pedals) for what the game uses, and START opens [a menu on the phone](input-api.md#a-menu-on-the-phone). On a new title/mode list, the browser selects its first supported mode. A player's MENU choice then stays selected while it remains supported by that same title/list. Keep both stable during readout updates.

Changing mode does not grant motion permission. Touch steering, aiming and buttons remain available when motion is off or denied. See [input mappings](input-api.md#gamepad-wheel-flight-and-remote) and [Remote](remote.md).

## Keep a player's place

Bindings preserve a disconnected player's progress and release its input. Use `disconnect` to pause and `removed` for final departure. RelayRoom also reserves unplugged local gamepads for five minutes; returning in the same browser slot resumes that seat.

Orbit Crew is a co-op defence for one to six players, with CPU crewmates on request (`bot: true` in the roster). Groups of enemies are announced by arrows at the edge they come from. The gun locks onto enemies in front of the ship, so flying toward the danger matters; a right stick aims by hand. Gunships fire slow shots at the reactor or a nearby ship: holding SHIELD knocks a shot back into the gunship that fired it. Raised within 0.35 s of a shot arriving, it is a perfect parry: the shot goes back gold for twice the damage and the shield gains charge (near the reactor it is a reactor save). Two raised shields within 220 px link; held together for 1.2 s the link blasts drones and chargers within 210 px and hurts gunships and the mothership, then the pair rests for 4 s. Holding SHIELD for 0.4 s calls a CPU crewmate to link. Destroyed gunships may drop a green cross that repairs the reactor when a ship flies through it. A downed ship flies again beside the reactor after three seconds; only a broken reactor loses. Waves grow with the crew; a CPU crewmate guards the side away from the human players and counts for three quarters of a player. `options.waves` (1–3) shortens a round, and `options.limit` adds a time limit in seconds.

Bumper Circuit marks the apex of each of its eight bends in yellow (`racerApexes` in `render.mjs`). Crossing an apex on the inside half of the road at speed adds to a streak that stores boost; the third in a row fires it, and running wide or lifting breaks it. CPU racers earn the same streak without any words, effects or tags, and it never counts in the results. A CPU that falls behind the last person pushes harder the further back it is, through the bends as well as on the straights, and one that pulls away from the best person eases off.

Midnight Table lets each living player question one other player a day (the `ask` event, or ASK on the phone). The table sees who was questioned in `state.public.questions`; the answer goes only to the asker's covered role screen. Ink Heist gives each guesser one `lens` a round: one more letter on their own phone, 6 seconds off everyone's round, and a right guess then scores 60. Signal Vault's `scan` event (SCAN on the phone, or NEXT held for a second on its gamepad view) shows one dial's digit to the crew once per lock, for an alarm light and 10 seconds; it is refused when it would be the fifth alarm.

Bumper Circuit and Orbit Crew additionally expose `connections(state, api, inputs)`, returning an unsubscribe function, for per-player connection badges and reserved-seat behavior. See [connection quality](connection-quality.md#example-games). Your game must still decide how absence affects timers, collisions and fairness.

For a small complete host, start with [Phaser](phaser-arena.md), [Wheel race](../examples/wheel-race/README.md), [Flight](../examples/flight/README.md) or [Private quiz](../examples/private-choice/README.md). Headless checks cover software input and rendering; real sensors, grip, sound and vibration need device checks.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
