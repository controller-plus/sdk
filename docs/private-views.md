# Private phone views

Send each phone only the information and controls its player needs. A secret role, clue or answer belongs in that player's view. Public score and shared drawings belong in public state. Never broadcast the object containing every role.

The browser draws game screens in landscape, including surfaces and the older drawing, choices, role and keypad views. A portrait or rotation-locked phone shows that same layout turned 90 degrees, with touches mapped through the rotation. Remote remains the one-hand controller. Use full-size keys beside the main canvas or control area; inspect both 390×844 and 844×390, plus 320×568 and 932×430. Preferred panel sizes give way to usable keys, with at least 44 CSS pixels reserved for each key when the description fits.

## Contents

- [Choose a view](#choose-a-view)
- [Complete private-choice round](#complete-private-choice-round)
- [Privacy and validation](#privacy-and-validation)
- [Updates, names and reconnects](#updates-names-and-reconnects)
- [Errors and player experience](#errors-and-player-experience)

## Choose a view


| Kind | Use and fields |
| --- | --- |
| `surface` | Compose LCDs, keys, canvas, keyboard and trackpad. See [Custom controllers](custom-controllers.md). Preferred for new layouts. |
| `gamepad` | `title`, `hint`, `playerLabel`, `playerColor`, `labels: 'classic'`, `'standard'` or `'playstation'`, `completeControls`, optional [`parts`](input-api.md#choose-the-sticks-buttons-and-shoulders), `faceLabels`, `modes`, `motion`, `instruments`, `layout`, `move`, `buttons`, `start`, `captions`, [`volumeKeys`](input-api.md#volume-buttons), [`cockpit`](input-api.md#big-buttons-beside-the-pedals) and [`menu`](input-api.md#a-menu-on-the-phone). See [gamepad settings](input-api.md#gamepad-wheel-flight-and-remote). |
| `remote` | One or two named positional buttons, required `stick` boolean, optional `hand`, `playerLabel`, `playerColor`, `instruments.lcd` and [`volumeKeys`](input-api.md#volume-buttons). See [Remote](remote.md). |
| `waiting` | `title`, `text`, optional `sub`. Becomes an LCD surface on capable clients. |
| `choices` | `title`, `text`, 1–12 `choices: [{ id, label, event?, color? }]`, `submitted`, optional `status`. Sends `payload.target`; event defaults to `choice`. |
| `secret-role` | Existing role UI: `role`, `clue`, `title`, `text`, `choices`, `submitted`, `phase`, `alive`. Useful as a legacy fallback. |
| `drawing`, `keypad` | Existing Ink Heist/Signal Vault views. Prefer explicit surface parts in a new game. |
| `desktop` | Companion-controlled UI with separate desktop permissions; not a way for games to obtain system control. |


Views contain data, not HTML or executable UI code. An unknown kind does not gain a renderer automatically. Supply a known fallback where needed.

The browser draws `choices`, `secret-role`, `drawing` and `keypad` with the same LCDs and physical keys as a `surface`. They keep their older event contract: choices send `{ target }`; drawing sends `stroke` with `{ points, color, width }`, `clear` with `{}`, and `guess` with `{ text }`; keypad sends `select` with `{ index }`, `dial` with `{ index, value }`, and `submit` with `{}`. Its back key moves the local dial selection without an event, and the pulse key holds gamepad button 0. Drawing guesses retain their exact text, including spaces, up to the older form's 48-character limit. Role packets with more than twelve targets use physical page keys; paging sends no event and retains every target.

These browser views cover private readouts and release held controls when the phone goes offline or loses its connection. Returning online or receiving public state does not reactivate a stale screen: the game must send a fresh playable view. Keep the view's `id` stable for content updates that should preserve typing; change it for a new question. A role or phase change also cancels contacts from the older view. Native app renderers need the same behavior separately.

### Built-in mode displays

Gamepad, Wheel and Flight use `kind: 'gamepad'`. Remote can use a dedicated `kind: 'remote'` view or a gamepad view listing Remote in `modes`. In the included **browser controller**:


| View field | Gamepad | Wheel | Flight |
| --- | --- | --- | --- |
| `title` | Not drawn | Not drawn | Not drawn |
| `hint` | Temporary LCD message | Not drawn | Not drawn |
| `playerLabel` | The LCD's big line, in place of the name the player typed; the route and ping stay under it | The LCD's top line, in place of the name | The LCD's top line, in place of the name |
| `playerColor` | The edge around the controller glows in it | The edge around the parts glows in it | The edge around the parts glows in it |
| `instruments.lcd` | Up to three game lines in place of status lines, after a temporary message clears | Replaces input bars | Replaces input bars |
| [`cockpit`](input-api.md#big-buttons-beside-the-pedals), `instruments.charge` | Not drawn | Your one or two big buttons beside each pedal and their rings, in place of the arrows and the small buttons | The same, beside the throttle and under the right thumb |
| [`menu`](input-api.md#a-menu-on-the-phone) | A menu pad with your list | A menu pad with your list | A menu pad with your list |
| `instruments.rpm`, `shift` | Not drawn | RPM and shift lights | Not drawn |
| `instruments.stall` | Not drawn | Not drawn | STALL lamp |
| `instruments.attitude` | Not drawn | Not drawn | Aircraft horizon; otherwise shows control deflection |


**Which player am I.** Give each phone's view a `playerLabel`, the game's own name for that player, such as `'P1 RED'` (up to 16 printable ASCII characters). The browser controller shows it where the player's typed name was, in every mode, and keeps the route and ping on the Gamepad's screen. Remote shows it in place of the name and seat number. It stays until a view without it arrives. A notice that a player joined or left does not cover the game's `instruments.lcd` lines; it goes to Connection details. The iPhone app shows the label since version 1.20.0 and the Android app since 1.21.0. Older versions keep the player's own name or seat number.

```js
room.view(playerId, {
  kind: 'gamepad',
  playerLabel: 'P' + (seat + 1) + ' ' + colorName,
  playerColor: colors[seat],
  hint: 'Move with the stick',
});
```

![Four phones in one game: the edge around each controller glows teal, orange, lime or violet, and its screen says P1 TEAL, P2 ORANGE, P3 LIME or P4 VIOLET](images/player-color.webp)

*Four phones in one game. Look at the edge around each controller: it has its player's color.*

`playerColor`, such as `'#22c7b8'`, lights the edge around the controller, so everybody in the room sees whose phone is whose. It works with every kind of view, also `surface` and `remote`. Send it with each view, like `playerLabel`: a view without it brings back the grey edge. Always use the two together, because some players cannot tell every color apart. The controller keeps your color's hue and limits its brightness, so that the edge stays visible beside light and dark controllers. The browser controller has it since SDK 0.38.0, the iPhone and Android apps since version 1.27.0. In the apps, a `surface` of your own fills the whole screen, so there is no edge to light.

Use `instruments.lcd` for game messages that must appear in Wheel and Flight. Each line holds up to 20 printable ASCII characters. Remote shows these lines on its main LCD; notices use a separate status LCD. Native app rendering must be checked against the app release used by your game.

`completeControls` requests both sticks, the D-pad, shoulders, triggers and face buttons in Gamepad. `labels` suggests face lettering (the player can choose their own): `'standard'` puts A at the bottom, `'classic'` puts B there, and `'playstation'` draws the four shapes (cross at the bottom, circle right, square left, triangle on top) on controllers that can; an older controller treats it as `'classic'`, so send `faceLabels` with it when the letters matter. `faceLabels` sets the lettering, because it says what each button sends; with shapes shown, the letters `A`, `B`, `X` and `Y` are drawn as cross, circle, square and triangle. `modes` selects the initial mode for each new title/list, then preserves the player's supported choice during that game. See [gamepad settings and input mappings](input-api.md#gamepad-wheel-flight-and-remote).

For a stick plus one named action, use the [compact gamepad example](input-api.md#gamepad-wheel-flight-and-remote). New QR guests choose a name with Play or Skip; they can edit it under **MENU → Help and more → Your name**. A returning seat keeps its name and gets a welcome message on the status LCD after reload or reconnect. A top-level view `id` requests a negotiated [rendering result](protocol.md#motion-state-and-view-results), separate from game rules.

To know which phones are showing a question, give its view an `id` and listen for `view-result` (a diagnostic only: never let it decide a score):

```js
host.setView(playerId, { kind: 'choices', id: `question-${round}`, title: 'Question 3', choices });
host.on('view-result', ({ playerId, id, status }) => {
  if (id === `question-${round}`) shownOn.set(playerId, status); // 'shown', 'fallback' or 'unsupported'
});
```

## Complete private-choice round

![The quiz reveals River and the two scores after the players choose](images/private-choice.png)

In the [working quiz](../examples/private-choice/README.md), each phone submits an answer before the shared display reveals the result.

Each player chooses a route once. Only that phone receives its receipt. Public state contains the answer count, not the answers.

<!-- example: private-choices -->
```js
import { createRoom } from '@controller-plus/sdk/relay-host';
export const room = await createRoom({ game: { id: 'private-choice-example', name: 'Choose a route' }, localControllers: false });
export const answers = new Map();
function show(id) {
  room.view(id, { kind: 'choices', title: 'Choose your route', text: 'Forest or river?',
    choices: [{ id: 'forest', label: 'Forest' }, { id: 'river', label: 'River' }],
    submitted: answers.has(id), status: 'Choice received',
  });
}
room.on('join', ({ playerId }) => show(playerId));
room.on('removed', ({ playerId }) => { answers.delete(playerId); room.state({ answered: answers.size }); });
room.on('event', ({ playerId, event, payload }) => {
  if (event !== 'choice' || answers.has(playerId) || !room.players.get(playerId)?.connected) return;
  if (!['forest', 'river'].includes(payload.target)) return;
  answers.set(playerId, payload.target);
  show(playerId); room.state({ answered: answers.size });
});
```

Register handlers before inviting players. A valid phone resume keeps its ID, so `show` restores its receipt. If the host connection itself reconnects, resend current views to the connected roster; do not assume transient effects or newly attached listeners will replay.

## Privacy and validation

Keep roles, answers and private fragments in separate host maps. Construct each view from its recipient's entry. Never send all roles as hidden fields or in `legacy`; players can inspect data delivered to their phones. A covered LCD prevents casual glances, not inspection by that phone's owner.

Check identity, phase, eligible targets, one-vote rules and text/point bounds on the host. Disabled controls do not stop custom clients sending events. Reject stale actions after a phase change. Use the authenticated wrapper `playerId`, never a payload's claimed identity.

## Updates, names and reconnects

Keep a surface ID stable while updating content so typing and selection survive. Change it for a new question, form reset or role. Names are display text; use `textContent` in a browser game and IDs for membership/targeting.

Send views when interactions change. LCD timers count down locally; resend an accurate value after a pause or reconnect. Views have a 14,000-byte UTF-8 budget, including image fields and payloads.

`room.view` and `host.setView` choose compatibility through `viewFor`. The direct host keeps the last view and sends it again when the phone returns (`join` with `resumed: true`). See [host events](sdk-node-host.md#events).

## Errors and player experience

If a view is refused, keep host game state authoritative and send a simple known fallback. Check `invalid_view`, JSON size and kind. Old apps without `legacy` get an update note. Physical gamepads have no private display: exclude them from secret-screen games or offer an appropriate shared-screen alternative.

A cue can acknowledge acceptance, but also show a receipt. Players can mute sound/vibration. Continue with [voting and drawing examples](custom-controllers.md#secret-role-with-voting) or [Feedback](feedback.md).

A complete [local private-choice test](../examples/testing/private-choice.test.mjs) shows two phones with private views; see [Testing](testing.md).

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
