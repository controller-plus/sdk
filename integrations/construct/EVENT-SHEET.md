# Phone Dots: the Construct sample project

Every phone that joins becomes a dot with its name. The phone's stick moves its own dot, its main button scores a
point, and only that phone gets the sound and the buzz. The second button asks that player a question on their phone
only. The project is a real Construct 3 project file, [built by a script](sample/build-project.mjs) so the source stays readable.
See [sample/README.md](sample/README.md) for how to build, open, run and export it.

## The event sheet ("Phone Dots")

`Phones` is the Controller+ phones object. `Dot` is a Text object with two instance variables, `pid` (the player ID,
such as `p1`) and `score`. `Status` is a Text object at the top of the layout. Player IDs stay the same when a phone
reconnects, so a returning player keeps their dot.

| # | Conditions | Actions |
|---|---|---|
| 1 | System: **On start of layout** | Dot: Destroy (the layout's template dot). Phones: **Open local room from credentials address** `"http://127.0.0.1:49070/host-credentials"`. Status: set text |
| 2 | Phones: **On room ready** | Phones: **Show QR overlay** `240`. Status: set text |
| 3 | Phones: **On error** | Status: set text to `"Problem: " & Phones.LastError` |
| 4 | Phones: **On player joined** | System: Create object Dot at `(40, 120 + 60 * Phones.PlayerCount)`. Dot: set `pid` to `Phones.CurrentPlayer`, set text to the player's name. Phones: **Show gamepad** to `Phones.CurrentPlayer` |
| 5 | Phones: **On action pressed** (any player, `primary`); Dot: `pid = Phones.CurrentPlayer` | Dot: add 1 to `score`, set text to name and score. Phones: **Play sound cue** `game.pickup` and **Rumble** to `Phones.CurrentPlayer` |
| 6 | Phones: **On action pressed** (any player, `secondary`) | Phones: **Show private choices** to `Phones.CurrentPlayer`: "Faster dots?", `Yes\|No` |
| 7 | Phones: **On player event** (any player, `choice`); System: `Phones.CurrentTarget = "c1"` | Phones: **Show private message** to `Phones.CurrentPlayer`: "Thanks" |
| 8 | System: **Every tick** | Dot: set X to `Dot.X + Phones.MoveX(Dot.pid) * speed * dt`, and Y likewise |
| 9 | Phones: **On player removed**; Dot: `pid = Phones.CurrentPlayer` | Dot: Destroy |

A global variable `speed` (220) is the dot speed in pixels per second. The sheet has 9 events and one comment, inside the
25 events a guest of the free edition may use.

Notes:

* `Phones.CurrentPlayer`, `CurrentPlayerName`, `CurrentAction` and `CurrentTarget` are valid only inside the trigger that
  sets them. Events 4 to 7 and 9 pick the right dot by comparing `Dot.pid` with `Phones.CurrentPlayer`.
* A player who loses their connection holds nothing: `MoveX` and `MoveY` read neutral. When the phone comes back while a
  button is still down, the add-on does not fire "On action pressed" again, so a reconnect never scores.
* The add-on keeps the host token out of the project. It reads it from your host when the game runs.

## Building the same sheet by hand

Install the add-on, create a project, add the object type **Controller+ phones** (under Platform specific) named `Phones`,
two Text objects `Dot` (with a string `pid` and a number `score` instance variable) and `Status`, and enter the events above.
[`sample/event-sheet.mjs`](sample/event-sheet.mjs) is a code version of a similar sheet that the add-on's own tests run
against a real host, in the main thread and in a Web Worker. It keeps positions in a JavaScript object instead of Text
objects, so it is not the same file as the project, but it uses the same actions, conditions and expressions.
