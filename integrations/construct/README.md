# Controller+ phones for Construct 3

Use phones as game controllers in a Construct 3 game. Players scan a QR code and their phone becomes a gamepad.
You get each player's buttons and sticks as ordinary event-sheet conditions and expressions, and you can send
a private screen, a sound or a buzz back to one phone.

* Construct 3 add-on SDK v2, a plugin. Works in the main thread and in worker mode (`supports-worker-mode`).
* Players are identified by a stable ID (`p1`, `p2`, ...). A phone that reconnects is the same player and gets
  its seat back.
* When a phone disconnects, its buttons and sticks read neutral. If the phone reconnects with a button still
  held, the game gets no new "pressed" event.
* The host token stays on your computer. It is never in the project, the page, or a phone.

## What you need

* Node 22 or newer, for the build and the local host.
* A checkout of this SDK repository with its dependencies installed (`npm ci` in the repository root).
* Construct 3 r401 or newer (the add-on is tested with r506.4).

## Build the add-on

```sh
node integrations/construct/scripts/build.mjs --out /tmp/controller-plus-construct
```

This writes `controller-plus-phones-<version>.c3addon` into that folder. The build needs no network. The same
sources always give the same bytes. The add-on includes the SDK modules it needs and a QR encoder, so it does not
import anything from outside itself.

## Install in Construct

1. Open Construct. Choose **Menu, View, Addon manager** and then **Install new addon...**.
2. Pick the `.c3addon` file, read the dialog and choose **Install**.
3. Restart Construct (reload the browser tab in the web editor).
4. Add the object: in the Project bar right-click **Object types**, **Add new object type**, **Controller+ phones**.

Only install add-ons from sources you trust, as the editor says.

## Run a game with real phones

1. Start the host that serves the phone page and the room:

   ```sh
   CONSTRUCT_ORIGINS=http://localhost:50000 node integrations/construct/sample/host.mjs
   ```

   Set `CONSTRUCT_ORIGINS` to the origin your preview page runs on (scheme, name and port, no path). The host
   answers the credentials request only from this computer and only to the origins you list. It listens on
   `127.0.0.1:49070` unless you set `PORT`.
2. In the game, run the action **Open local room from credentials address** with
   `http://127.0.0.1:49070/host-credentials`. The add-on fetches the room code and host token at run time.
3. Run **Show QR overlay**. Phones scan it and join. Or open `http://127.0.0.1:49070/` and scan that page.
4. For phones on your Wi-Fi, start the host with `BIND=0.0.0.0` and `PUBLIC_ORIGIN=http://<this computer's address>:49070`.
   Plain HTTP on a LAN supports pairing and touch. Over the internet, use HTTPS and WSS only, and keep normal
   certificate and host-name checks on. Do not turn them off.

The sample game is a real Construct project, described in [EVENT-SHEET.md](EVENT-SHEET.md), with build, open and export
steps in [sample/README.md](sample/README.md).

There is also a hosted route (**Open hosted room**), which needs the Controller+ service rather than your own
host. The tests in this repository cover the local route only.

## Conditions, actions and expressions

* Room: On room ready, On error, On connection lost, On connection restored, On invitation changed, On room closed,
  Room is open. Actions Open hosted room, Open local room, Open local room from credentials address, Close room,
  Show QR overlay, Hide QR overlay. The overlay follows the room: a new room or invitation shows its new code, and closing
  the room takes it away.
* Players: On player joined, resumed, left, removed; Player is connected; Remove player.
* Input: On action pressed or released (game actions such as primary), On button pressed or released, Button is
  held, On player event. Expressions Button, Axis, MoveX, MoveY, AimX, AimY, ButtonIndex, CurrentPlayer,
  CurrentButton, CurrentAction, CurrentEvent, CurrentTarget.
* Private views and feedback: Show gamepad, Show private message, Show private choices, Play sound cue,
  Rumble, Stop sound and rumble.
* QR: Status, JoinURL, JoinCode, QRDataURL, QRSVG, QRSize, QRModule, for drawing your own code.

Every text is in `addon/lang/en-US.json`. It and `aces.json` are generated from `scripts/aces-spec.mjs`
(`node integrations/construct/scripts/gen-aces.mjs`); a test fails if they drift apart.

## Main thread and worker mode

The runtime script does the room and player work and runs in either context. It uses only `fetch` and
`WebSocket`, which both exist in a worker; the credentials request sends no cookies and no referrer. The one
script that touches the page is `c3runtime/domSide.js`, on the main thread through Construct's DOM messaging.
It draws the QR overlay and tells the runtime when the page is closing, so the room is ended even though a
worker gets no `pagehide` of its own. Nothing depends on a `window` global in worker mode.

## Why the runtime is one file

Construct's export copies only the add-on's standard runtime files (`main`, `plugin`, `type`, `instance`, `conditions`,
`actions`, `expressions`, `domSide`). Any other file the runtime imports is not in an exported game and fails to load
(the first export of the sample showed this). So the build bundles the SDK modules, the bridge and the QR encoder into
`c3runtime/instance.js`, with the license and third-party notices in its header comment. The unbundled tree stays in
`<out>/modules` for the unit tests.

## Tests

```sh
export CONSTRUCT_ADDON_SDK=<a checkout of Scirra's construct-addon-sdk>
export CONSTRUCT_EXPORT_DIR=<an unzipped Construct Web (HTML5) export of the sample>   # optional
node --test --test-concurrency=1 integrations/construct/tests/*.test.mjs
```

The tests build the add-on, validate it against Scirra's JSON schemas, check the sample project against `aces.json`, and
run the add-on against a real Node `ControllerHost` with two phones. `chrome.test.mjs` loads the built runtime in headless
Chrome, once in the page and once in a Web Worker. `export.test.mjs` runs a real Construct export of the sample game
in headless Chrome with two real phone pages. Without `CONSTRUCT_ADDON_SDK` two checks are skipped; without
`CONSTRUCT_EXPORT_DIR` or Chrome the export test or the browser tests are skipped.

What is and is not verified is in the QA report that came with this change. Short version: the add-on and the sample project
load in the real Construct editor (r506.4), the editor exports the project as a Web (HTML5) game that runs here against a
real host with two phones, and the editor's Preview button, hardware phones and the hosted route have not been run.

## License

The add-on and the sample are under the [Controller+ SDK Integration License 0.1](LICENSE.md), which allows commercial
integration. Packaging: the `.c3addon` contains `c3runtime/sdk/LICENSE.md` and `THIRD-PARTY.md`; an exported game contains the
same notices in the header of `instance.js`, because that is the only add-on file an export includes. The qrcode and dijkstrajs
packages bundled for the QR code are MIT licensed (notices included). Nothing here claims that Scirra or any store has
approved the add-on.
