# Custom controllers

Give each player the controller your game needs: a buzzer for a quiz, paper for the artist, a covered role card, or a keypad for a vault. Compose it from parts and Controller+ draws it in the player's finish. The controller fills the phone screen, with no HTML forms, scrolling or system keyboard.

![Ink Heist drawing controller with a private word, tools and paper](assets/surfaces/artist-1440.webp)

Send the view with `room.view(playerId, view)` or `host.setView(playerId, view)`. Import builders from `@controller-plus/sdk/surface`, or your pinned `/sdk/src/surface.mjs` in a browser. [Surface reference](sdk-surface.md) covers every exported function.

## Contents

- [Describe a controller](#describe-a-controller)
- [Layout](#layout)
- [LCD](#lcd)
- [Keys](#keys)
- [Canvas](#canvas)
- [Keyboard](#keyboard)
- [Trackpad](#trackpad)
- [Events and payloads](#events-and-payloads)
- [Compatibility](#compatibility)
- [Small display updates](#small-display-updates)
- [Limits](#limits)
- [Quiz buzzer](#quiz-buzzer)
- [Drawing pad](#drawing-pad)
- [Secret role with voting](#secret-role-with-voting)
- [Code dial pad](#code-dial-pad)
- [Name entry](#name-entry)

## Describe a controller

`surface({ id, root, turn?, accent?, minApp?, volumeKeys? })` wraps a part tree as `{ kind: 'surface', surface: { v: 1, id, root, turn?, accent? } }`. Set `root` to a part, row or column. The optional `minApp` **does nothing yet**: it is copied onto the view and nothing checks it. Use `createRoom({ requires })` when the game truly requires an app update.

Keep `id` stable while updating a timer, score or prompt within the same interaction. A new ID resets typed text, selected toggles and local drawing. Include the round/phase in the ID when those should reset. Part paths identify locations; avoid moving active controls around while someone is using them.

`turn: { you, name, color }` shows whose turn it is. `you: true` lights the local turn indicator/glow. Name is at most 24 characters; color defaults to `#5ee08a`. `accent` colors supported highlights, including the keyboard's submit key. It does not replace the player's chosen finish. Colors use `#RRGGBB` or `#RRGGBBAA`.

## Layout

Landscape uses a 450-unit design height and at least 940 units of width. Portrait uses 450 units of width and a height matched to the screen. Rows split horizontally; columns split vertically. Safe areas leave space around notches and the home indicator. A canvas keeps its aspect ratio and centers in its slot. Parts do not create scroll views.


| Common option | Default/bounds | Effect |
| --- | --- | --- |
| `id` on a part | Optional, ≤40 characters | Descriptive part ID; layout paths still determine hit locations. |
| `weight` | 1; 0…50 | Share of remaining space along the parent's axis. |
| `size` | Absent; if supplied 8…2000, invalid number becomes 40 | Fixed extent along the parent's axis; takes precedence over weight. A row child's size is width; a column child's size is height. |
| `gap` on row/column | 14; 0…80 | Space between children in design units. |
| `children` on row/column | Required array, first 12 used | Nested parts; empty groups disappear. |


`spacer({ size?, weight? })` reserves empty space. Fixed children are allocated before weighted children. Choose modest fixed sizes and leave most area flexible. Huge gaps, too many keys, or oversized fixed children can defeat useful layout even after normalization. Test small screens; the tree limit is not a recommendation to fill the screen with 160 controls.

Include at least one LCD. The topmost LCD receives the single MENU key; if several are level, the rightmost wins. Do not create a second game key labeled MENU. A surface without an LCD has no automatically placed MENU key.

## LCD

`lcd(options = {})` is the controller's display. All common layout options apply.


| Option | Default/bounds | Effect |
| --- | --- | --- |
| `title` | `''`, ≤80 characters | Small heading. |
| `text` | `''`, ≤512 | Full question or main message. |
| `sub` | `''`, ≤256 | Supporting text. |
| `timer` | Optional `{ left, total }` | Seconds remaining/total. Left 0…86400 (default 0), total 1…86400 (default 60). Counts down locally from the last received view; host remains authoritative. |
| `meter` | Optional `{ label, value, max }` | Label ≤24; value 0…1e9 (default 0); max 1…1e9 (default 1). Shows ink, charge or other progress. |
| `tips` | Up to 12 nonempty strings, ≤256 each | Rotating tips; browser advances every 4.5 seconds. |
| `flash` | Optional `{ text, tone, id }` | Text ≤120; ID ≤40 (defaults to text); tone defaults normal. Browser shows an unseen ID once for about 1.4 seconds. Use a new ID for each occurrence. |
| `entry` | False | Show the surface keyboard's current text or slots. The keyboard must also be present. |
| `pages` | Optional `{ index, count }` | Page dots; index rounded/clamped 0…63 (default 0), count 1…64 (default 1). Game must change the content and page index. |
| `secret` | False | Cover the screen until the player holds it. The data is still on that player's phone. |
| `cover` | `'Hold to see'`, ≤80 | Text on a secret cover. |
| `tone` | Normal when absent | `normal`, `good`, `bad`, `alert`, `dim`; changes text emphasis. |


One controller has shared text-entry state. Use one keyboard and one entry LCD per interaction. Browser flash state is also shared across LCDs, so send one flash at a time. Changing a surface ID does not clear the browser's set of previously seen flash IDs.

The browser wraps LCD text at word boundaries over the lines available in its glass. It first tries the normal size, then shrinks to 60% of that size, then narrows horizontally if needed. A long word stays intact. Title, main text, supporting text and timer each have their own space. No `wrap` option is needed. Very short fixed parts also reduce the starting size to fit their height.

LCD text allows 512 characters and key labels allow 96, enough for a full quiz question and a sentence-length answer. These bounds also apply to patches. Use broad tile or paddle keys for answers; check 568 × 320 landscape and 320 × 568 turned portrait. Fitting preserves every word within these bounds, but dense trays or very short fixed LCDs can still make text too small to read. Give longer questions more space. The 14,000-byte view budget still applies.

When full-view text exceeds a bound, ControllerHost emits an `error` warning with `code: 'surface_text_too_long'`, `path`, `limit` and `length`, or writes it to the console without an error listener. RelayRoom writes the warning to the console. `normalizeSurface` also warns by default; pass `{ onWarning }` to collect those warnings in a standalone renderer. Rendering caps the field at its bound. Overlong patches throw `invalid_surface_patch` before changing the saved view. Shorten the text or split it across parts when warned.

## Keys

`keys(list, { shape = 'round', columns?, ...layout })` creates a tray. Up to 32 keys, 1–8 explicit columns, or automatic columns. Each key has its own options:


| Key option | Default/bounds | Effect |
| --- | --- | --- |
| `id` | `'key-' + index`, ≤40 | Stable key identity. Use distinct IDs within the surface. |
| `label` | `''`, ≤96 | Sentence-length answer or action. Keep short enough to read at the smallest target size. |
| `icon` | Optional recognized name | Draw one of the icons listed below. Unknown names disappear. |
| `color` | Optional hex | Key color. |
| `fill` | False; requires a valid color | Makes a screen key a dark rubber key. Its icon has the color, its name stays light, and the whole key lights up in the color while it is selected. |
| `badge` | None; 1 to 12 characters after trimming | A short live value drawn as a pill across the top of the key, such as `LIVE 1:02:11`, `REC`, a count or a countdown. Screen readers read it as the key's value. |
| `badgeTone` | Normal; `"alert"` or `"good"` | The badge's colour: red for alert (on air, recording), green for good, dark otherwise. |
| `gestures` | None; a list of `"hold"` and `"double"` | Gestures the key also answers. With `hold`, a press longer than 450 ms sends the event once with `payload.gesture: "hold"` and the release sends nothing. With `double`, two taps within 280 ms send one event with `payload.gesture: "double"`; a single tap is sent after that window. Taps keep their payload unchanged. |
| `event` | Optional string, truncated to 48 | Event sent on release over the same key. Must also satisfy protocol event-name syntax. |
| `payload` | Object, with an `event` | Extra event data. Keep small, JSON-safe and nonsecret unless intended for this phone. |
| `button` | Integer 0…15 | Hold a standard gamepad button down while touched. Emits input, not a custom event. Prefer this alone, rather than combining with event/tool behavior. |
| `toggle` | Optional string ≤20 | Selection group. Press selects this key locally; selecting another key replaces it. |
| `value` | Optional, stringified ≤40 | Value sent by a confirm key; defaults to the selected key's ID. Tool values retain their own types. |
| `selected` | False | Initial toggle selection, or a host-controlled visual highlight for a key without a toggle. Same-ID updates preserve local toggle choices. |
| `send` | Optional group name ≤20 | Confirm key sends its `event` with `{ ...payload, target: selected.value ?? selected.id }`. Disabled until a selection exists. |
| `disabled` | False | Ignore presses and draw the key dark, with its name still readable. Still validate on the game host. |
| `tool` | Optional `color`, `width`, `undo`, `clear` | Control the first canvas on the surface. Color/width selection stays local; undo/clear sends an event. |
| Tool `value` | Hex color, or width clamped 1…24 (default 4) | Ink or brush width. Use `drawingTools` for consistent tool keys. |
| Key `size` | Optional 1…24 (default 4 if invalid) | Brush-dot visual size; does not allocate the key's layout rectangle. |
| `image` | Optional data URL ≤90,000 characters | **Not drawn yet: no controller paints it today.** Base64 PNG/GIF/JPEG/WebP is accepted and counts toward the view's size budget. Use labels/icons as the functional content. View transport limits still apply. |


### Shapes

Key labels use one line when it fits and wrap onto at most two lines when needed, then shrink and narrow. Keep labels short enough to read on a small phone even though the browser keeps the whole label inside the key.


| Shape | Effect |
| --- | --- |
| `round` | Circular rubber keys. A lone key grows into a buzzer; multiple keys pack into a cluster. |
| `square` | Keycaps up to 1.9 times as wide as they are tall, suitable for digits. Keys with an icon stay square. |
| `tile` | Wide labeled keys for answers and player names. A tile on its own fills its tray: use one for the action that matters most. |
| `screen` | Small displays for a value, such as a dial's digit. With `fill` they become dark keys whose icons carry the color. |
| `paddle` | Long side keys, for a large action or for the page keys beside a display. |

Keys fill the controller's body. When they reach their widest shape in a row, the width they leave goes to the display, the trackpad or the lone tile beside them.


### Icons

All accepted names: `undo`, `clear`, `check`, `cross`, `back`, `next`, `play`, `pause`, `up`, `down`, `left`, `right`, `star`, `heart`, `eye`, `lock`, `bell`, `mic`, `mic-off`, `speaker`, `speaker-off`, `volume-up`, `volume-down`, `plus`, `minus`, `skip-next`, `skip-prev`, `refresh`, `gamepad`, `tab`, `home`, `camera`, `chat`, `dot`.

Icons name appearance, not an OS action. A mic icon does not request a microphone permission. Game events do not authorize mouse, keyboard or system control.

### Volume buttons

In the Android app, from version 1.32.0, the phone's volume buttons can press two of your keys. Give those keys an `id` and name them:

```js
surface({
  id: 'quiz',
  root: column([
    lcd({ title: 'Question 3', text: 'Is a tomato a fruit?' }),
    keys([{ id: 'yes', label: 'YES', event: 'yes' }, { id: 'no', label: 'NO', event: 'no' }], { shape: 'tile' }),
  ]),
  volumeKeys: { up: 'yes', down: 'no' },
});
```

A volume button does what its key does and sends the same event. iPhones and browsers ignore `volumeKeys`, and a player can keep the buttons for the volume, so the keys stay on the screen. [More about the volume buttons](input-api.md#volume-buttons).

## Canvas

`canvas(options = {})` creates drawing paper. `drawingTools({ colors = [], widths = [], undo = true, clear = true } = {})` returns ready-made keys. First color and middle width start selected. Put tools beside the canvas in a row.


| Option | Default/bounds | Effect |
| --- | --- | --- |
| `aspect` | 1.5; 0.5…3 | Width divided by height. |
| `event` | `'stroke'`, ≤32 characters | Stroke event name. |
| `enabled` | true | False blocks new drawing. |
| `clearEvent` | Absent; renderer uses `'clear'` | Clear-tool event name, ≤32. |
| `undoEvent` | Absent; renderer uses `'undo'` | Undo-tool event name, ≤32. |
| `ink` | null or `{ value, max }` | Value 0…1e6 (default 0), max 1…1e6 (default 1). Drawing blocks at zero; host must enforce the actual ink budget. |


The host can publish `{ canvas: [{ points, color, width, stroke? }, ...] }`. The browser restores these strokes when its local drawing is empty and clears local strokes when the shared array becomes empty. It does **not** reconcile every nonempty replacement into an already drawn canvas. This supports returning artists and clear operations; it is not a general concurrent drawing synchronizer. Keep one active canvas per surface, bound stored strokes, and render the authoritative drawing on the shared game screen.

## Keyboard

`keyboard(options = {})` is drawn in the controller. Pair it with `lcd({ entry: true })`. No browser input element or system keyboard is opened.


| Option | Default/bounds | Effect |
| --- | --- | --- |
| `language` | `'auto'`, ≤20 characters | Resolve a layout tag. Auto follows player language; unsupported layouts fall back to English. |
| `charset` | `'letters'` | `letters`, `text` (space/punctuation), or `digits`. |
| `maxLength` | 24; 1…64 | Maximum visible characters in editor state. Use integer values. |
| `slots` | Absent; when supplied 1…24, invalid becomes 6 | Fixed letter boxes and entry length. In browser it takes precedence over maxLength. |
| `submit` | `{ event: 'submit', label: 'ENTER' }` | Event ≤32 characters, label ≤10. Sends `{ text }` after trimming; empty text is not sent. Browser clears entry after submit. |
| `enabled` | true | False disables typing. |


There are 90 layout definitions, with Hangul composition, kana pages and Indic signs. Chinese is pinyin letters without Hanzi candidates. The data API's alternate characters are not exposed by every touch renderer. See [Languages and composition](sdk-keyboards.md). The host must validate text independently and should not assume every language can be entered with every client UI.

![Name and guess entry using a drawn keyboard and LCD slots](assets/surfaces/guess-1440.webp)

## Trackpad

`trackpad({ event = 'pointer', clickEvent = 'click', scrollEvent = 'scroll', touchEvent, enabled = true, ...layout } = {})`. Event names truncate to 32 characters. One finger moves; a tap clicks; two fingers scroll or right-click. Holding for 450 ms starts a drag. After a tap, a second touch landing within 300 ms can drag as soon as it moves six logical screen points. Two quick taps send two clicks; the desktop supplies native click counts.

All three clients use the same gesture rules: a tap lasts less than 260 ms and stays within six points; a two-finger tap lasts less than 320 ms from the first landing, stays within six points for both fingers, and clicks only after both lift. Crossing six points permanently disqualifies a tap, including a movement that returns to its starting point. A gesture with three or more fingers never clicks. Ending or cancelling a drag releases its button once. Cancellation also discards pending movement.

Set optional `touchEvent` when the host accepts contact lifecycle events. Each count change sends `{ fingers: 0…5 }`; cancellation sends `{ fingers: 0, cancelled: true }`. Movement for the old count is sent before the new count. Hosts that omit the field receive only movement, scroll and click events. The desktop uses `touchEvent: 'trackpad-touch'` to stop momentum on contact and start it on the final lift.

Trackpad parts send game events only. Interpret them inside the game, or use the desktop app's separately approved system-control path.

## Events and payloads

The game receives `{ playerId, event, payload }` through `room.on('event', ...)` or `host.on('event', ...)`. The event name is the name you supplied on the part/key.


| Action | Payload |
| --- | --- |
| Ordinary event key | Supplied `payload`, or `{}`. Fires on release over the same key; canceled press does not activate. |
| Confirm/send key | `{ ...payload, target: selected.value ?? selected.id }`. Target is normally a string. |
| Toggle without event | No host event. Selection stays local until a send key commits it. |
| Held `button` key | No custom event. Corresponding `input.buttons[index]` is 1 while held, 0 after release. In the browser, it stays at 1 until the last finger or keyboard control lets go. |
| Canvas stroke | `{ points: [[x,y], ...], color, width, stroke }`. Coordinates 0…1, rounded to three decimals; up to 20 points per browser chunk, overlapping one point between chunks. Stroke counter is local to the surface. No final/end flag. |
| Canvas undo | `{ stroke: number \| null }`. Remove all authoritative chunks of that player's last stroke. |
| Canvas clear | `{}`. |
| Keyboard submit | `{ text }`. Whitespace trimmed. |
| Trackpad move | `{ dx, dy }`, fractional deltas batched per frame, split into packets of at most ±200 per axis without dropping excess. |
| Trackpad scroll | `{ dx, dy }`, fractional deltas, split into packets of at most ±50 per axis without dropping excess. |
| Trackpad contact (optional) | `{ fingers: 0…5, cancelled?: true }`, sent only when `touchEvent` is supplied. |
| Trackpad click/drag | `{ button: 0 \| 2, down: boolean }`. A click sends down then up. |


Secret reveal, page dots and the turn lamp send no game event. Trackpads, keyboards and drawing tools maintain local state; do not combine several of each on one controller without checking the client's behavior.

## Compatibility

The browser supplies semantic controls over the painted surface: keys are focusable buttons with their labels, badge values, selected and disabled states; LCD text is readable. Keyboard activation and screen-reader clicks use the same actions as touch. Keys with hold/double gestures also expose named action buttons. LCD readouts include the visible tip or supporting text, current flash, meter value and countdown. The countdown has a timer role and updates once per displayed second with `aria-live="off"`; it is available on navigation without announcing every tick. Tips and flashes are readable, without automatic announcements. Secret LCD content, including its timer, stays out of the accessible tree while covered. Touch holds the cover; keyboard or screen-reader activation uses **Reveal secret**, then **Hide secret**, and leaving the reveal button hides it. This layer does not alter the drawing or open a system keyboard.

`SURFACE_APPS` marks iOS/Android 1.0.0 as the first surface versions. Browser/unspecified clients qualify; unknown platforms do not. `room.view` and `host.setView` call `viewFor` for the selected phone. Supply `view.legacy` if an older app can still play. If absent, it gets a waiting screen asking for an update.

Generic `choices` and `waiting` views automatically become surfaces for capable phones. Other kinds pass through. A secret cover hides information visually; it is not encryption against the owner of that phone. Never send another player's secret in hidden fields, public state or a legacy fallback.

## Small display updates

Use `host.patchSurface(playerId, patch)` or `room.patchSurface(playerId, patch)` to change text or a badge without replacing the controller. Give each affected LCD and key a stable ID:

```js
host.patchSurface(playerId, {
  surface: 'quiz/round-1',
  parts: { question: { title: 'Last question', text: 'Ready for the next round?' } },
  keys: { answer: { badge: '12', badgeTone: 'good', selected: true } },
});
```

`surface` must match the current surface's ID. `parts` may change an LCD's `title`, `text`, `sub`, `meter` and `flash`. A supplied meter or flash replaces that whole field, with the same defaults as a full view; `null` removes it. `keys` may change `label`, `badge`, `badgeTone`, `selected`, `disabled` and `color`; `null` clears a field. Limits are the same as full views. A patch cannot move parts, replace events or add keys.

The browser merges these fields into the existing controls. Typed text, drawings, toggle choices and held keys stay in place. An explicit `selected` patch changes that key's toggle selection; other selection groups stay as they were. Disabling a held key prevents a new press and lets the current finger release normally.

The host coalesces updates to at most 20 per second for each player and saves the merged view for reconnects. If the combined changes exceed one packet, it drains bounded packets at the same cadence and retains every final field. `surface-patch` is sent only when negotiated. A phone that did not accept `surface-patch` receives the whole view instead. Games must still reject late answers or disallowed actions on the host.

## Limits


| Item | Limit |
| --- | --- |
| Transport | 14,000 bytes per private view; 16,384 bytes for the enclosing client command. A legacy view is selected before sending, but keep both branches bounded. |
| Surface | Version 1; ID ≤60; 160 parts plus keys; root depth 0 through 6. |
| Group | 1–12 children; gap 0…80; weight 0…50; optional size 8…2000. |
| Key tray | 1–32 keys; 1–8 explicit columns. |
| Text/numbers | Text over its bound warns the author and is capped for rendering; numbers are clamped. Host APIs reject undrawable nodes, empty/oversize groups and trays, and exceeded depth/node budgets with `invalid_view` and a field `path`. Tolerant normalization drops invalid nodes. |
| Shared canvas | Must fit the host's public-state budget: 14,000 bytes on relay, 180,000 on direct Node host. Bound points/chunks yourself. |


Use lowercase protocol-safe event names, even though surface normalization only truncates them. A visually disabled key is not authorization. Reject stale-phase submissions, duplicate votes and unauthorized drawings on the host.

## Quiz buzzer

This complete module gives every joining phone one buzzer. The first valid buzz wins; all phones then see the result. Call `nextQuestion()` to reset. It is intentionally a single-question buzzer, ready to connect to your own question display.

![Quiz controller with four answer keys](assets/surfaces/quiz.webp)

The pictured answer pad uses the same LCD and key parts. The example below uses one round buzzer. Both views send `buzz.<round>` so the host can reject a delayed buzz from an earlier question.

<!-- picture: Quiz buzzer with one round BUZZ key beneath the question LCD. -->

<!-- example: quiz -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { surface, column, lcd, keys } from '@controller-plus/sdk/surface';
export const room = await createRoom({ game: { id: 'quiz-example', name: 'Quiz buzzer' }, localControllers: false });
export let winner = null;
let round = 1;
function show(id) {
  const name = winner ? room.players.get(winner)?.name || 'A player' : '';
  const view = surface({ id: `quiz/${round}/${winner || 'open'}`, root: column([
    lcd({ size: 100, title: `Question ${round}`, text: winner ? `${name} buzzed first` : 'Ready to answer?' }),
    keys([{ id: 'buzz', label: 'BUZZ', event: `buzz.${round}`, color: '#d93a3f', disabled: winner !== null }]),
  ]) });
  view.legacy = { kind: 'choices', title: 'Quiz', text: winner ? `${name} buzzed first` : 'Ready?',
    submitted: winner !== null, choices: [{ id: 'buzz', label: 'Buzz', event: `buzz.${round}` }] };
  room.view(id, view);
}
room.on('join', ({ playerId }) => show(playerId));
room.on('event', ({ playerId, event }) => {
  if (event !== `buzz.${round}` || winner !== null || !room.players.get(playerId)?.connected) return;
  winner = playerId;
  for (const id of room.players.keys()) show(id);
  room.feedback(playerId, 'ui.confirm');
});
export function nextQuestion() { winner = null; round++; for (const id of room.players.keys()) show(id); }
```

## Drawing pad

This Ink Heist-style round makes the first player the artist and the rest guessers. Only the artist receives the word. It checks authorship, point ranges, ink, colors and widths. A conservative point budget keeps shared drawing data small enough for the relay. Call `newDrawing()` for a new round.

<!-- example: drawing -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { surface, column, row, lcd, keys, canvas, keyboard, drawingTools } from '@controller-plus/sdk/surface';
export const room = await createRoom({ game: { id: 'drawing-example', name: 'Drawing round' }, localControllers: false });
const colors = ['#292d37', '#e7604e', '#417ac5'];
export let artist = null;
export let strokes = [];
let round = 1, word = 'rocket', pointsLeft = 200;
const solved = new Set();
function show(id) {
  const mine = id === artist;
  const root = mine ? column([
    lcd({ size: 92, title: 'Your word', text: word, meter: { label: 'Ink', value: pointsLeft, max: 200 } }),
    row([keys(drawingTools({ colors, widths: [2, 4, 8] }), { size: 220, columns: 3 }),
      canvas({ aspect: 1.5, ink: { value: pointsLeft, max: 200 } })]),
  ]) : column([
    lcd({ size: 100, title: solved.has(id) ? 'Correct!' : 'Guess the drawing', entry: true }),
    keyboard({ charset: 'letters', maxLength: 24, enabled: !solved.has(id), submit: { event: 'guess', label: 'GUESS' } }),
  ]);
  room.view(id, { ...surface({ id: `drawing/${round}/${mine ? 'artist' : 'guess'}`, root,
    turn: { you: mine, name: room.players.get(artist)?.name || 'Artist', color: '#e7604e' } }),
    legacy: { kind: 'waiting', title: 'Drawing round', text: 'Open this invite in a browser to draw or guess' } });
}
function publish() { room.state({ canvas: strokes }); for (const id of room.players.keys()) show(id); }
room.on('join', ({ playerId }) => { artist ??= playerId; show(playerId); room.state({ canvas: strokes }); });
room.on('event', ({ playerId, event, payload: p }) => {
  if (!room.players.get(playerId)?.connected) return;
  if (event === 'stroke' && playerId === artist) {
    if (!Array.isArray(p.points) || !p.points.length || p.points.length > 20 || pointsLeft < p.points.length) return;
    if (p.points.some(q => !Array.isArray(q) || q.length !== 2 || q.some(v => !Number.isFinite(v) || v < 0 || v > 1))) return;
    if (!Number.isInteger(p.stroke) || p.stroke < 1 || p.stroke > 1000000) return;
    const chunk = { points: p.points.map(q => q.map(v => Math.round(v * 1000) / 1000)),
      color: colors.includes(p.color) ? p.color : colors[0], width: [2, 4, 8].includes(p.width) ? p.width : 4, stroke: p.stroke };
    const next = [...strokes, chunk];
    if (new TextEncoder().encode(JSON.stringify({ canvas: next })).length > 12000) return;
    strokes = next; pointsLeft -= p.points.length; publish();
  } else if (playerId === artist && event === 'undo') {
    const last = strokes.at(-1)?.stroke;
    if (last === undefined || (p.stroke != null && p.stroke !== last)) return;
    const removed = strokes.filter(s => s.stroke === last);
    pointsLeft = Math.min(200, pointsLeft + removed.reduce((n, s) => n + s.points.length, 0));
    strokes = strokes.filter(s => s.stroke !== last); publish();
  } else if (playerId === artist && event === 'clear') {
    strokes = []; publish(); // Clearing does not refund the ink budget.
  } else if (playerId !== artist && event === 'guess' && !solved.has(playerId)) {
    if (typeof p.text !== 'string' || p.text.length > 24) return;
    if (p.text.trim().toLowerCase() === word) { solved.add(playerId); room.feedback(playerId, 'game.win'); show(playerId); }
  }
});
export function newDrawing(nextWord = 'cactus') {
  word = String(nextWord).slice(0, 24); round++; strokes = []; pointsLeft = 200; solved.clear(); publish();
}
```

The server drawing is authoritative. The browser's same-ID canvas does not replay every remote undo into existing local strokes; its own undo tool removes the local stroke immediately. For a new round, the changed ID resets local drawing before the new shared state arrives. Add your game's guess-attempt cooldown and round timer before using this as a competitive guessing game.

## Secret role with voting

The Midnight Table pattern uses a covered role LCD, player tiles and a confirm key. Roles and votes stay in host maps. Each player gets only their own role. A vote is accepted once, for another connected player.

![Secret role and voting controller](assets/surfaces/vampire.webp)

<!-- example: voting -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { surface, row, column, lcd, keys } from '@controller-plus/sdk/surface';
export const room = await createRoom({ game: { id: 'voting-example', name: 'Secret vote' }, localControllers: false });
const roles = new Map();
export const votes = new Map();
function show(id) {
  const choices = [...room.players.values()].filter(p => p.id !== id && p.connected);
  const done = votes.has(id);
  const side = done || !choices.length ? lcd({ title: 'Vote', text: done ? 'Vote received' : 'Waiting for another player' }) : column([
    lcd({ size: 80, title: 'Vote', text: 'Choose a player' }),
    keys(choices.map(p => ({ id: p.id, label: p.name, value: p.id, toggle: 'target' })), { shape: 'tile', columns: 2 }),
    keys([{ id: 'vote', label: 'VOTE', event: 'vote', send: 'target', color: '#d93a3f' }], { shape: 'tile', size: 66 }),
  ]);
  const view = surface({ id: `vote/1/${done ? 'done' : 'open'}`, root: row([
    lcd({ title: 'Your role', text: roles.get(id), secret: true, cover: 'Hold to see your role' }), side,
  ]) });
  view.legacy = { kind: 'secret-role', title: 'Secret vote', role: roles.get(id), text: 'Choose a player',
    submitted: done, choices: choices.map(p => ({ id: p.id, label: p.name, event: 'vote' })) };
  room.view(id, view);
}
const refresh = () => { for (const id of room.players.keys()) if (roles.has(id)) show(id); };
room.on('join', ({ playerId }) => { if (!roles.has(playerId)) roles.set(playerId, roles.size ? 'villager' : 'vampire'); refresh(); });
room.on('leave', refresh);
room.on('removed', ({ playerId }) => { roles.delete(playerId); votes.delete(playerId); refresh(); });
room.on('event', ({ playerId, event, payload }) => {
  if (event !== 'vote' || votes.has(playerId) || !roles.has(playerId)) return;
  if (!room.players.get(playerId)?.connected) return;
  const target = payload.target;
  if (target === playerId || typeof target !== 'string' || !room.players.get(target)?.connected) return;
  votes.set(playerId, target); show(playerId); room.feedback(playerId, 'ui.confirm');
});
```

This demonstrates private delivery and voting, not random role assignment or a complete deduction game. Assign roles securely and freeze the eligible roster at your real round boundary. A covering animation never replaces per-player delivery.

## Code dial pad

The Signal Vault pattern separates a private clue from shared dials. Each phone chooses a dial locally on the host, then a number. Only the host checks the answer. A successful unlock replaces the pad with a held gamepad button.

![Code dial controller with clue, four dials and digits](assets/surfaces/vault.webp)

<!-- example: dials -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { surface, column, row, lcd, keys } from '@controller-plus/sdk/surface';
export const room = await createRoom({ game: { id: 'dial-example', name: 'Code dials' }, localControllers: false });
export const dials = [0, 0, 0, 0];
const selected = new Map();
const answer = [1, 2, 3, 4];
export let unlocked = false;
function show(id) {
  const index = selected.get(id) || 0;
  const root = unlocked ? column([
    lcd({ size: 96, title: 'Lock open', text: 'Hold to charge' }),
    keys([{ id: 'hold', label: 'HOLD', button: 0, color: '#d93a3f' }]),
  ]) : column([
    lcd({ size: 96, title: 'Code clue', text: 'Count from one to four', sub: 'Pick a dial, then a digit' }),
    row([
      keys(dials.map((n, i) => ({ id: `dial-${i}`, label: String(n), selected: i === index, event: 'select', payload: { index: i } })), { shape: 'screen', columns: 2 }),
      keys([1,2,3,4,5,6,7,8,9,0].map(n => ({ id: `digit-${n}`, label: String(n), event: 'dial', payload: { value: n } })), { shape: 'square', columns: 3 }),
      keys([{ id: 'open', label: 'OPEN', event: 'open' }], { shape: 'tile', size: 130 }),
    ]),
  ]);
  room.view(id, { ...surface({ id: `dials/${unlocked ? 'hold' : 'code'}`, root }),
    legacy: { kind: 'waiting', title: 'Code dials', text: 'Open this invite in a browser to use the keypad' } });
}
const refresh = () => { room.state({ dials, unlocked }); for (const id of room.players.keys()) show(id); };
room.on('join', ({ playerId }) => { if (!selected.has(playerId)) selected.set(playerId, 0); show(playerId); });
room.on('removed', ({ playerId }) => selected.delete(playerId));
room.on('event', ({ playerId, event, payload: p }) => {
  if (unlocked || !selected.has(playerId) || !room.players.get(playerId)?.connected) return;
  if (event === 'select' && Number.isInteger(p.index) && p.index >= 0 && p.index < 4) { selected.set(playerId, p.index); show(playerId); }
  if (event === 'dial' && Number.isInteger(p.value) && p.value >= 0 && p.value <= 9) { dials[selected.get(playerId)] = p.value; refresh(); }
  if (event === 'open') {
    unlocked = dials.every((n, i) => n === answer[i]);
    room.feedback(playerId, unlocked ? 'game.unlock' : 'game.warning'); refresh();
  }
});
```

For asymmetric clues, store a different clue per player as Signal Vault does. Keep the answer and other players' fragments out of public state. Read button 0 from `input` to implement the charge phase, and release it on disconnect.

## Name entry

This example asks for a game nickname with the drawn keyboard. The nickname is your game's display name; it does not rename the transport's existing roster entry. The host removes control characters, checks the length and renders it as text.

<!-- example: name-entry -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { surface, column, lcd, keyboard } from '@controller-plus/sdk/surface';
export const room = await createRoom({ game: { id: 'name-example', name: 'Choose your name' }, localControllers: false });
export const names = new Map();
function show(id) {
  if (names.has(id)) return room.view(id, { kind: 'waiting', title: 'Welcome', text: names.get(id) });
  room.view(id, { ...surface({ id: 'name/1', root: column([
    lcd({ size: 110, title: 'Your name', entry: true, sub: 'Up to 24 characters' }),
    keyboard({ language: 'auto', charset: 'text', maxLength: 24, submit: { event: 'name', label: 'JOIN' } }),
  ]) }), legacy: { kind: 'waiting', title: 'Name entry', text: 'Open this invite in a browser to enter your name' } });
}
room.on('join', ({ playerId }) => show(playerId));
room.on('removed', ({ playerId }) => {
  names.delete(playerId); room.state({ players: [...names].map(([id, name]) => ({ id, name })) });
});
room.on('event', ({ playerId, event, payload }) => {
  if (event !== 'name' || names.has(playerId) || !room.players.get(playerId)?.connected || typeof payload.text !== 'string' || payload.text.length > 128) return;
  const name = payload.text.replace(/[\p{Cc}\p{Cf}]/gu, '').trim();
  const count = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(name)].length;
  if (!count || count > 24) return;
  names.set(playerId, name);
  room.state({ players: [...names].map(([id, name]) => ({ id, name })) });
  show(playerId);
});
```

Show the returned name with `textContent` in a browser game. Keep the `playerId` for identity even when two players choose the same name. For game flow around these controllers, continue with [Recipes](recipes.md).

To check touch targets and rotation automatically, see [test touch controls and rotation](testing.md).

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
