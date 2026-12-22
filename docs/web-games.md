# Add phone controllers to a web game

**Phones and regular gamepads** · [Unity air hockey and side picker](puck-duel.md) · [Browser picker](choose-sides.md) · [Custom input mapping](sdk-actions.md)

Create a room, show its QR and keep input for each player. Players join in their phone's browser. You need no server of your own and no key: the page imports the SDK from controller.plus, and the Controller+ service introduces the phones to your page. Input moves to a direct peer link when one is available and falls back to the relay.

The example below uses that hosted service. Read [Ship a game](shipping.md) before you release a game on it. To run without our service, use [your own Node server](quickstart.md) or start from [Phaser arena](phaser-arena.md).

## Contents

- [Run this page](#run-this-page)
- [A complete browser game](#a-complete-browser-game)
- [Names, seats and multiple players](#names-seats-and-multiple-players)
- [Reconnecting](#reconnecting)
- [Add custom phone screens](#add-custom-phone-screens)
- [Routes and latency](#routes-and-latency)
- [Errors to show players](#errors-to-show-players)

## Run this page

Save the complete browser game below as `game.html` and open it in a browser on your computer: straight from disk, from any web server or from your own site. It imports the SDK from controller.plus. Scan the QR with a phone. The phone first shows a short Controller+ page that offers its app and **Join in your browser**; tap that, enter a name and tap **Play**. A phone without a camera can press **ENTER CODE** and type the code the page shows. Move the left stick or D-pad: its dot moves. Join a second phone to see two independent dots. The page needs internet access to create the room and keep it open.

### Serve a pinned copy

For a release, ship a fixed copy of the SDK with your game, so an update on controller.plus never changes your game's code. A browser game needs only the archive's `src/` folder, because phones open the controller from controller.plus ([what stays live](shipping.md#pin-the-sdk)).

1. Download the SDK archive from the [downloads page](https://controller.plus/downloads) and unpack it: `tar -xzf controller-plus-sdk-<version>.tgz` gives a `package/` folder.
2. Copy `package/src` next to `game.html` as `sdk/src`.
3. In `game.html`, change the import to `./sdk/src/relay-host.mjs`.
4. Put both on your site or any static web host. Browsers do not load a page's own module files from disk, so the pinned page needs a web server: while you build, `python3 -m http.server 8000` in its folder will do, then open http://localhost:8000/game.html.

Earlier SDK versions stay on the downloads page, with their checksums.

## A complete browser game

Use HTTPS for a deployed page; a page opened from disk works too. Each phone moves a dot. A disconnected player's dot stays in place for their return.

<!-- example: web-game -->
```html
<!doctype html>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Phone-controlled dots</title>
<h1>Scan to join</h1><div id="qr"></div><p id="code"></p><a id="join">Open controller</a>
<p id="status">Opening room…</p><ul id="players"></ul>
<canvas id="game" width="800" height="400" style="max-width:100%;background:#eee"></canvas>
<script type="module">
import { createRoom, movement, trackPlayers } from 'https://controller.plus/sdk/src/relay-host.mjs';
const status = document.querySelector('#status');
const list = document.querySelector('#players');
const canvas = document.querySelector('#game'), ctx = canvas.getContext('2d');
const controls = { kind: 'gamepad', title: 'Phone dots', completeControls: true, hint: 'Move with the stick or D-pad' };
let room, players, frame, previous = performance.now(), alive = true, problem = '', seats = 0;
// trackPlayers calls show once before it returns, so show takes the roster as its argument.
function show(all = players) {
  list.replaceChildren(...[...all.values()].map(p => {
    const li = document.createElement('li');
    li.textContent = p.name + (p.connected ? ' · ' + p.route : ' · reconnecting');
    return li;
  }));
  const mobile = [...all.values()].filter(p => p.connected && p.network === 'cellular');
  status.textContent = !all.online ? 'Game connection lost. Reconnecting…' : problem ||
    (mobile.length ? mobile.map(p => p.name).join(', ') + ' · using mobile data.' :
      'Room open. Scan the QR with your phone camera.');
}
try {
  room = await createRoom({ game: { id: 'phone-dots', name: 'Phone dots' }, maxPlayers: 8 });
  document.querySelector('#qr').innerHTML = room.qrSVG;
  document.querySelector('#join').href = room.joinURL;
  if (room.joinCode) document.querySelector('#code').textContent = 'No camera? Press ENTER CODE and type ' + room.joinCode;
  // One record per seat: kept while a phone is away (its input neutral), the same record when it
  // comes back, gone when the seat is removed or expires. x and y are this game's own.
  players = trackPlayers(room, {
    create: () => ({ x: 80 + 70 * (seats++ % 10), y: 200 }),
    joined: p => { if (p.source === 'phone') room.view(p.id, controls); },
    changed: show,
  });
  room.on('outdated', ({ name, minimum }) => {
    problem = name + ' needs Controller+ ' + minimum + ' or a browser controller.'; show();
  });
  room.on('error', e => { problem = e.message; show(); });
  room.session.on('state', () => { if (problem && players.online) { problem = ''; show(); } });
  function draw(now) {
    if (!alive) return;
    const dt = Math.min(0.05, (now - previous) / 1000); previous = now;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    for (const p of players.values()) {
      const [x, y] = movement(p.input);
      p.x = Math.max(15, Math.min(785, p.x + x * 180 * dt));
      p.y = Math.max(15, Math.min(385, p.y + y * 180 * dt));
      ctx.fillStyle = p.connected ? '#2f9b55' : '#888';
      ctx.beginPath(); ctx.arc(p.x, p.y, 12, 0, Math.PI * 2); ctx.fill();
      ctx.fillText(p.name, p.x - 12, p.y - 18);
    }
    frame = requestAnimationFrame(draw);
  }
  frame = requestAnimationFrame(draw);
} catch (error) { status.textContent = 'Could not open a room: ' + error.message; room?.close(); }
// Ending the room when the page goes frees it at once (a reload opens a new one).
addEventListener('pagehide', () => { alive = false; cancelAnimationFrame(frame); players?.close(); room?.close(); });
</script>
```

## Names, seats and multiple players

![A browser picker keeps River on Left while Right chooses a phone or keyboard](images/browser-options.png)

The [browser picker](choose-sides.md) shows whose input belongs to each side.

Use `playerId`, not `name`, as a map key. Names may repeat. Relay names are at most 24 characters; treat them as text, never HTML. Keep color, score, character and input under that ID. Do not delete round progress on a brief disconnect.

The room defaults to eight phone seats, configurable to 1–16. Offline reserved seats still count. `localControllers: true` also watches physical gamepads on the host computer, with IDs such as `pad1`; those are additional local players. Decide how many players your game permits in total. Physical pads have no private phone display. Turn them off for games that require secret screens or drawings.

## Reconnecting

A phone returning with a valid resume ticket within five minutes keeps its ID; `join` fires again. Restore its current private view and controls. Initial connection failure rejects `createRoom`; later errors arrive as events. The host Session retries established connections. That does not preserve your game after a host-page reload: persist simulation state separately if needed.

Clear input on `disconnect`/`leave` and host disconnect. Events are not a frame clock: store input, then simulate using elapsed time. Delete a record on `removed`. Unplugged local gamepads also keep their seats for five minutes; returning to the same browser gamepad slot emits `join` with `resumed: true`. Seed network information from `join` or the roster, then recompute mobile-data guidance on status changes and departures. See [connection quality](connection-quality.md) for per-player ping and pause helpers.

After host reconnect, reconcile game records with `room.players`; an already-connected roster entry may not emit another join when only the host socket resumed. Refresh its current view and connection flag from that snapshot.

## Add custom phone screens

Use [Custom controllers](custom-controllers.md) for buzzers, drawing, voting and text entry. The [private views guide](private-views.md) explains per-player delivery. `room.state` is a broadcast: suitable for a shared drawing or score, never the object containing all secret roles.

Use `room.feedback(playerId, 'game.win')` for a cue or `room.rumble` for a short motor effect. See [Feedback](feedback.md) for catalogs and silent-device fallbacks.

## Routes and latency

Read `room.on('route', ...)` and the player's roster snapshot. Routes are `lan`, `p2p`, `turn` and `relay`. Peer input can bypass the rendezvous WebSocket, but views/state still use it. A relay route is usable, not a fatal error. `room.on('connection')` measures the host socket; do not label it as each phone's latency. See [Connection information](connections.md#routes-and-latency).

Use prediction/interpolation and sensible disconnect behavior for continuous games. Do not promise a fixed delay from a route label. Node games can use this helper too; add the [native peer adapter](sdk-node-peer.md) if they need WebRTC rather than socket-only input.

## Errors to show players


Some of these reach your game as `error` events or a rejected `createRoom`; others are shown on the phone itself, and your game hears nothing.


| Error | Where it shows | Useful action |
| --- | --- | --- |
| `room_full` | On the phone that could not join (J5); the game gets no event | Offline seats stay reserved for five minutes. Remove an unused seat, wait for it to expire, or start another room. |
| `room_expired`, `unauthorized`, `invalid_resume` | On the phone; `room_expired` also reaches a game attaching to an ended room | Ask for the current QR. Do not retry invalid credentials forever. |
| `app_update_required` / `outdated` | On the phone; the game gets `outdated` | Explain the minimum version and offer a browser controller if supported. |
| `rate_limited`, `room_limit` | `createRoom` rejects with this code | Say your network has many games open and retry after a minute (the answer carries `Retry-After`). Avoid fast room-creation loops; see [rooms per network](sdk-relay-host.md#limits-and-reconnects). |
| Network/timeout | Both | Release held input and show reconnect status. |
| `invalid_view`, `invalid_state` | The game, as an `error` event | Developer error: inspect shape and UTF-8 byte budget; show players a simple failure message. |


Views and public relay state each have a 14,000-byte budget. Do not resend unchanged views every frame. Rooms expire after at most six hours; `room.close()` ends one as soon as the game is over. If you own a game server, the [direct quickstart](quickstart.md) removes the hosted service from the route. See [relay-host](sdk-relay-host.md) for every option and event.

See [browser tests](testing.md) to test a game with simulated phones.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
