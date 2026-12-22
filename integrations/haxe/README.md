# Haxe (JavaScript target)

Haxe externs and a small game-facing API for the Controller+ JavaScript SDK. Phones are seats keyed by their stable player id. Sticks and buttons arrive as typed input. A phone that drops is released at once and takes the same seat back later.

This is for Haxe compiled to **JavaScript** (a browser page, or Node). It is not an hxcpp, HashLink or JVM binding, and none of those targets was built or tested.

Status: source only, version 0.31.1, not published to haxelib. Tested with Haxe 4.3.7 and Node 22.

## What is in it

| Piece | What it gives you |
| --- | --- |
| `controllerplus.Sdk`, `ControllerHost`, `RelayRoom`, `RelayHost`, `Session` | Externs to the real SDK. Methods, options and event names match the SDK docs. |
| `controllerplus.Room<T>` | Typed handlers: `joined`, `lost`, `removed`, `action`, `feedbackResult`, `changed`, `errors`. Output: `setView`, `publish`, `feedback`, `rumble`, `remove`, `invitation`. |
| `controllerplus.Seat<T>` | One player: `id`, `name`, `connected`, neutral `input` while away, `held(button)`, `pressed(button)`, `move()`, and your own `data`. |
| `controllerplus.ActionMap` | Names game actions (`kick`, `sprint`) and binds them to positional buttons. |
| `controllerplus.HostTransport`, `RelayTransport`, `Transport` | Your own Node host, a relay room, or a host transport you write. |
| `controllerplus.Views`, `Invitations` | Private controller views, and a log-safe description of the invitation. |

## Rules `Room` keeps for you

- A seat is the player id (`p1`, `p2`), never the display name. Your game record (`Seat.data`) survives every return.
- When a phone leaves or drops, its input is neutral immediately, unread presses are discarded and `lost` fires. The seat stays (about five minutes on the SDK host). `removed` is final.
- A press is counted once, on the edge. A held button never repeats.
- No phantom presses: a button still down when a phone returns to its seat, or restored by the host's `recovered` refresh after a stale release, does not press. It must be released first.
- Input for unknown or away seats is ignored. Custom `action` events only arrive for seats that are present. Validate the payload yourself.
- If the page's link to the relay drops, every seat is released and `Room.online` is false until it returns.
- A handler that throws is reported to `Room.errors`. With no `errors` handler, the error goes back to the SDK, which reports it.

## Install and build

Needs the Haxe compiler 4.3+ and, for the Node examples, Node 22.12 or newer. From the SDK root run `npm ci` once. Nothing is downloaded by the library or the sample builds.

Use the library from source with a class path (no haxelib install needed):

```sh
haxe -cp integrations/haxe/src -main Main -js build/game.js
```

or `-lib controllerplus` after `haxelib dev controllerplus integrations/haxe`.

### Two ways to reach the SDK

- **Node (default).** The compiled code runs `require("@controller-plus/sdk/...")`. Install the SDK package in your project (`npm install` it from your SDK archive) and Node 22.12+ loads its ES modules.
- **Browser or launcher: `-D controllerplus_global`.** The compiled code reads a global `ControllerPlusSDK`. Your page sets it first:

```html
<script type="module">
  import * as sdk from '/sdk/src/index.mjs';
  import * as relay from '/sdk/src/relay-host.mjs';
  globalThis.ControllerPlusSDK = { ...sdk, ...relay };
  document.head.append(Object.assign(document.createElement('script'), { src: 'game.js' }));
</script>
```

Serve the SDK's `src/` at `/sdk/src/` over HTTPS (the SDK's own `serveControllerAssets` does this), or copy it beside your page. Do not turn off certificate checks anywhere. Phones and browsers verify the server's certificate and host name for HTTPS and WSS.

## Quick start: a game that hosts itself on Node

