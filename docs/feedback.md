# Sounds, haptics and rumble

A game can send a sound/vibration cue to one phone, a timed rumble, or a custom WAV with a built-in fallback. Always show a visible result too: players can mute either channel, and hardware support varies.

Game rumble and Game sounds start on in the browser. The controller remembers your choices. Turning off Game sounds cancels pending sound downloads and keeps built-in and custom cues muted across reconnects. Turning sound back on lets the controller load cues again. Game rumble, button sound and button haptics have separate settings.

Add the optional `feedback: ['rumble', 'sound']` hint to a private view to say which outputs your game uses. Use just one entry when appropriate. For example, `host.setView(id, { kind: 'gamepad', title: 'My game', feedback: ['rumble', 'sound'] })`. The surface builder also accepts `feedback`. Demo bindings derive this list from their game definition's `features`.

When a declared output is off, the browser briefly shows `RUMBLE IS OFF` or `SOUND IS OFF` on the controller LCD, with the way to the switch: `MENU > SOUND AND VIBRATION`. It warns once for each disabled channel per game during that connection, keeping the same game title or surface ID prefix across phases. Without the hint, the first incoming cue triggers the same notice. The Remote uses its reserved notice row so all game lines remain visible. Other controllers briefly use their LCD, then restore the game's display. Older controllers ignore this hint. It does not request a permission, change a setting or report the player's preferences to the game.

Older drawing packets already use a string named `feedback` for guess text. That string keeps its old meaning. Put the array hint on the surface view; a fallback for an older drawing client preserves its existing message instead of overwriting it.

## Contents

