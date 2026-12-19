# Surface support

This page describes the browser controller shipped with this SDK. Native phone apps are separate projects; check the app release you support before relying on its rendering or permissions. The engine adapters in this repository send view data and do not draw a phone UI.

## Surface and layout

Use [surface builders](sdk-surface.md) and [part options](custom-controllers.md) for exact fields and limits. Hosts validate full views strictly; receivers can normalize older descriptions tolerantly. Layout adapts to portrait and landscape while keeping keys inside the controller shell. Rows fold when they become too narrow. Extra height goes to LCDs, paper and trackpads; keys retain their shapes.


| Feature | Browser behavior |
| --- | --- |
| Surface ID | A new ID clears typing, toggles and local drawing, and releases held controls. Keep it stable during one interaction. |
| Part/key IDs | Patch targets; use unique IDs. Layout paths locate parts without IDs. |
| MENU | The topmost, rightmost LCD gets the single MENU key. Include an LCD. |
| Turn and accent | Turn name/colour, lamp and glow; accent colours the keyboard submit key. |
| Keys | Round, square, tile, screen and paddle shapes. Held positional buttons, event keys, toggles, confirm/send and drawing tools. |
| Labels and icons | Labels wrap to at most two lines, then shrink/narrow. Screen and paddle keys can show an icon and label together; other shapes show the icon alone. |
| Fill and badges | Fill tints screen glass. Screen/paddle keys draw up to 12 badge characters, with alert/good tones and selection rings. |
| Hold/double | Hold fires at 450 ms and suppresses release. Double delays a single tap for 280 ms. |
| LCD | Plain text, local countdown, meter, tips, flash, entry, page dots and a hold-to-reveal cover. The host owns deadlines and secret delivery. |
| Canvas | One drawing surface; normalized stroke chunks, local tools, bounded ink display and shared restore/clear. |
| Keyboard | One drawn editor; text/digits/letters, RTL, Hangul composition and kana pages. |
| Trackpad | Relative move, tap, double tap, tap-then-drag, hold-to-drag, two-finger scroll and right tap; optional contact lifecycle events. No system-control authority. |
| Patches | Display-only text, meter, flash and key changes preserve typed text, strokes, held keys and semantic nodes. |


## Text and notices

LCD titles, text and supporting text have separate areas. Main/supporting text wraps, shrinks to 60%, then narrows. Short fixed parts can still be hard to read; test the smallest target screen. Use [the text limits](custom-controllers.md#limits) and keep questions short.

The controller's connection and game notices use LCD glass, fixed controls and paging/scroll keys. A real connection loss suspends private actions. When only the game host returns, an unchanged saved private screen can become usable again. See [status codes](status-codes.md) for precedence and recovery.

## Accessibility

Keys have semantic buttons with labels, badge values, selected/disabled state, keyboard activation and screen-reader actions. Hold/double keys also expose named accessible actions. LCDs expose visible text, flash, meter and countdown; timers do not announce every tick. Secret text stays out of the accessible tree while covered. Reveal/Hide actions provide a keyboard alternative to holding the glass.

## Known limits

- Key `image` is **not drawn yet**: it is accepted and no controller paints it. Supply a label/icon.
- Keyboard alternate characters are present in the data API but have no touch menu. Chinese supplies pinyin letters without Hanzi candidates. See [keyboards](sdk-keyboards.md).
- Shared nonempty canvas replacements do not overwrite existing local strokes. Restore happens into an empty local drawing; an empty shared array clears it. This is not a concurrent drawing synchronizer.
- Use one canvas, one keyboard and one entry LCD per interaction. Flash state is shared across LCDs.
- A secret cover protects against casual glances; it cannot hide delivered data from that phone's owner.
- Source and headless checks do not establish real-phone readability, native app behavior, sensor permission or physical output.

## Source map

[Builders, normalization and layout](../src/surface.mjs), [touch and editor handling](../web/surface.mjs), [painting](../web/surface-paint.mjs) and the semantic controls in the touch handler define the browser behavior. [Surface patches](../src/surface-patches.mjs) handle negotiated delivery and coalescing.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
