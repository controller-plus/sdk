# Test with simulated phones

Use an installed Chrome and the SDK's Node driver. It sends real touch input to the browser controller. It uses no Puppeteer, Playwright or browser downloads.

Run the complete local example from the unpacked SDK archive (a source checkout needs `npm ci` first):

```sh
node --test examples/testing/private-choice.test.mjs
```

The [game](../examples/testing/game.mjs) uses `ControllerHost`. The [test](../examples/testing/private-choice.test.mjs) opens two phones, taps their canvas keys, checks private receipts and feedback, rotates a phone, resumes a seat and checks held input. It closes Chrome and the host even if an assertion fails.

## Contents

- [Page API v1](#page-api-v1)
- [Node driver](#node-driver)
- [Test protocol extensions](#test-protocol-extensions)
- [Complete local test](#complete-local-test)
- [Test a browser game](#test-a-browser-game)
- [Cleanup and CI](#cleanup-and-ci)
- [Remote motion and status checks](#remote-motion-and-status-checks)

## Page API v1

Add `?test` before the join link's `#` fragment. The controller exposes one read-only object, `window.controllerPlusTest`. Normal pages expose no test object. The page removes the invitation from its address after joining; the object stays available until navigation.


| Member | Result |
| --- | --- |
| `version` | `1`. Check this before using the API. |
| `ready({ timeoutMs = 10000 } = {})` | A promise for `{ playerId, room, viewKind }` after seating and receiving a view. Rejects with the error shown on the page. A timeout also rejects. |
| `controls()` | All current touch controls. Each has `id`, `kind`, `label`, `rect` and `center`. Disabled controls also have `disabled: true`. Entry and options screens return no game controls. |
| `snapshot()` | `{ version, connected, playerId, room, viewKind, mode, rotation, view, state, error, output }`. `state` is the last public game state. `view` is this phone's private view. |
| `feedback()` | Up to 1,000 received feedback frames, oldest first. Each entry has `sequence`, `receivedAt` (Unix milliseconds), `id`, `frame`, `result` and `output`. |
| `disconnect()`, `reconnect()` | Drop this session's socket and hold back automatic reconnect, then resume it. Both return promises. The document, storage and touches stay in place. |
| `setSetting(id, value)` | Runs the existing MENU setting handler. Checkbox settings take booleans; select settings take an existing option value. Returns a promise after layout. |
| `orientation({ alpha = 0, beta, gamma })` | Dispatches one synthetic DOM `deviceorientation` sample, in degrees. Enable tilt first. This tests the browser listeners, not physical sensors or permission prompts. |


`rect` is `[left, top, width, height]`. `center` is `[x, y]`. Both use viewport CSS pixels, including element offsets and portrait rotation. Do not multiply by device pixel ratio. Sticks include `drag.x` and `drag.y`: viewport displacement vectors for a unit axis movement. Wheels include an `arc` for drag steering. Throttle and pedals include `track: { min, max, start, end }`: viewport points for the minimum and maximum held values. The hit rectangle can be larger than this track. Use `slide()` to set a value rather than computing it from `rect`.

These are the built-in control IDs. Availability depends on the mode, layout and tilt setting; inspect `controls()` for the current inventory.


| Controls | Stable IDs |
| --- | --- |
| Face buttons | `face.south`, `face.east`, `face.west`, `face.north` |
| D-pad | `dpad.up`, `dpad.down`, `dpad.left`, `dpad.right` |
| Shoulders and triggers | `shoulder.left`, `shoulder.right`, `trigger.left`, `trigger.right` |
| Sticks | `stick.left`, `stick.right` |
| Stick presses (full gamepad layout) | `stick.left.press`, `stick.right.press` |
| Select and Start | `menu.select`, `menu.start` |
| MENU | `options` |
| Remote extras | `remote.aim`, `calibrate` (CENTER), `tilt` (MOTION), plus A/B and an optional `stick.left` |
| Wheel/flight extras | `wheel` (wheel), `throttle` (flight), `calibrate` (CENTER/LEVEL) |


Wheel and Flight enable tilt automatically if the browser requires no permission. For a browser that prompts, use `await phone.tap('wheel')` to tap the wheel or `await phone.tap('stick.left')` to tap the dial. Any first touch on this controller can request permission on release. Use `await phone.setSetting('tilt', false)` before testing drag with sensors active.

Wheel and Flight also have the D-pad, the four face buttons, `shoulder.left` and `shoulder.right`. With a [`cockpit`](input-api.md#big-buttons-beside-the-pedals) they have only its buttons. While a [`menu`](input-api.md#a-menu-on-the-phone) is open, the controls are the D-pad, `face.south` (the check), `face.east` (the back arrow), `menu.start` and `options`. Wheel pedals use `trigger.left` for brake and `trigger.right` for gas. The flight stick uses `stick.left`; FIRE uses `face.south`; `trigger.left` is the brake below the throttle's zero. Face IDs keep the same meaning when their printed letters change. To click L3 or R3, tap the stick center. Tap and then press again within 300 ms to hold the click while moving. The test driver performs that gesture for stick-press targets. A resting thumb alone never clicks.

Custom surface keys use their declared key IDs. Give keys distinct IDs. Parts without IDs use their layout paths. Keyboard character IDs are `char:` followed by the character; control IDs are `enter:`, `delete:`, `shift:`, `page:`, `language:` and `space:` when present. Duplicate key IDs are qualified with the part path. IDs based on paths stay stable while the layout stays the same. The old `window.__drawnForTest.targets()` hook remains available for surface captures. Its coordinates now include rotation too.

The view is the view actually rendered. A host's `choices` or `waiting` view may become a `surface` through SDK compatibility selection. For control IDs you own, send an explicit surface. See [custom controllers](custom-controllers.md) and [private views](private-views.md).

Each feedback entry records the original frame and the result the page sent, such as `{ id, status: 'played' }`. `result` stays `null` if no result was sent. Stop frames and frames without IDs do not get a receipt. Use distinct request IDs when checking receipts. Logs reset on navigation. Returned observations are copies.

`output` reports `headless`, `audioAPI`, `audioState`, `soundEnabled`, `vibrationAPI` and `vibrationEnabled`. `physicalSound` and `physicalVibration` are `false` in headless Chrome. In other browsers they are `null`, meaning unverified. A `played` receipt can mean a Web Audio buffer started; it does not prove audible sound or motor movement. See [feedback](feedback.md).

## Node driver

The driver requires Node 22 or newer on macOS or Linux. It uses Chrome's DevTools pipe and starts one headless Chrome. Each phone gets a separate browser context, local storage and session storage. Seats and resume tickets cannot mix between phones.

Import it from `@controller-plus/sdk/testing`. Inside the unpacked SDK archive, `../testing/index.mjs` from `examples/` works too. The driver is [testing/index.mjs](../testing/index.mjs), with its TypeScript declarations in [testing/index.d.ts](../testing/index.d.ts).

```js
import { withControllerTest, waitFor } from '@controller-plus/sdk/testing';
```

`withControllerTest(options, async driver => { ... })` closes the driver in `finally`. Use it around the whole test. `launchControllerTest(options)` is also available when a test framework owns teardown; register `driver.close()` immediately.

Driver options are `chromePath`, `tmpRoot`, `timeoutMs` and `noSandbox`. Chrome discovery checks the explicit path, `CHROME_PATH`, `CONTROLLER_PLUS_CHROME`, then standard installed paths. `findChrome()` returns `null` if none exists. No download occurs. `tmpRoot` defaults to `CONTROLLER_PLUS_TEST_TMP` or an OS temporary directory.


| Call | Behavior |
| --- | --- |
| `driver.openPhone(joinURL, options?)` | Opens a new isolated phone and adds `?test`. Takes any join link: `host.credentials().joinURL`, or a relay room's `room.joinURL`. Call `ready()` before interacting. |
| `driver.openPhones(joinURL, count, options?)` | Opens 1–16 isolated phones in the same Chrome. |
| `driver.openPage(url, { width, height }?)` | Opens your game's page (an `http:`, `https:` or `file:` URL) at a desktop size (1280 × 720 by default) and waits for the load event of the page the tab ends on, after any HTTP redirect or a page that sends itself on with a script. An immediate `screenshot()` is safe. The page has `send()`, `evaluate()`, `waitFor()`, `screenshot()`, `errors()` and `close()`. Loading does not wait for application-specific data, a canvas scene or network idle; use `page.waitFor(expression)` for that. |
| `phone.ready()` | Waits for seating and layout. Returns the page's seat record. |
| `phone.controls()`, `snapshot()`, `feedback()` | Reads the page API. |
| `phone.features()` | Accepted extension names observed in the welcome. |
| `phone.viewResults()` | Up to 256 actual outgoing `{ id, status }` view reports observed on this phone's socket. No inferred receipt is added. |
| `phone.motion()` | Latest actual outgoing `{ tilt, receiving }` report, or null until reported on this connection. |
| `phone.surfacePatches()` | Up to 256 incoming patch objects, copied from the phone's socket. Inspect `snapshot().view` to check the renderer applied them. |
| `phone.now()` | This phone page's `performance.now()`, in milliseconds. |
| `phone.pressAt(id, at)` | Dispatch a real touch now, with `event.timeStamp` set to the supplied phone-clock milliseconds. Equivalent to `press(id, { at })`; release normally afterwards. This stamps the event; it does not wait for that time. |
| `phone.tap(id)`, `hold(id, ms)` | Touches the control's real viewport position and releases it. |
| `phone.press(id)`, `release(id?)` | Holds or releases a touch. Omit the release ID to lift all fingers. Releasing an unheld ID or an empty phone does nothing. Multiple controls can be held together; releasing one preserves the others. |
| `phone.slide(id, value)` | Sets a throttle or pedal through its value track and keeps holding it, alongside other touches. Updates an existing hold. The throttle and both pedals accept 0 to 1. The top is full. Slide to zero for a held idle pedal or use `release()` to lift that finger. Releasing the flight throttle retains its value, like the real lever, and so does the wheel's gas. Slide the gas to 0 to stop it, or set `gas` to `springs` for a pedal that goes back to zero by itself. |
| `phone.stick(x, y, id?)` | Drags a stick with real touches and keeps holding. Axes range from −1 to 1. Defaults to `stick.left`, or `wheel` in wheel mode. Wheel steering uses `x` with `y = 0`. |
| `phone.rotate('portrait' \| 'landscape')` | Lifts held fingers, swaps phone dimensions and waits for layout. |
| `phone.reload()` | Reloads the page, as a phone's browser does to a background tab. The controller takes the same seat again (it keeps the invitation and resume ticket in the tab). Returns the resumed seat. |
| `phone.disconnect()`, `reconnect()` | Interrupts the controller session without lifting fingers or navigating. Reconnect resumes the reserved seat and returns its seat record. See the held-input behavior below. |
| `phone.setSetting(id, value)` | Changes a MENU setting using its normal handler and waits for layout. Setting changes can release input or rebuild controls; set them before pressing. |
| `phone.orientation({ alpha = 0, beta, gamma })` | Sends one synthetic orientation sample through the page's sensor listeners. Alpha is `[0, 360)`, beta is `[-180, 180]`, gamma is `[-90, 90]`. Enable tilt first; this call does not grant permission or enable it. |
| `phone.control(id)` | Returns one enabled control descriptor; rejects missing, duplicate or disabled IDs. |
| `phone.evaluate(expression)` | Evaluates a JavaScript expression in the page, awaits promises and returns JSON data. Rejects page errors. Use an immediately invoked function for multiple statements. Also available on a game page. |
| `phone.send(method, params?)` | Sends a low-level Chrome DevTools command scoped to this tab; returns the command result. Also available on a game page. Raw touch commands do not update the driver's held-finger map; keep a raw gesture separate from `press`, `slide`, `stick` and `release`. |
| `phone.screenshot(path)` | Writes a PNG to the supplied path. The caller owns this capture. |
| `phone.errors()` | Returns uncaught page errors observed by DevTools. |
| `phone.close()`, `driver.close()` | Closes one context or kills Chrome and removes its temporary profile. Safe to call again. |


Phone options are `name` (default `Player`), `askName` (default false), `width`, `height` (default 390 × 844), `deviceScaleFactor` (default 1), `orientation` (default **portrait**), `mode` (`gamepad`, `wheel`, `flight`, `remote`) and `turn` (`90` or `-90`). Width and height are the phone's two edges: portrait uses the shorter edge as width; landscape uses the longer edge. `{ width: 874, height: 402 }` therefore opens at 402 × 874 unless you also set `orientation: 'landscape'`. Device scale factor changes pixel density, not the CSS dimensions or control coordinates.

Name, mode and turn seed saved preferences only when that preference is absent. They do not overwrite page edits on reload or reconnect. `askName: true` overrides the name seed and leaves the name unset, so a fresh phone shows the real Play/Skip prompt. The name uses the same `tap-player-name` preference as the join form, then the normal join handshake. Each phone has its own storage; reload and reconnect retain its name. Portrait phones rotate the controller clockwise by default. Use `turn: -90` to test the opposite portrait rotation.

To test the real name flow:

```js
const phone = await driver.openPhone(joinURL, { askName: true });
await waitFor(() => phone.evaluate("document.getElementById('name-prompt').open"));
await phone.evaluate(`(() => {
  document.getElementById('join-name').value = 'Ada';
  document.getElementById('name-form').requestSubmit();
})()`);
await phone.ready();
await phone.reload(); // keeps Ada; no initialization script restores the original seed
// On a separate fresh askName phone, test Skip with:
// await phone.evaluate("document.getElementById('name-skip').click()");
```

`slide()` maps the requested value to the actual value track. The wire carries 255 steps for pedals and 127 in each direction for sticks. Touch coordinates also have browser precision limits. Compare host values with a small tolerance (for example 0.012), rather than requiring arbitrary floating-point values to survive unchanged. Zero and full throttle reach their endpoints. Other controls remain held throughout a slide.

`disconnect()` closes the controller's own WebSocket without calling the session's deliberate-leave operation, and pauses its automatic reconnect. The host emits `leave`, neutralizes that seat's input and keeps its reservation. The phone keeps its page, storage and current control state. `reconnect()` uses the same session and resume ticket: the host emits `join` with `resumed: true`, and the phone sends its current held input again. A finger released during the gap stays released; a retained flight throttle or gas keeps its value. Both operations are safe to repeat. Wait for host observations after each call. An expired or removed reservation cannot resume. This is a controlled session interruption, not an emulation of Wi-Fi loss, packet loss or a whole-tab network outage. `reload()` lifts fingers before reloading and is a separate test.

MENU setting IDs and values are:


| Setting | Values |
| --- | --- |
| `mode` | `gamepad`, `wheel`, `flight`, `remote` |
| `hand`, `buttons`, `stick` | `left`/`right`, `one`/`two`, `off`/`on` (Remote) |
| `layout` | `auto`, `full`, `classic`, `stick`, `two` |
| `finish` | `classic`, `classic_dual`, `neon`, `indigo`, `crystal`, `afterglow` |
| `triggers` | `inner`, `stacked` |
| `stick-origin`, `stick-tick`, `trigger-drag` | `fixed` or `relative`, and `off` or `on` for the two switches |
| `gas` | `stays` or `springs`: whether the wheel's gas holds its level when it is let go |
| `wheel-turn`, `dead-zone` | Total range `60`, `90`, `135`, `180` and fraction `0`, `0.02`, `0.05`, `0.08` |
| `pitch`, `sensitivity`, `flight-trigger` | `normal` or `inverted`, full bank at `60`, `40` or `25` degrees, and `off` or `on` for mirroring throttle to R2 |
| `smoothing` | `0` to `3` in Wheel and Flight |
| `labels` | `auto`, `standard`, `classic` |
| `button-sound` | `click`, `retro`, `off` |
| `button-haptics` | `0`, `1`, `2`, `3` (strings) |
| `effects`, `game-rumble`, `game-sounds`, `tilt` | Booleans |


```js
const phone = await driver.openPhone(joinURL, { name: 'Ada', mode: 'flight' });
await phone.ready();
await phone.slide('throttle', 0.82);
await phone.press('face.south');
await phone.disconnect(); // assert host leave and neutral input
await phone.reconnect(); // assert resumed join and held throttle/FIRE
await phone.release();
await phone.setSetting('tilt', true);
await phone.orientation({ beta: 0, gamma: -90 });
await phone.tap('calibrate'); // LEVEL sets this sample as the reference
await phone.orientation({ beta: 20, gamma: -70 });
```

Synthetic orientation uses `DeviceOrientationEvent` and the controller's existing listeners. It proves that those browser listeners can produce host input; it does not establish sensor availability, physical movement, trusted events, OS permission prompts or permission denial behavior. On browsers that require a permission gesture, enabling tilt may fail and the helper rejects.

## Test protocol extensions

The driver observes WebSocket messages through Chrome DevTools for `features()`, `motion()`, `viewResults()` and `surfacePatches()`. These methods work with a custom phone using Session too. They do not require new page test hooks, do not change negotiation, and do not fabricate results. View/patch histories retain at most 256 entries for the lifetime of the TestPhone; a welcome resets its current motion observation and feature list. Returned values are copies. A new peer that has not implemented a renderer/report yet gives an empty result history or null motion.

Register host listeners before sending a view and use distinct receipt IDs. A received patch proves transport delivery; the phone snapshot and its held input prove application behavior. For example, with an existing `host`, `phone` and seat:

```js
host.setView(seat.playerId, { ...rhythmView, id: 'round-4' });
await waitFor(async () => (await phone.viewResults()).some(r => r.id === 'round-4' && r.status === 'shown'));
await phone.press('hit');
host.patchSurface(seat.playerId, { surface: rhythmView.surface.id,
  parts: { score: { text: 'Perfect' } }, keys: { hit: { badge: '100' } } });
await waitFor(async () => (await phone.surfacePatches()).length > 0);
// Also assert the saved/rendered view changed and the held input stayed down.
await phone.release('hit');
```

For a timing check, warm the host estimate with a few touches first, keep input stamps increasing, and dispatch a known time from the phone's own clock:

```js
await new Promise(resolve => setTimeout(resolve, 120));
const at = await phone.now() - 80;
await phone.pressAt('face.south', at);
// Wait for the host input event and compare its time with the calibrated game clock.
await phone.release('face.south');
```

The custom phone must pass the touch's timestamp through `session.input(state, force, { at })` for this check to include event time. Session otherwise stamps at the call. Browsers with epoch-based touch times need conversion to `performance.now()` first. `pressAt` rejects negative/nonfinite times and does not emulate network delay. Score tests should compare within a tolerance; binary stamps have one-millisecond precision. For repeatable offset/jitter checks without a browser, replay a recorded stream into the estimator, including clock jumps and resume resets; the SDK's feature tests include such a simulated capture.

The driver reads test observations and sends DevTools touch events. It never calls game event handlers or edits game state. Wait for a game observation after input; dispatch completion does not mean the host has received the packet. `waitFor(check, { timeoutMs, intervalMs, message })` polls until the check returns a truthy value.

## Complete local test

Save this as `examples/local-testing.mjs` in the unpacked SDK archive, then run `node examples/local-testing.mjs`. The server binds only to loopback. The port is 49500.

```js
import http from 'node:http';
import assert from 'node:assert/strict';
import { ControllerHost, serveControllerAssets } from '../adapters/node-host.mjs';
import { surface, column, lcd, keys } from '../src/surface.mjs';
import { withControllerTest, waitFor } from '@controller-plus/sdk/testing';

const answers = new Map(), inputs = new Map();
const server = http.createServer(async (req, res) => {
  if (await serveControllerAssets(req, res)) return;
  res.writeHead(404); res.end();
});
const host = new ControllerHost({ server, origin: 'http://127.0.0.1:49500',
  game: { id: 'local-test', name: 'Choose a route', controls: {} } });
const choiceView = answer => surface({ id: answer ? 'receipt' : 'choice', root: column([
  lcd({ size: 100, title: answer ? 'Choice received' : 'Choose a route',
    text: answer ? `You chose ${answer}` : 'Forest or river?' }),
  keys(['forest', 'river'].map(id => ({ id, label: id, event: 'choice',
    payload: { target: id }, disabled: !!answer })), { shape: 'tile', columns: 2 }),
]) });
host.setDefaultView(choiceView());
host.on('input', ({ playerId, input }) => inputs.set(playerId, input));
host.on('event', ({ playerId, event, payload }) => {
  if (event !== 'choice' || answers.has(playerId) || !host.players.get(playerId)?.socket) return;
  if (!['forest', 'river'].includes(payload.target)) return;
  answers.set(playerId, payload.target);
  host.setView(playerId, choiceView(payload.target));
  host.publish({ answered: answers.size });
  host.playFeedback(playerId, 'ui.confirm', { id: `choice-${playerId}` });
});
try {
  await new Promise((resolve, reject) => {
    server.once('error', reject); server.listen(49500, '127.0.0.1', resolve);
  });
  await withControllerTest({}, async driver => {
    const [first, second] = await driver.openPhones(host.credentials().joinURL, 2);
    const [a, b] = await Promise.all([first.ready(), second.ready()]);
    assert.notEqual(a.playerId, b.playerId);
    await first.tap('forest');
    await waitFor(() => answers.get(a.playerId) === 'forest');
    await waitFor(async () => (await first.feedback()).some(f => f.result?.id === `choice-${a.playerId}`));
    assert.equal((await second.feedback()).length, 0);
    await second.rotate('landscape');
    await second.tap('river');
    await waitFor(async () => (await second.snapshot()).state?.answered === 2);
    assert.equal((await first.reload()).playerId, a.playerId);
    await waitFor(async () => JSON.stringify((await first.snapshot()).view).includes('You chose forest'));
    host.setView(a.playerId, { kind: 'gamepad', completeControls: true });
    await waitFor(async () => (await first.controls()).some(c => c.id === 'face.south'));
    await first.press('face.south');
    try { await waitFor(() => inputs.get(a.playerId)?.buttons[0] === 1); }
    finally { await first.release('face.south'); }
    await waitFor(() => inputs.get(a.playerId)?.buttons[0] === 0);
  });
} finally {
  await host.close();
  server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
}
```

Only the answer count is public. Each receipt stays in that player's view. The host retains that view for resume. For a larger game, connect the received input to the simulation as in the [quickstart](quickstart.md).

## Test a browser game

A browser game that opens a relay room with `createRoom` needs no server in its test either: open the game's page, read the join link it shows, and open phones with that link. This test runs beside the [web-game guide's](web-games.md#a-complete-browser-game) `game.html`, which links the room from `#join`:

```js
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { withControllerTest } from '@controller-plus/sdk/testing';

await withControllerTest({}, async driver => {
  const page = await driver.openPage(pathToFileURL('game.html').href);
  await page.waitFor("document.querySelector('#join').href.includes('#v=1')");
  const joinURL = await page.evaluate("document.querySelector('#join').href");
  const [ann, ben] = await driver.openPhones(joinURL, 2);
  await Promise.all([ann.ready(), ben.ready()]);
  await page.waitFor("document.querySelectorAll('#players li').length === 2");
  await ann.stick(1, 0);                  // Ann holds right; her dot moves
  await ann.disconnect();                 // her phone drops out...
  await ann.reconnect();                  // ...and comes back to the same seat
  assert.deepEqual(await page.errors(), []);
});
```

Each run opens a real room on controller.plus. The game page ends it when the page closes; a room left by a run that was killed ends on its own within minutes ([rooms per network](sdk-relay-host.md#limits-and-reconnects)).

## Cleanup and CI

`withControllerTest` removes the temporary profile when a test returns or throws. Exit handlers also kill Chrome and remove its profile on normal process exit, uncaught exceptions, SIGINT and SIGTERM. The driver uses a POSIX process group so Chrome's subprocesses stop too. An OS kill that gives Node no cleanup time, such as SIGKILL or a machine crash, cannot run these handlers. Use an ephemeral CI workspace for that case. Captures outside the temporary profile need their own teardown.

Run one browser test worker at a time. Reuse one driver for all phones. A second driver in the same Node process is rejected until the first closes. Keep `tmpRoot` on a disk with space for Chrome. The driver opens no debugging TCP port. The complete local test uses a fixed loopback port and fails if that port is occupied.

Install Chrome in the CI image, or set `CHROME_PATH` to its installed executable. Then run:

```sh
export CONTROLLER_PLUS_TEST_TMP="$RUNNER_TEMP/controller-plus-tests"
npm test
node --test --test-concurrency=1 examples/testing/private-choice.test.mjs
```

`npm test` runs every SDK test file with `--test-concurrency=1`, then the strict TypeScript check. For a focused driver run, use `node --test --test-concurrency=1 tests/testing-*.test.mjs`. Separate CI jobs must also be scheduled sequentially if they share the same memory limit; the driver's guard applies only within one Node process.

The browser tests skip cleanly when Chrome is absent. A configured Chrome that fails to start is a failure. Use `noSandbox: true` only when a Linux container requires it. Prefer an image where Chrome can keep its sandbox.

Headless tests prove touch routing, control geometry, isolation, private delivery, public state, feedback receipts and seat resume. Synthetic orientation can also check the browser sensor-listener path. These tests do not prove vibration, audible sound, camera QR scanning, sensor permissions, real tilt, fullscreen behavior or a phone's safe area. Check those on physical devices. Sound remains muted in the driver. The tests do not grant permissions or fake hardware output.

## Remote motion and status checks

`openPhone(url, { mode: 'remote' })` keeps the controller in portrait. `phone.setSetting` accepts `hand: 'left'|'right'`, `buttons: 'one'|'two'`, `stick: 'off'|'on'` and the existing `tilt` boolean (motion in Remote). `phone.orientation({ alpha, beta, gamma })` sends synthetic orientation degrees. `phone.deviceMotion({ rotationRate: { alpha, beta, gamma }, acceleration: { x, y, z }, t? })` sends synthetic browser DeviceMotion units (deg/s and m/s²), through the actual conversion/detection listeners. Optional t stamps the DOM event in the phone's monotonic clock. It does not grant sensor permission or prove hardware behavior.

`phone.diagnostics()` returns the current code, the timed in-memory steps, the report text and whether a support email was configured. The page API stays behind `?test`. `testing/motion-vectors/vectors.json` is the language-independent algorithm fixture for native ports as well as browser tests. See its README before writing a runner.

Run focused checks with `node --test --test-concurrency=1 tests/remote.test.mjs tests/remote-host.test.mjs tests/remote-browser.test.mjs` and `npm run typecheck`. The Remote host and browser fixtures use ports 49611 and 49612; layout checks use 49641. Set `CONTROLLER_PLUS_TEST_TMP` for Chrome profiles and `CONTROLLER_PLUS_CAPTURE_DIR` to capture the phone layout and status matrix. The driver starts one headless Chrome at a time and closes it after each fixture. Screenshots of native-only codes use host-supplied notices, not simulated OS failures.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
