# Controller+ for GameMaker

Phones become gamepads for a GameMaker game. This folder has a working extension for **Desktop
(macOS, Windows, Linux) and HTML5** with one GML API, and **Phone Dots**, a small game that uses it.

- Players are phones. Each has a **stable player ID** and a seat slot that survives reconnects.
- `host.move(id)`, `host.aim(id)`, `host.held(id, CP_SOUTH)`, and `host.presses(id, CP_SOUTH)`, which counts every tap since the last Step, even one shorter than a frame.
- A player who leaves reads as neutral at once. If they come back they get the same seat. A button held across a reconnect does not count as a new press.
- Sound cues, rumble, phone views and a QR invitation go through the host.
- The host token stays in the game process. It is never in an event, an error or a log.

## Run Phone Dots

You need Node 22 or newer and the SDK's dependencies (`npm install` in the SDK root, done by whoever set up the checkout).

1. Build the Desktop library and stage the project (macOS and Linux; Windows is a CMake build in `native/`):
   ```sh
   integrations/gamemaker/tools/stage.sh /tmp/phone-dots-gm "$(integrations/gamemaker/tools/build.sh /tmp/phone-dots-gm)"
   ```
2. Open `/tmp/phone-dots-gm/PhoneDots/PhoneDots.yyp` in GameMaker 2024.14 or newer.
3. **Desktop.** Export the game, then let the launcher start the host and the game together:
   ```sh
   node integrations/gamemaker/tools/launch.mjs -- /path/to/exported/PhoneDots
   ```
   The game gets `CONTROLLER_PLUS_ENDPOINT`, `_ROOM`, `_HOST_TOKEN` and `_ORIGIN` in its own environment. It shows a QR code (served at `/qr.png`); the join link is also printed. The launcher stops the game and the host together.
4. **HTML5.** Export with the HTML5 target, then:
   ```sh
   node integrations/gamemaker/tools/launch.mjs --html5 /path/to/exported/html5-folder
   ```
   Open `http://127.0.0.1:49085/play` on the same computer, with a browser window at least 1366 pixels wide (the room is a fixed 1366 x 768 canvas and the sample does not set GameMaker's HTML5 scaling option, so the QR code is cut off in a narrower window; in your own game, choose a scaling mode under Game Options > HTML5). It redirects to `/game/<one-use code>/index.html`. The launcher serves that page once with the credentials written into it; the extension reads and deletes them. No credential is ever in an address, so none reaches history or a browser message that quotes the page address. Reloading the page needs a new visit to `/play`. `/play` answers only that exact address on this computer, not other hosts or other sites. A page you host yourself can still pass the credentials in the address fragment; the extension removes it after the first read.

Phones on the same network need `PUBLIC_ORIGIN=http://<this computer's address>:49085` so the QR code points at an address they can reach. Set `PORT` to change the port. The Desktop library speaks `ws://` only (it has no TLS stack and refuses `wss://` with a clear error), so keep the game and the host on the same computer. The HTML5 route can use `wss://`, where the browser verifies the certificate chain and host name.

## Use it in your own game

Copy these from `PhoneDots/` into your project: the `ControllerPlus` extension (and the Desktop library next to it), the `ControllerPlusAPI` script and the `options/extensions/ControllerPlus.json` file. Or in the IDE, use **Tools > Import Local Package** with `ControllerPlus.yymps`, which `tools/package.sh` builds (see Package below). It holds only the `ControllerPlus` extension (with the Desktop library, the HTML5 file and `LICENSE.md`) and the `ControllerPlusAPI` script, not the Phone Dots room or object. Then:

```gml
// Create
host = cp_connect_from_environment();
if (!is_undefined(host)) {
    host.on_join    = function(player) { /* player.id, player.name, player.slot */ };
    host.on_removed = function(player) { /* free the seat */ };
}
// Step
host.update();
var stick = host.move(player_id);                 // {x, y}, -1 to 1
if (host.presses(player_id, CP_SOUTH) > 0) { host.cue(player_id, "game.hit"); host.rumble(player_id, 0.4, 0.2, 100); }
// Clean Up
host.close();
```

Callbacks (all optional): `on_ready`, `on_join`, `on_leave`, `on_resumed`, `on_removed`, `on_disconnected`, `on_invitation`, `on_event`, `on_feedback`, `on_error`. Look up players only by `player.id`; the slot is for layout, not identity. Other methods: `players()`, `player(id)`, `value`, `held`, `releases`, `released`, `stop_feedback`, `set_view`, `patch_surface`, `instruments`, `publish`, `remove`, `supports`, `status`. Button constants are `CP_SOUTH` ... `CP_RIGHT` (`CP_LEFT` is 14, `CP_RIGHT` is 15). Show the invitation with `sprite_add` of `<origin>/qr.png` (HTML5) or `http_get_file` (Desktop), as Phone Dots does.

## How it works

The Desktop library (`native/controller_plus_gm.c`, plain C99, no dependencies) owns the WebSocket to the host, the roster, held input and press counts. GML sees a small `double` and `string` ABI listed once in `extension/functions.json`; `tools/generate-extension.mjs` writes the extension descriptor from it. The HTML5 file (`controller_plus_gm.js`) has the same functions on the browser WebSocket. Both follow the wire in `docs/protocol.md`. Peer-to-peer is not implemented in this extension; it uses the host WebSocket only. On Desktop the host connection is `ws://` to the same computer.

## Tests

```sh
GAMEMAKER_TEST_TMP=/tmp/gm-test node --test --test-concurrency=1 integrations/gamemaker/tests/*.test.mjs
```

These run a real `ControllerHost` with two real `Session` phones against the built library (through a separate driver process) and against the HTML5 file, plus host frames that a normal host never sends (recovered holds, oversize and malformed frames, fatal errors). Phone Dots was also compiled and run in GameMaker's Test VM with two phones (see the QA report). `tests/html5-export-browser.mjs` (not in the glob above; needs Chrome and a real HTML5 export: `GM_HTML5=/path/to/export node integrations/gamemaker/tests/html5-export-browser.mjs`) starts the launcher, opens `/play` in an empty temporary Chrome profile, checks the QR on the game canvas decodes to the player link, joins two Session phones, presses South on one at a time and checks exactly one cue and one rumble reach that phone only, and scans the console, log, network, history and launcher output for credentials. Result on the final real export (GameMaker's licensed Igor compiler, runtime 2024.14.4.268, HTML5 folder built from this extension source): all checks passed: `/play` redirected to a one-use page with no fragment in history, the page's credentials were deleted by the extension, the QR decoded to the player link, each South press gave exactly one cue and one rumble to its own phone only, `/play` refused a `localhost` host name, and 105 console, log, network, history and launcher records held no credential. An earlier export, made before the one-use page, showed Chrome's own console warning quoting the page address with the fragment (and so the host token); that is why the launcher no longer uses a fragment. Headless Chrome only: no audio or haptic output was heard or felt, and no phone scanned the QR code. YYC, Windows and Linux exports are not covered.