- [Pick the host API](#pick-the-host-api)
- [Built-in cues](#built-in-cues)
- [Complete custom-sound server](#complete-custom-sound-server)
- [Sound limits and fallbacks](#sound-limits-and-fallbacks)
- [Results and errors](#results-and-errors)
- [Platform behavior](#platform-behavior)

## Pick the host API


| Host | Cue | Rumble | Stop |
| --- | --- | --- | --- |
| RelayRoom | `room.feedback(playerId, cue, { id, volume })` | `room.rumble(playerId, { low, high, durationMs, id })` | `room.stopFeedback(playerId)` |
| ControllerHost | `host.playFeedback(id, cue, options)` | `host.rumble(id, options)` | `host.stopFeedback(id, channel)` |
| Host Session | `session.playFeedback(id, cue, options)` | `session.rumble(id, options)` | `session.stopFeedback(id, channel)` |


Cue options are `volume` (0…1, default 1), `pattern` and optional request `id`. RelayRoom's `feedback(playerId, cue, options)` accepts optional `id` and `volume`; use `room.session.playFeedback` for a custom `pattern`. Rumble strengths are 0…1 and duration 0…5000 ms; an optional `id` requests a receipt. Only RelayRoom supplies omitted rumble defaults: 0.6 low, 0.3 high, 150 ms. Other hosts require all three fields. Stop channel is `all` (default), `sound` or `vibration`.

Rumble replaces the current motor effect. Renew it only while the game action is active and send stop when it ends. Phone hardware may have one motor; low/high values do not imply two physical motors. Keep player IDs stable across resume and send only current effects, not a backlog from before disconnect.

## Built-in cues

![The gamepad options in Puck Duel include Test rumble and Vibration on](images/duel-options.png)

Puck Duel sends **Test rumble** to the selected device. Keep the vibration setting separate from the sound setting.

The 17 shipped cues are `ui.tap`, `ui.confirm`, `ui.cancel`, `game.jump`, `game.boost`, `game.hit`, `game.explosion`, `game.pickup`, `game.countdown`, `game.ready`, `game.warning`, `game.win`, `game.lose`, `game.heartbeat`, `game.charge`, `game.dial`, `game.unlock`. Each includes original PCM WAV audio and a haptic pattern. See [feedback reference](sdk-feedback.md#built-in-cues) for descriptors and validation.

## Complete custom-sound server

This example generates a short tone, hashes the final WAV bytes, serves them from the game origin and registers a catalog. Join its QR, then send the `ready` player event from a custom UI or ready key. An accepted event sends the cue, bounded rumble and a visible receipt.

<!-- example: feedback-server -->
```js
import http from 'node:http';
import { createHash } from 'node:crypto';
import { ControllerHost, serveControllerAssets } from '@controller-plus/sdk/node-host';
import { inspectFeedbackWav } from '@controller-plus/sdk';
const rate = 16000, samples = 2400, wav = Buffer.alloc(44 + samples * 2);
for (const [at, text] of [[0, 'RIFF'], [8, 'WAVE'], [12, 'fmt '], [36, 'data']]) wav.write(text, at);
wav.writeUInt32LE(wav.length - 8, 4); wav.writeUInt32LE(16, 16);
wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28);
wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.writeUInt32LE(samples * 2, 40);
for (let i = 0; i < samples; i++) wav.writeInt16LE(Math.round(Math.sin(2 * Math.PI * 440 * i / rate) * 5000 * (1 - i / samples)), 44 + i * 2);
inspectFeedbackWav(wav);
const origin = process.env.PUBLIC_ORIGIN || 'http://127.0.0.1:49513';
export const server = http.createServer(async (req, res) => {
  if (req.url === '/sounds/ready.wav') { res.writeHead(200, { 'Content-Type': 'audio/wav' }); return res.end(wav); }
  if (await serveControllerAssets(req, res)) return;
  res.writeHead(200, { 'Content-Type': 'image/svg+xml' }); res.end(await host.qrSVG());
});
export const host = new ControllerHost({ server, origin, game: { id: 'feedback-example', name: 'Feedback', controls: {} } });
host.registerFeedbackCatalog([{ id: 'round.ready', fallback: 'game.ready',
  pattern: [{ atMs: 0, durationMs: 80, intensity: 0.5, sharpness: 0.7 }],
  sound: { url: '/sounds/ready.wav', mime: 'audio/wav', maxBytes: wav.length,
    sha256: createHash('sha256').update(wav).digest('hex') },
}]);
host.on('join', ({ playerId }) => host.setView(playerId, {
  kind: 'choices', title: 'Sound check', text: 'Ready?', choices: [{ id: 'ready', label: 'Ready', event: 'ready' }],
}));
host.on('event', ({ playerId, event }) => {
  if (event !== 'ready') return;
  host.playFeedback(playerId, 'round.ready', { id: 'ready-1', volume: 0.7 });
  host.rumble(playerId, { low: 0.3, high: 0.1, durationMs: 120 });
  host.setView(playerId, { kind: 'waiting', title: 'Ready', text: 'Your controller is ready' });
});
await new Promise(resolve => server.listen(49513, '0.0.0.0', resolve));
export async function stop() {
  for (const id of host.players.keys()) host.stopFeedback(id);
  await host.close(); await new Promise(resolve => server.close(resolve));
}
process.once('SIGINT', stop);
```

Set `PUBLIC_ORIGIN` before startup for a reachable LAN or HTTPS origin. Register the catalog before play so clients can prefetch. The direct host retains it for new joins. A custom host Session should republish its catalog after reconnect.

## Sound limits and fallbacks

Custom audio must be PCM16 WAV, mono/stereo, 8–48 kHz, at most five seconds and two MiB. Calculate SHA-256 from the exact bytes served; set maxBytes to the file size. Serve `audio/wav` on the connected controller endpoint's origin. Unrelated CDN URLs, credentials, fragments and redirects are rejected by the client flow. It fetches without cookies or authorization headers.

Catalogs permit 32 entries, 32 MiB of declared audio and 14,000 bytes of metadata. Built-in IDs cannot be replaced; each custom cue needs a built-in fallback. Patterns permit 16 events in two seconds. Full bounds are in [sdk-feedback](sdk-feedback.md).

A missing/unready custom sound uses its built-in fallback immediately. A late download is for later cues; it does not replay an old effect. Backgrounding/disconnect cancels active effects/download work. The browser uses bounded persistent and memory caches; a new hash creates a new asset identity. Do not depend on a warm cache.

For relay games, the same-origin rule still applies: an asset on your game page's origin is not automatically on the relay endpoint's origin. Use built-in cues, or arrange a compatible host audio endpoint and register its returned sound descriptor through `room.session.registerFeedbackCatalog`. This SDK does not provide an audio-upload helper or a service availability guarantee. Keep host credentials out of player views and audio URLs.

## Results and errors

Send a cue or rumble with an `id` to hear back. The phone answers with `{ id, status }`: `played`, `fallback` (a built-in cue or pattern instead), `unavailable` or `rate_limited`. Both hosts emit it as `feedback-result`:

```js
if (!host.playFeedback(playerId, 'round.ready', { id: 'ready-1' })) console.log('That phone is offline.');
host.on('feedback-result', ({ playerId, id, status }) => console.log(playerId, id, status));
```

`playFeedback`, `rumble` and `stopFeedback` on `ControllerHost` return `true` when the request went to a connected phone. A result does not reveal mute settings or prove that the phone really vibrated or made a sound. No result should block the round. A custom phone declares `output.feedback.v1`, optionally `output.audio`/`output.haptics`, implements the renderer and sends the `feedback-result` player event.

Validation errors throw locally in SDK helpers; transport errors can arrive asynchronously. Check ID syntax, pattern duration, WAV format, hash and same-origin URL. Players should see a normal game receipt even when feedback is unavailable. Do not retry an invalid catalog every frame.

## Platform behavior

The included browser player uses Web Audio after a player gesture and the Vibration API where available. Vibration requires a browser that exposes `navigator.vibrate`. Browser cue bursts allow 20 initially, refilling at ten per second, with four simultaneous audio voices. Native clients must implement the feedback protocol using their platform APIs; their hardware behavior is outside this repository.

Respect player preferences and stop sustained effects on game pause. Phone feedback does not establish compatibility with an installed game's OS rumble backend.

To see feedback arrive in automated tests, see [observe feedback in tests](testing.md#page-api-v1).

View delivery has a separate diagnostic: give a private view a top-level `id` and listen for `view-result` (`shown`, `fallback`, `unsupported`). It uses the negotiated `view-result` feature; it does not replace `feedback-result`, and neither result should control game rules. The test driver's `phone.viewResults()` reads actual outgoing view reports; `phone.feedback()` continues to read feedback observations. See [protocol diagnostics](protocol.md#motion-state-and-view-results).

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
