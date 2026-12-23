# Racket Demo

The start takes two steps, and the court says which one you are on. **Step 1 of 2: tap MOTION on your phone.** Your phone becomes the racket, so the ball machine waits and there are no balls yet. **Step 2 of 2: hold the racket straight**: top up, screen to you, facing the TV. A bar fills as the phone comes within 12 degrees of upright and facing the TV; the phone shows the same words and the percentage. When the bar is full the phone shows **CENTERED**, and a **Ball coming** countdown of 1.6 seconds names the side (“Meet it on your right”). The first ball after that, or after **CENTER**, is a slow one (1.9 seconds from the machine instead of 1.52) aimed at your forehand. Turn the phone to aim at a target on the wall, then swing for power. The dot on the wall shows your aim.

![Four moments of the start, phone and shared screen side by side: Tap MOTION, a bar filling at 42 percent straight, the countdown to a ball on the right, and the first return on the lit target](images/racket-start.webp)

From top left: tap **MOTION**, straighten the racket until the bar is full, wait for the ball on your right, then block it. This one lands on the lit target for 5 points.

![A racket facing targets on a practice court](images/racket-demo.webp)

[Play Racket Demo](https://controller.plus/play#game=racket-demo)

**Playing without motion:** drag the aim glass on the phone, or use the stick, and press **SWING**. The first press starts the ball machine.

The racket helps you meet the ball, but only on the side your racket is on. Balls alternate between your forehand and your backhand, about 0.86 metres apart. Move the racket to the ball's side; if it is still on the other side when the ball arrives, the ball goes past and the court says **Missed: the ball came on your left** (or right), and the phone shows **WRONG SIDE**. Your return flies over the net to the wall, then comes back in one arc to the other side of your body. Hold the phone still in the ball’s way for a soft **Block**, or swing as the thin ring closes. A swing uses the aim you held before it; its direction does not steer the shot. Tip back for a lob or forward for a lower shot. The game learns your resting lean, so you do not have to hold the phone exactly upright during play.

Each wall hit adds one to **RALLY**. **BEST** keeps the longest rally. A plain wall hit scores 1, a target scores 3 and the lit target scores 5. The middle of a target doubles its points. Hitting the lit target lights another one. Lit targets hit in a row build a chain that multiplies them: 5, 10, 15, then 20 points from the fourth on. Any other spot on the wall keeps the rally but ends the chain, and a fault or a miss ends both. So each shot is a choice: chase the light wherever it moved for the multiplier, or take the safe middle target. Once a chain is going, the lit target shows what it is worth. There is no time limit or winning score.

Ordinary shots clear the net and reach the wall. A face held too far sideways sends the ball **Wide**; too far down sends it **Into the net**; too far up sends it **Over the wall**. A ball that passes you is **Missed**. Each ends the rally. **Feed** starts a new rally at zero while keeping your score and best.

**SWING** works with motion on or off. With motion off, drag the glass or use the stick to aim, then tap **SWING**. Gamepad: left stick or D-pad aims, A swings, B feeds, X centres and START pauses. Keyboard: arrows aim, Space swings, Shift feeds, X centres and Enter pauses. Keys and sticks need a swing; they do not block automatically. **MENU** opens settings. Choose Hand → Left for left-handed play.

Only the racket is drawn; its grip, strings and shadow stay inside the court. The camera looks over it toward the wall. One thin meeting ring appears in the last 0.7 seconds. The lit target glows, a hit flashes, and points appear at the wall. Sound and rumble mark contact. A small centre reminder appears after a still, upright, off-centre hold lasting 2.5 seconds.

## Run locally

```sh
PORT=49220 node examples/games/racket-host.mjs
```

Open [the local court](http://127.0.0.1:49220/). The preview binds to loopback, uses no account and prints a browser-controller join link. Ports 49200–49299 are accepted. A real phone needs a reachable host and the [local HTTPS setup](local-setup.md) for browser motion permission.

## Embed it

```js
import {GAMES, createGame} from '@controller-plus/sdk/games';
const {state} = createGame('racket-demo', [{id: playerId, name: 'Player'}], 117);
const demo = GAMES['racket-demo'];
const binding = demo.connect(host, state, {autoStart: false});
binding.tick(1 / 30); // seconds
// Draw on every animation frame, using the newest state:
demo.render(ctx, state.public, {time: performance.now() / 1000});
// On leaving:
binding.close();
demo.disposeRenderer(ctx.canvas);
```

The racket and ball carry on from the newest state for up to 50 milliseconds between updates. The WebGL court draws at no more than 1920 pixels wide, then scales to the shared canvas. `gameplayOnly: true` omits text and draws the supplied pose without carrying it forward.

`RacketGameState` and `RacketPublicState` describe the wall-rally fields. `aimPoint` is `[x, height]` on the wall. `aimTarget` is the target index, or −1. `aimFault` is `NET`, `WIDE`, `LONG` or null. `score`, `rally`, `best`, `streak` (lit targets in a row), `bestChain` and `lit` track progress. `wallHit` gives the last hit’s position, target, points, whether it hit the middle or the lit target, its `chain` multiplier and `broken` (the chain it ended, or 0). `outcome` gives the fault or `MISS`, its time, the ended rally length and the ended `chain`. State and input latches survive JSON restoration.

The Remote view carries `autoCentre: true`. Before readiness it also carries `centre: {prompt: 'Top up, screen to you. Face the TV.'}` while the racket is being straightened (step 2). The prompt clears once ready. See [the shared centre definition](remote.md#the-ready-pose). CENTER preserves tilt and resets the measured stroke. Reconnect and mode changes clear timestamped pose history. The motion format and hand estimator are unchanged.

## Shot rules

- Twenty degrees of turn reaches a side target. Targets pull nearby aim toward themselves; the lit target pulls from farther away.
- Resting lean is learned while the phone is calm, limited to 35 degrees. Ten degrees above or below that rest counts as level. The `lift` helper removes that allowance before checking the `AIM` limits: sideways past 60 degrees, down past −38 degrees or up past 48 degrees.
- A calm aim is saved below 1.2 radians per second and within 45 degrees of facing the wall. During a swing, it stands for 1.5 seconds. A pending measured stroke keeps the aim it started with through contact.
- Timing tightens the small spread around the aim; raw power widens it. Power shortens flight time. The shot gets enough height to clear the 1.05-unit net by at least 0.3 scene units.
- Side rule (motion only): the across-court gap between your own racket head, before any help, and where the ball arrives decides whether help is allowed. Up to 0.4 metres the game closes the gap; from 0.4 to 0.6 metres the help fades; past 0.6 metres there is no contact at all, not even a weak one, and a ball that arrives with the racket that far away has passed for good. `SIDE` and `sideGap` in `racket-assist.mjs` hold the numbers. A racket at the forehand meeting spot is 0.87 metres from a backhand ball, so it misses; a racket held in the middle is within 0.6 metres of both. In the ten-minute season, a fixed backhand swing aimed at the right target misses 16 backhands that come wider than usual (about 0.62 to 0.66 metres away); every other player misses none. Keys, sticks and touch aiming keep the full help.
- Position help reaches 0.9 metres from the estimated racket head and fades over another 0.45 metres, within the side rule. Orientation stays the player’s. SWING accepts a press from 650 milliseconds before arrival through 200 milliseconds after it. Motion starts or peaks from 250 milliseconds before through 200 milliseconds after arrival can connect.
- A still phone in reach blocks after the motion grace period. Wall returns cross the net without a floor bounce and arrive within reach on the other side.

## Repeatable checks

```sh
node testing/racket-season.mjs
node --test tests/racket-wall.test.mjs tests/racket-hand.test.mjs tests/racket-assist.test.mjs
RACKET_FRAME_OUTPUT=/path/to/evidence \
  node --test tests/racket-frames-browser.test.mjs
```

The season plays ten simulated minutes each with keys chasing the lit target, a held phone, and natural swing fixtures aimed left, centre and right. It reports contacts, wall hits, targets, lit targets, bullseyes, faults and rally lengths. `testing/racket-play.mjs` remains an entry point for the same players.

The swing fixtures model a moving forearm and reuse the existing sensor calculations. They are synthetic, not recordings from a person. The browser check sends sensor events through a real browser controller, measures the drawn racket between 30-per-second state updates, records frame script time and captures ten rally and fault pictures. Physical sensor noise, grip comfort, vibration and sound still need a real phone.
