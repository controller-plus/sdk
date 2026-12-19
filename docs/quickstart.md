# Start a Node host

Add [Connection quality and reconnects](connection-quality.md) to your game: per-player ping, mobile-data hints, reconnecting pauses and final seat expiry.

Attach ControllerHost to your own Node server. Phones connect directly to your address, with no Controller+ relay dependency. This example serves the phone controller and a QR lobby. Each phone moves a dot on the shared screen. The bottom face button increases its counter.

## Contents

- [Install](#install)
- [Complete server](#complete-server)
- [See phone input](#see-phone-input)
- [Show the invitation](#show-the-invitation)
- [Players and reconnects](#players-and-reconnects)
- [Local host and relay room](#local-host-and-relay-room)
- [Private views and public state](#private-views-and-public-state)
- [Engines and existing games](#engines-and-existing-games)
- [Failure handling](#failure-handling)
- [Test it](#test-it)

## Install

Use Node 22 or newer. Download the SDK archive from **Developer packages** on [Downloads](https://controller.plus/downloads). It is not published to the npm registry. In a new game folder, install the archive you downloaded:

```sh
mkdir phone-game
cd phone-game
npm init -y
npm install /absolute/path/to/controller-plus-sdk.tgz
```

Replace the archive path with its actual filename. To run from the unpacked archive instead, use its `package/` folder; it already holds the packages it needs (a source checkout needs `npm ci`). The imports below work in either setup.

For a shipped browser starter, use [Phaser arena](phaser-arena.md). For a browser game using the hosted service, use [Web games](web-games.md).

## Complete server

Save this as `server.mjs` in your game folder, or in the unpacked SDK archive's folder. The default address is for a same-computer check. The next section shows the LAN command for a real phone. Touch controls work over LAN HTTP. Browser motion needs trusted HTTPS and permission; see [local HTTPS](local-setup.md#motion-on-iphone).

<!-- example: quickstart -->
```js
import http from 'node:http';
import { ControllerHost, serveControllerAssets } from '@controller-plus/sdk/node-host';
import { NEUTRAL, movement } from '@controller-plus/sdk';
const port = Number(process.env.PORT || 49510);
export const progress = new Map();
let invitation = 0;
const page = `<!doctype html><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Phone dots</title><h1>Scan to join</h1>
<img id="qr" src="/qr.svg" width="240" alt="Player QR">
<p><a id="join">Open phone controller</a></p><p id="status">Waiting for a phone…</p>
<canvas id="game" width="800" height="400" style="max-width:100%;background:#eee"></canvas>
<ul id="players"></ul><script>
const canvas = document.querySelector('#game'), ctx = canvas.getContext('2d');
let revision = -1;
async function update() {
  try {
    const data = await (await fetch('/lobby.json', { cache: 'no-store' })).json();
    document.querySelector('#join').href = data.joinURL;
    if (revision !== data.invitation) {
      revision = data.invitation; document.querySelector('#qr').src = '/qr.svg?r=' + revision;
    }
    ctx.clearRect(0, 0, 800, 400);
    document.querySelector('#players').replaceChildren(...data.players.map(p => {
      ctx.fillStyle = p.connected ? '#247a43' : '#777';
      ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, Math.PI * 2); ctx.fill();
      const li = document.createElement('li');
      li.textContent = p.name + ': ' + p.presses + (p.presses === 1 ? ' press' : ' presses') + (p.connected ? '' : ' · reconnecting');
      return li;
    }));
    document.querySelector('#status').textContent = data.players.some(p => p.connected)
      ? 'Move with the stick. Tap the bottom face button to count.' : 'Waiting for a phone…';
  } catch { document.querySelector('#status').textContent = 'Game connection lost. Retrying…'; }
  setTimeout(update, 100);
}
update();
</script>`;
export const server = http.createServer(async (req, res) => {
  try {
    if (await serveControllerAssets(req, res)) return;
    const pathname = new URL(req.url, 'http://localhost').pathname;
    res.setHeader('Cache-Control', 'no-store');
    if (pathname === '/qr.svg') {
      res.writeHead(200, { 'Content-Type': 'image/svg+xml' });
      return res.end(await host.qrSVG());
    }
    if (pathname === '/lobby.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      return res.end(JSON.stringify({ invitation, joinURL: host.credentials().joinURL,
        players: [...progress].map(([id, p]) => ({ id, name: p.name, connected: p.connected,
          x: p.x, y: p.y, presses: p.presses })) }));
    }
    if (pathname !== '/') { res.writeHead(404); return res.end('Not found'); }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' }); res.end(page);
  } catch { res.writeHead(500); res.end('Could not load the controller. Try again.'); }
});
export const host = new ControllerHost({ server,
  origin: process.env.PUBLIC_ORIGIN || `http://127.0.0.1:${port}`,
  game: { id: 'phone-dots', name: 'Phone dots', controls: { primary: 'count' } }, maxPlayers: 8,
});
host.setDefaultView({ kind: 'gamepad', title: 'Phone dots', completeControls: true });
host.on('join', ({ playerId, name }) => {
  const p = progress.get(playerId) || { x: 80 + progress.size * 70, y: 200, presses: 0 };
  Object.assign(p, { name, connected: true, input: NEUTRAL() }); progress.set(playerId, p);
});
host.on('input', ({ playerId, input, recovered }) => {
  const p = progress.get(playerId); if (!p) return;
  if (!recovered && input.buttons[0] >= 0.5 && p.input.buttons[0] < 0.5) p.presses++;
  p.input = input;
});
host.on('leave', ({ playerId }) => {
  const p = progress.get(playerId); if (p) { p.connected = false; p.input = NEUTRAL(); }
});
host.on('removed', ({ playerId }) => progress.delete(playerId));
host.on('invitation', () => invitation++);
host.on('error', error => console.error('Game handler failed:', error.message));
const timer = setInterval(() => {
  for (const p of progress.values()) {
    const [x, y] = movement(p.input);
    p.x = Math.max(15, Math.min(785, p.x + x * 9));
    p.y = Math.max(15, Math.min(385, p.y + y * 9));
  }
}, 50);
await new Promise((resolve, reject) => {
  server.once('error', reject); server.listen(port, '0.0.0.0', resolve);
});
console.log('Game and QR:', host.origin + '/');
export async function stop() {
  clearInterval(timer); await host.close(); server.closeAllConnections();
  if (server.listening) await new Promise(resolve => server.close(resolve));
}
process.once('SIGINT', stop); process.once('SIGTERM', stop);
```

A stale-input release means delivery stopped, not that the player let go. A `recovered: true` sample restores held state without counting another press; a new press requires a real release first.

## See phone input

Run the saved file:

```sh
node server.mjs
```

Open [the game and QR lobby](http://127.0.0.1:49510/) on the computer. For real phones, stop the server and replace the example IP with the computer's Wi-Fi address:

```sh
PUBLIC_ORIGIN=http://192.168.1.20:49510 node server.mjs
```

Open that LAN address on the shared display. Scan its QR with a phone's camera, enter a name and tap **Play**. Move the left stick: the dot moves. Tap the bottom face button: the counter increases. A second phone gets its own dot and counter. The **Open phone controller** link also works for a same-computer check.

The lobby sends only public game fields and the player invitation. It never sends the host token. Ctrl+C closes the host and HTTP server.

## Show the invitation

`host.credentials()` returns `room`, `joinURL`, `endpoint`, `manifest` and a separate `hostToken`. Encode **only joinURL** in the player QR. `qrSVG()` and `qrPNG()` generate it for a web page or engine texture. Removing a player rotates the join token: fetch a new QR and update the screen.

Serve `/join` and `/sdk/` through `serveControllerAssets` before your normal application router. If the game page is on another origin, include its exact origin in `allowedOrigins`. Changing Origin permission does not replace authentication. Browser join pages and sockets need compatible HTTPS/WSS security.

## Players and reconnects


| Event | When | Payload |
| --- | --- | --- |
| `join` | A phone took a seat, or came back to its kept seat (`resumed: true`). It is fully seated: `setView`, `playFeedback` and `rumble` work inside the listener. | `{ playerId, name, capabilities, app, resumed }` |
| `leave` | Input ended, including explicit removal. Keep progress until `removed`. | `{ playerId, name }` |
| `disconnect` | A reserved absence; pause this player. | `{ playerId, name, reservedUntil }` |
| `player-connection` | Changed per-player connection state, route, network or ping. | `{ playerId, connection }` |
| `removed` | The seat is gone: you called `remove(playerId)` (`reason: 'removed'`) or the phone stayed away five minutes (`reason: 'expired'`). | `{ playerId, name, reason }` |
| `invitation` | The join link changed (after a removal). Show the new QR; old links stop admitting phones. | `{ joinURL }` |


Keep score and assignment under `playerId`: a returning phone keeps its ID. Display names may repeat. A kept seat counts toward `maxPlayers`, keeps its last private view (sent again on return), and its input is released when the phone leaves and after one second without input. `host.state().room.players` lists every seat with `connected`.

`connected` and `disconnected` are older names: `connected` fires for new seats only, `disconnected` with `leave`.

The included browser controller keeps its invitation and latest resume ticket in the same tab's session storage. Refreshing the scrubbed `/join` page resumes that seat automatically while the saved room details and seat remain valid. Reopening a current invitation in that tab also uses its saved ticket. A fresh tab without that ticket takes a new seat; the old reservation still counts toward the limit. If storage was cleared, the seat expired, or the host restarted, scan the current QR. Choosing Disconnect clears the saved room and ticket.

## Local host and relay room

Use the methods for your host type. Both support `join` for new and resumed phones; preserve progress when `resumed` is true. A [local Phaser starter](phaser-arena.md) includes the shared game screen, QR lobby and two-phone test.


| Task | Local `ControllerHost` | `RelayRoom` |
| --- | --- | --- |
| Player invitation | `host.credentials().joinURL` | `room.joinURL` |
| QR SVG | `await host.qrSVG()` | `room.qrSVG` (string) |
| Private view | `host.setView(id, view)` | `room.view(id, view)` |
| Public state | `host.publish(value)` | `room.state(value)` |
| Game readouts | `host.instruments(id, patch)` | `room.instruments(id, patch)` |
| Cue with receipt ID | `host.playFeedback(id, cue, { id: requestId, volume })` | `room.feedback(id, cue, { id: requestId, volume })` |
| Rumble | `host.rumble(id, { low, high, durationMs, id: requestId })` | `room.rumble(id, { low, high, durationMs, id: requestId })` |
| Seat events | `join`, `leave`, `removed` | `join`, `leave`, `removed` |


Subscribe to each event with `host.on(name, handler)` or `room.on(name, handler)`. `ControllerHost.on` returns the host; remove a listener with `off`. `RelayRoom.on` returns an unsubscribe function. Local invitation changes emit `invitation`; see [host events](sdk-node-host.md#events).

## Private views and public state

Use `setView(playerId, view)` for private roles, controls or questions. It returns false for unknown IDs and throws for invalid/oversize views. `publish(value)` is only for public information: at most 180,000 bytes of JSON on the direct adapter. Private views remain limited to 14,000 bytes. Keep updates compact even where the larger budget is available.

The [custom controller examples](custom-controllers.md) use relay `room.view`/`room.state`. Translate them with the [method table above](#local-host-and-relay-room). For a complete local custom surface, see [Private quiz](../examples/private-choice/README.md).

## Engines and existing games

Godot, Unity, Unreal and native host clients connect with the private host token. Supply it to the authorized game process at runtime; never embed it in source, scene defaults or a player page. See [Engines](integrations.md). For an installed game without SDK code, see the [desktop recipe](recipes.md#desktop-and-steam-games).

## Failure handling

If the QR loads but the phone cannot join, check the advertised address, port, TLS and network isolation. A computer's loopback address is not reachable from another phone. The host advertises its configured WebSocket path in the QR and manifest. If all seats are reserved, remove the intended unused seat and refresh the QR.

`unauthorized`, `room_expired` and `invalid_resume` require a current invitation. `rate_limited` means the sender exceeds the ceiling; let Session pace input. `handler_error` means an unexpected failure while processing a protocol message. Game listener exceptions are isolated and reported to the host's `error` listeners, or the console. They do not become phone errors.

Close both the host and HTTP server on shutdown. Release input during connection loss. See [node-host reference](sdk-node-host.md) and [developer troubleshooting](troubleshooting.md#troubleshooting-for-developers).

## Test it

[Test with simulated phones](testing.md): open two phones in headless Chrome, tap real controls, watch feedback arrive and resume a seat.

[Phaser arena](phaser-arena.md) · [Wheel race](../examples/wheel-race/README.md) · [Flight](../examples/flight/README.md) · [Private quiz](../examples/private-choice/README.md) · [Godot local](godot.md) · [Native C](../examples/native-c/README.md) · [Local setup and iPhone HTTPS](local-setup.md)

Before release, read [Ship a game](shipping.md) for TLS, room lifetime, service outages and SDK updates.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)

For a one-hand motion controller, see [Remote](remote.md). To show support contact links in the browser controller, pass `supportEmail` to `serveControllerAssets`; see [Status codes](status-codes.md#report-a-problem).
