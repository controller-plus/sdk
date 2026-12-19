# Controller looks

A controller owns its appearance and saved looks. Hosts learn supported choices from its existing settings report. Do not send an unreported row or option. Package versions and protocol version 1 are unchanged.

The optional choice rows are `look-body`, `look-buttons`, `look-screen`, and `look-effect`. Each has a string `value` and `options: [[value, title], ...]`. Existing hosts can ignore these rows. Existing phones keep their original `finish` row.

Body and Buttons accept a finish id. A Body row advertising `custom: "color"` also accepts lowercase `#rrggbb`. A Buttons row advertising `custom: "colors4"` accepts four lowercase colours separated by commas, in **north, east, south, west** order. Other rows do not acquire this permission. The D-pad and sticks follow the button set; own colours use the first colour for both.

Screen ids are `green`, `brick-green`, `amber`, `ice`, `paper`, and `night`. The catalogue in `web/look-mix.mjs` contains their glass and ink pairs, each above 7:1 contrast. `finish:<id>` retains that finish’s screen, bezel and backlight. A whole matched finish keeps its original ink; in a mix, retained ink below 7:1 switches to the more contrasting black or white. Effect ids are `none`, `sheen`, `neon`, `crystal`, `afterglow`, `indigo`, `galaxy`, `lava`, `synthwave`, `aurora`, and `rainbow`. Body materials and textures stay with the body. Effects draw below all controls and lettering.

Selecting a finish resets all four parts. Changing a part reports `finish: "mix"` unless all four parts exactly match another finish. The `mix` choice is a display value. To change several parts, send one settings frame so entitlement checking sees one complete candidate:

```json
{"type":"settings","set":{"look-body":"slate","look-buttons":"sunflower","look-screen":"amber","look-effect":"sheen"}}
```

Classic, Brick, Graphite, Snow, Sand, Slate and Olive remain free, in that order. Classic is the default; `classic_dual` remains a free layout alias. Other looks need Pro on that controller. A free browser previews them for four seconds and returns to its last committed look. Previews never overwrite persisted settings. Another selection restarts the timer; choosing a free finish cancels it.

A supporting controller adds its saved options first in `finish.options`, with ids `saved-1` through `saved-6`. Optional `finish.looks` metadata contains at most six objects: `{id, name, body, buttons, screen, effect}`. Names contain 1–24 printable characters. Hosts should discard invalid metadata. Applying a saved look has the same Pro check as choosing its parts.

Two optional action rows use ordinary choice-row grammar: `look-surprise` has value/option `random`; `look-save` has value/option `save`. The former chooses parts on the controller. The latter opens a name prompt there; when all six slots are used, the person chooses a replacement. No desktop-owned copy is created.

The browser uses the existing asynchronous first-party reporter for `look_mix_preview`, `look_mix_set`, `look_surprise` and `look_saved`. Mix events carry `body`, `buttons`, `screen` and `effect`; names are excluded. A Pro action from a mix preview carries `source: "mix"`.

Run `node --test tests/mix-match.test.mjs tests/mix-match-browser.test.mjs` for model, storage, menu and rendered-pixel checks. The grid samples every body and alternates button sets (the full product exceeds 2,000), then includes every curated own-colour pairing.

## Who may change a player's settings

Settings frames change things the player saved on that phone (sound, vibration, effects, looks, layout and Remote choices). The official browser controller treats them as the player's, not the game's:

- A normal game never receives the settings rows and its `settings` frames are ignored. Temporary choices for one game (its layout, modes and views) still go through the view and end with the game.
- A computer whose welcome says `settings: 1` may only ask. The phone shows "Let this computer change your controller settings?" with the actual address it connected to. Nothing is reported or applied until the player taps Allow; settings sent before that are held and applied only then. Not now drops them and ends the request: later `settings` frames on that connection are ignored.
- Allow lasts for the current connection only and lives in memory. A browser has no OS credential that proves a computer is the one allowed before, and an address or room (relay rooms included) can be reused, so nothing is saved or restored. Every new welcome, a dropped link, Disconnect, closing the page or joining another game ends the permission, and the next connection asks again.
- A welcome's `computer` field, its display name, a desktop declaration, a manifest's name or policy, or a host's own setting is never treated as the player's consent.
- Game-drawn screens, including the paired desktop's trackpad and keyboard, always keep the origin strip with the verified address and a local Disconnect, in portrait and landscape. Typing screens read `Text goes to <host>`; others read `Game at <host>`. Relay games read `Game at server <host> · game says: <name>`, where the name is the game's own claim with control and direction characters removed, cut to 24 characters.