## Package

`tools/package.sh <folder>` builds the Desktop library for this machine, stages the project (with `LICENSE.md` inside the extension folder and without build-output ignore files) and writes `<folder>/ControllerPlus-GameMaker.zip`.

If GameMaker's own ProjectTool is installed it also exports `<folder>/ControllerPlus.yymps`, the Local Package for **Tools > Import Local Package**. The script looks for it in `~/Applications/GameMaker.app` and `/Applications/GameMaker.app`; set `PROJECT_TOOL=/path/to/ProjectTool` to use another. Without it, only the zip is made. The export is the same as running:

```sh
ProjectTool EXPORT SOURCE=<folder>/stage/PhoneDots/PhoneDots.yyp DESTINATION=<folder>/ControllerPlus.yymps \
  PACKAGETYPE=Package PACKAGEID=plus.controller.gamepad PACKAGENAME=ControllerPlus PACKAGEVERSION=0.1.0 \
  'PUBLISHERNAME=All Blue LLC' 'INCLUDERESOURCES=ControllerPlus,ControllerPlusAPI' INCLUDEPREFABS=False
```

ProjectTool sometimes crashes while loading (a .NET access violation); the script retries up to four times. The package contains `yymanifest.xml`, `metadata.json`, a small `.yyp`, the extension (`ControllerPlus.yy`, `controller_plus_gm.js`, the Desktop library, `LICENSE.md`) and the `ControllerPlusAPI` script. It is unsigned (signing needs a Marketplace certificate), so ProjectTool's `SIGNING VALIDATE` reports no valid signature. The Desktop library inside is for the machine that built it; rebuild on yours with `tools/package.sh`.

License: Controller+ SDK Integration License 0.1, in the included `LICENSE.md`. It permits using and modifying the SDK in games, including commercial games, under the terms stated there.