```haxe
var server = Http.createServer((req, res) -> NodeHost.serveControllerAssets(req, res).then(done -> if (!done) res.end("Soccer")));
ServerTools.start(server, 49060, "127.0.0.1").then(_ -> {
  var host = new ControllerHost({server: server, origin: "http://127.0.0.1:49060",
    game: {id: "my-game", name: "My game", controls: {}}});
  var room = new Room<Player>(new HostTransport(host), {create: (id, name) -> new Player(id)});
  room.joined.add(j -> room.setView(j.seat, Views.compactPad("Play", [{button: South, label: "Kick"}])));
  room.lost.add(seat -> seat.data.pause());
  new haxe.Timer(33).run = () -> for (seat in room.seats()) {
    var m = seat.move();                       // left stick plus D-pad
    for (_ in 0...seat.pressed(South)) seat.data.kick();
  };
});
```

`host.credentials()` holds the host token. It never needs to leave this process. Show players only `room.invitation()` (the link, and `qrSVG()`).

## Sample: Soccer (move and kick)

`samples/soccer` is a small two-team game. Players move with the stick and kick with one button. The rules (`Soccer.hx`) have no controller code in them. `SoccerGame.hx` is the only glue, and it is shared by both entry points.

**With its own Node host** (this process is the server, the screen and the authority):

```sh
cd integrations/haxe/samples/soccer
haxe host.hxml -js build/soccer-host.cjs
mkdir -p node_modules/@controller-plus && ln -s ../../../../../.. node_modules/@controller-plus/sdk   # or npm install the SDK
PORT=49060 node build/soccer-host.cjs
```

The output file ends in `.cjs` because the compiled code is CommonJS, and a `package.json` with `"type": "module"` (the SDK's own) would otherwise treat `.js` as an ES module.

Open `http://127.0.0.1:49060/` on the computer. It shows the field and a QR code; the terminal shows a QR too. Scan it with a phone (or open the link) to land on the controller page, then press Play. For a phone on your network, set `BIND=0.0.0.0` and `PUBLIC_ORIGIN=http://<this computer's LAN address>:49060`; plain HTTP is fine for touch controls, while motion sensors need HTTPS. The process stops cleanly on Ctrl+C.

**In a browser page** (the page is the host; it opens a room on the Controller+ relay):

```sh
haxe web.hxml -js build/soccer-web.js
```

Serve `web/game.html` and `build/soccer-web.js` from the same HTTPS origin as the SDK's `src/` at `/sdk/src/`. Opening the page creates a room on the Controller+ service, which needs network access. That live path was **not run** in this lane: no production service was used. The same page was run against a local `ControllerHost` instead (`#local=` fragment, see `WebMain.hx`).

## Writing your own host transport

Implement `controllerplus.Transport` (about ten methods) and pass it to `new Room(...)`. The rest of the game does not change. The SDK event names are `join`, `input`, `leave`, `disconnect`, `removed`, `event`, `feedback-result`, `player-connection`, plus `offline` and `online` for a host link that drops. `input` payloads carry `recovered: true` for a restored hold. `controllerplus.Seat` depends on that flag to avoid phantom presses.

## Tests

```sh
node integrations/haxe/tests/run.mjs /absolute/scratch/dir
```

One process at a time. It compiles with the real Haxe compiler and runs:

1. Contents check (no machine paths or tokens, version matches the SDK).
2. Library type-check in both SDK modes.
3. Unit tests of the seat rules, using hand-made events (synthetic).
4. End to end on the compiled Node host with real WebSockets: simulated phones (the SDK's `Session`) join, move, kick, drop, resume and send raw protocol frames to provoke the host's stale-release and `recovered` refresh. Also a command-line run of the compiled host.
5. End to end in headless Chrome: the compiled browser page hosts the game through `RelayRoom` attached to a local `ControllerHost`, with one real browser controller page (real touches) and one simulated phone. Skipped, and reported as skipped, when Chrome is missing.

Ports 49060 to 49069 are used locally; set `CP_HAXE_PORT` and `CP_HAXE_BROWSER_PORT` to change them.

## Limits

- No peer-to-peer or hardware input was tested here. This binding adds no transport of its own: it follows the SDK's wire as the SDK implements it.
- The relay route (`RelayTransport.create`) needs the live Controller+ service and was not run.
- Sensor motion (`ControlState.motion`) is carried through `Seat.input` but this library adds no motion helpers.
- `haxelib.json` has a placeholder license field. The license is a release decision; see `LICENSE.md`.
