# surface reference

Compose a phone controller from data. Import from `@controller-plus/sdk/surface` or `/sdk/src/surface.mjs`. See [Custom controllers](custom-controllers.md) for every part option, event payload and complete game examples.

The package subpath includes TypeScript declarations. See the [support matrix](surface-support.md) for what browser, iOS and Android clients draw and handle.

## Contents

- [TypeScript](#typescript)
- [Builders](#builders)
- [Normalization](#normalization)
- [Layout helpers](#layout-helpers)
- [Compatibility helpers](#compatibility-helpers)
- [Build, inspect and select a view](#build-inspect-and-select-a-view)

## TypeScript

Import builders and types from `@controller-plus/sdk/surface`. Node types form a union with a `type` field. Key shapes, icons, tones, tools and gestures use literal unions. Unknown options fail a strict type check.

Builders return the supplied data. `normalizeSurface` returns `NormalizedSurfaceDescription | null`, with defaults filled in. Check for `null` before calling layout helpers. Number and text limits are checked at runtime.

```ts
import { surface, column, lcd, keys, type SurfaceView } from '@controller-plus/sdk/surface';

const pad: SurfaceView = surface({ id: 'rhythm/1', root: column([
  lcd({ title: 'Your score', text: '1250', size: 96 }),
  keys([
    { id: 'left', label: 'LEFT', button: 0, color: '#d93a3f' },
    { id: 'right', label: 'RIGHT', button: 1, color: '#3f6fd9' },
  ], { shape: 'paddle', columns: 2 }),
]) });
```

`npm test` runs `npm run typecheck` after the runtime tests. The strict fixtures in `tests/types.ts` and `tests/types-surface.ts` cover every package subpath. They include a four-lane rhythm pad, private views, feedback and rejected inputs. They are compiled without starting a host.

The relay-host and surface declarations resolve through the package's own types; no compatibility bridge is required.

## Builders

Builders return plain objects without validation. Options are copied into the part; use `normalizeSurface` before doing layout yourself. Hosts select a compatible view, and clients normalize it before drawing.


| Full signature | Return |
| --- | --- |
| `surface({ id, root, turn = null, accent = null, minApp = null, volumeKeys = null })` | `{ kind: 'surface', surface: { v: 1, id: String(id), root, turn?, accent? }, minApp?, volumeKeys? }`. Truthy optional fields are included. `volumeKeys: { up?, down? }` names keys by `id` that an Android phone's [volume buttons](input-api.md#volume-buttons) press too. `minApp` **does nothing yet**: nothing checks it, `viewFor` included. Use room `requires` for app gating. |
| `row(children, options = {})` | `{ type: 'row', children, ...options }`, horizontal split. |
| `column(children, options = {})` | `{ type: 'column', children, ...options }`, vertical split. |
| `spacer(options = {})` | `{ type: 'spacer', ...options }`, empty layout space. |
| `lcd(options = {})` | `{ type: 'lcd', ...options }`, screen with text, timer, entry and other indicators. |
| `keys(list, options = {})` | `{ type: 'keys', keys: list, ...options }`, tray of touch keys. |
| `canvas(options = {})` | `{ type: 'canvas', ...options }`, bounded drawing paper. |
| `keyboard(options = {})` | `{ type: 'keyboard', ...options }`, drawn text input. |
| `trackpad(options = {})` | `{ type: 'trackpad', ...options }`, relative pointer/click/scroll input. |
| `drawingTools({ colors = [], widths = [], undo = true, clear = true } = {})` | Key array: `ink-N` color toggles, `width-N` width toggles, optional undo/clear. First color and middle width start selected. |


`SURFACE_VERSION` is 1. `SURFACE_APPS` is frozen `{ ios: '1.0.0', android: '1.0.0' }`. These are feature minimums, not a claim about installed versions.

## Normalization

`normalizeSurface(input, { onWarning, strict = false } = {}): NormalizedSurfaceDescription | null` accepts the inner `{ v, id, root, turn?, accent? }`, **not** the outer view. It returns a clean copy, drops unknown nodes/options, clamps numbers and caps text at the documented bounds. Overlong display text calls `onWarning` (console warning by default) with `code: 'surface_text_too_long'`, `path`, `limit` and `length`. `SURFACE_TEXT_LIMITS` exports those bounds. Wrong version, missing root, or a wholly undrawable tree returns `null`. With `strict: true`, invalid nodes, empty/oversize groups or key trays, and exceeded depth/node budgets throw `ProtocolError` with `code: 'invalid_view'` and `path`. Host APIs use this mode before saving a full surface. The default tolerant mode drops invalid nodes. It is not a transport size validator or a sanitizer for arbitrary event payloads: a key's object `payload` is retained. Use JSON-safe trusted descriptions.

The budget is 160 nodes plus keys, depth 0–6, 12 children per group and 32 keys per tray. See [all normalized bounds](custom-controllers.md#limits). Malformed non-JSON values can still raise ordinary JavaScript errors; no custom error class is exported.

## Layout helpers

These operate on a normalized description. Rectangles are `[x, y, width, height]` in design units. The browser rotates portrait game screens before fitting them, so they use the same landscape layout and touch mapping. `surfaceFit` retains its 450-unit portrait fit for standalone callers. Landscape keeps the controller's existing design height and minimum width. Both account for safe areas. Pass `fit.scale` to `layoutSurface` so it can reserve 44 CSS pixels for keys before allocating preferred sizes; a lone action key reserves 64. A `paddle` key, such as a page key beside a display, needs 44, and a row is never lower than one whole key. Drawing-tool columns adapt to the available height. Descriptions still need to fit their key count and screen size.


| Full signature | Parameters and return |
| --- | --- |
| `surfaceFit(width, height, insets = {})` | CSS pixels and optional `{ left, right, bottom }` safe insets; returns `{ size, scale, side, bottom, corner, square }`. `square` marks a nearly square phone, such as an opened foldable. Use the same fit for layout, painting and input coordinates. |
| `surfaceBody(fit): Rect` | The controller's body, `[x, y, width, height]`: black all round it, clear of the safe areas. Every part keeps inside it. |
| `layoutSurface(desc, fit)` | `fit: { size: [W, H], side, bottom }`; returns `{ content: Rect, parts: [{ node, rect, path, menu? }] }`. Rows/columns allocate fixed sizes before weighted space. Narrow rows stack when their parts need more width. Stacked groups reserve room for their contents before sharing spare height. When a short landscape screen cannot give every part its preferred size, each part gives up its preference (a lone key's extra size, for example) down to 44 px keys before any key gets smaller. In landscape, key trays fill the body. The width that keys at their widest shape cannot use goes to an LCD, a trackpad or a lone tile in the same row. Canvas preserves aspect. `path` is child indices joined by dots. |
| `keyGrid(part, rect)` | Keys node and tray slot; returns `[{ key, rect }]`. Auto-selects columns when absent; drawing-tool trays also adapt their columns when a narrow row becomes a wide strip. Uses 12-unit inner padding and gaps. Round keys cap at 96 units, or 190 for a lone buzzer. Other keys are wide rather than square: at most 1.75 times their height for `screen`, 1.9 for `square` (1 with an icon), 3.6 for `tile` and 3.5 for `paddle`. A lone tile fills its slot. On a nearly square phone, screen keys may be a quarter taller than wide. |
| `keyboardGrid(rows, rect, { direction = 'ltr' } = {})` | Keyboard rows with optional key `width` units; returns `[{ key, rect }]` for painting and hit testing. Ordinary keys stay within a 1.3:1 aspect ratio. Wider controls retain their units. `direction` can be `'ltr'` or `'rtl'`. |
| `keyTray(part, rect): Rect` | Bounding tray around the key cluster with 12-unit padding. Empty grid returns input rect. |
| `hitSurface(layout, point)` | Return first leaf part containing `[x, y]`, or `null`. Despite the helper's name, it does not identify an individual key; use `keyGrid` for that. |
| `timerLeft(timer, receivedAt, now): number` | `timer.left` is seconds; timestamps are milliseconds. Subtract elapsed time, clamped at zero. |


The content box is the body less an edge of 14 units at the sides and 13 above and below. Include an LCD: the topmost, rightmost LCD receives the single MENU key. Excessively large fixed sizes or gaps can produce unusable layouts; normalization is not a guarantee that arbitrary trees fit. Keep controls few and inspect target screen sizes.

## Compatibility helpers


| Full signature | Behavior |
| --- | --- |
| `supportsSurfaces(app): boolean` | `true` for no app/platform, `web`, or `browser`; iOS/Android require the minimum in `SURFACE_APPS`. Unknown platforms return false. |
| `viewFor(view, app, { viewResults = false } = {})` | For a surface-capable app, strip `legacy` from a surface. For an old app, return `view.legacy` or a waiting view asking for an update. With `viewResults: true`, retain the original surface and legacy for the reporting phone to choose. For other view kinds, use `asSurface` if supported; otherwise pass through. |
| `asSurface(view)` | Convert `waiting` and `choices` into surfaces with `legacy: view`; pass other kinds through. Use 1–12 choices for an open prompt; they emit `{ target: choice.id }` under `choice.event \|\| 'choice'`. `submitted: true` replaces controls with an LCD. |


These helpers have no events or I/O. Builders and layout do not emit player input. The phone renderer emits [custom-controller events](custom-controllers.md#events-and-payloads), wrapped by your room's `event` callback.

## Build, inspect and select a view

<!-- example: surface -->
```js
import { surface, column, row, lcd, keys, canvas, keyboard, trackpad, spacer,
  drawingTools, normalizeSurface, layoutSurface, keyGrid, keyTray, hitSurface,
  timerLeft, supportsSurfaces, viewFor, asSurface, SURFACE_APPS, SURFACE_VERSION
} from '@controller-plus/sdk/surface';

const view = surface({ id: 'draw/1', root: column([
  lcd({ size: 92, title: 'Draw a star', timer: { left: 30, total: 30 } }),
  row([keys(drawingTools({ colors: ['#292d37'], widths: [2, 4, 8] }), { size: 180 }),
    canvas({ aspect: 1.5 })]),
]) });
view.legacy = { kind: 'waiting', title: 'Drawing', text: 'Use a browser to draw' };
const desc = normalizeSurface(view.surface);
const layout = layoutSurface(desc, { size: [940, 450], side: 0, bottom: 0 });
const tray = layout.parts.find(p => p.node.type === 'keys');
console.log(keyGrid(tray.node, tray.rect), keyTray(tray.node, tray.rect));
console.log(hitSurface(layout, [20, 20]), timerLeft({ left: 30 }, 1000, 2000));
console.log(viewFor(view, { platform: 'ios', version: '0.1.0' }).kind); // waiting
console.log(supportsSurfaces({ platform: 'web' }), SURFACE_APPS, SURFACE_VERSION);
console.log(asSurface({ kind: 'waiting', title: 'Lobby', text: 'Ready' }));
console.log(keyboard({ charset: 'text' }), trackpad(), spacer({ size: 20 }));
```

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)


### Immediate keyboards and LCD quick keys

Surface keyboards still collect an answer until `submit` by default. For a live keyboard,
first negotiate `surface-keyboard-live` in the player's hello and the host's welcome, then use:

```js
keyboard({ charset: 'text', input: { event: 'typing' } })
```

The renderer sends one ordinary event on each press. Its payload is either
`{ deleteBefore, text }` (replace that many preceding grapheme clusters with Unicode text)
or `{ key }`, where key is `Backspace`, `Enter`, `Tab`, `Escape`, `ArrowLeft`,
`ArrowRight`, `ArrowUp` or `ArrowDown`. Apply edits in arrival order. Replacements let the
bundled language composer update Hangul, kana and combining marks as the player types.
Spaces are sent unchanged. The LCD retains the last 64 characters; it does not stop typing
when full. Navigation ends the current composition. No typed contents are sent to analytics.
An ordinary surface key using the same input event and a `{ key }` payload operates that
keyboard too. Set `repeat: true` on Delete and arrow keys to fire on press, wait 400 ms,
then repeat every 60 ms. Repeats stop on release, leaving the key, cancellation, hiding,
loss of focus or replacement of the surface. The live keyboard's drawn Delete repeats too.

A letter with alternates commits on release. Hold it for 450 ms to show its drawn accent keys. Slide to
an alternate and release, or tap one. Releasing over the original key types the plain
letter. Assistive controls provide an ‘Alternates for …’ button and spoken labels for
each choice. The chooser stays inside the screen in every finish.

After negotiating `surface-quick`, an LCD can provide a named round event key below MENU:

```js
lcd({ title: 'Trackpad', quick: {
  id: 'type', label: 'Use keyboard', icon: 'keyboard',
  event: 'change-tool', payload: { tool: 'keyboard' }
} })
```

`icon` uses the surface glyph set, including `keyboard` and `trackpad`. Put the quick
key on the top LCD that owns MENU. `label` is spoken by assistive technology. The two
controls share the LCD's right column with separate touch targets of at least 44 points.
Provide enough height for both targets. The quick key sends an ordinary event; the host
owns authorization and the resulting view. Change the surface in the existing renderer
so switching does not insert an empty screen.

### Icons for shortcuts (`surface-icons-2`)

A key's `icon` is one of the surface glyphs: `undo`, `clear`, `check`, `cross`, `back`, `next`,
`play`, `pause`, `up`, `down`, `left`, `right`, `star`, `heart`, `eye`, `lock`, `bell`, `mic`,
`mic-off`, `speaker`, `speaker-off`, `volume-up`, `volume-down`, `plus`, `minus`, `skip-next`,
`skip-prev`, `refresh`, `gamepad`, `tab`, `home`, `camera`, `chat`, `dot`, `keyboard` and `trackpad`.

A controller that also draws the pictures shortcuts need offers `surface-icons-2`:
`search` (a magnifier), `screenshot` (viewfinder corners), `copy`, `paste` (a clipboard), `cut`
(scissors), `save`, `folder`, `windows` (four windows), `desktop` (a monitor), `code` (`</>`),
`slides` (a presentation board), `hand` (raised), `share` (a screen with an arrow), `call-end`
(a hung-up handset), `globe`, `settings` (a gear), `trash` and `music` (two notes). The list is
`SURFACE_ICONS_2` in `@controller-plus/sdk/surface`.

Send these only to a player whose session negotiated `surface-icons-2`. A controller that does
not know an icon drops it and shows the key's label instead, filling the glass, so a key never
shows a wrong picture. The desktop's Button deck sends the nearest older icon, or none, to other
phones.

These are capabilities, not app-version guesses. Older renderers ignore unknown fields.
Send a quick key only to a player that offered its feature, and give other players a
collect-and-submit keyboard. A new renderer receiving an older host's keyboard still
shows SEND and sends the original `submit` event. Existing surface-version and minimum
app-version checks remain in place.
