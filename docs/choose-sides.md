# Choose sides in a browser game

One player can use a phone and the other a controller connected to the computer. The picker is optional. It assigns two sides without changing any other game’s controls.

## Try it from a clone

![The browser picker has two open seats and a button to add phones](images/pick-sides.png)

Run `npm ci` and `node examples/pick-sides/start.mjs` at the root with Node.js 22 or newer. Open the local address it prints. Local gamepads and a split keyboard work immediately. **Add phones** opens a Controller+ room and displays an invitation. Anyone who can see that invitation can join, so keep it out of screenshots and streams.

## Add it to your game

```js
import { createRoom } from '@controller-plus/sdk/relay-host';
import { mountPicker } from '@controller-plus/sdk/picker';

const room = await createRoom({
  game: { id: 'rink', name: 'Rink' },
  maxPlayers: 2,
  localControllers: true
});
const picker = mountPicker(document.querySelector('#lobby'), { room });
function frame() {
  if (picker.playing) {
    const left = picker.input(0);
    const right = picker.input(1);
    // Read axes and buttons here, then advance the game.
  }
  requestAnimationFrame(frame);
}
frame();
```

Use the package built from this checkout with your bundler. For plain HTML see the [running example](../examples/pick-sides/index.html). Call `picker.destroy()` when leaving the scene and `room.close()` when finished with the room. To keep everything local, omit `room` and use `mountPicker(element)`.

## What the player sees

![The right seat lists Morgan and both keyboard halves. River stays on the left.](images/browser-options.png)

- A new phone or a gamepad exposed by the browser takes an unassigned side or replaces an automatic keyboard choice. Some browsers need a button press before they show a controller.
- Open a card to see its current controller and available alternatives. Stick movement leaves both assignments alone. Use the middle Swap button or the west face button to trade sides.
- **Play** keeps active players on their sides. A keyboard half stays open to new controllers until someone uses it or chooses it explicitly. A second phone can join an open side even after play starts. Swapping sides moves the players and preserves any vacancy. **Change controllers** or Escape brings the picker back. Losing a selected controller pauses play. When it comes back it gets the same side, unless someone else took it. Use the game's own state to keep the score.
- WASD and the arrow keys are two independent controls on the same keyboard. Pass `keyboard: false` to leave the keyboard to your game.

## API

Build a custom list from `picker.optionsFor(side)`. Recheck the result of `picker.choose(side, id)` on selection. It returns false if the other player has claimed that device. Use `picker.swap()` for a deliberate exchange.


`mountPicker(element, { room, keyboard, onPlay, onPause })` returns a picker. Both callbacks receive it. Read `picker.ready` and `picker.playing`. Use `picker.isOpen(0)` and `picker.isOpen(1)` to mark the sides available to newcomers. Use `get(0)` for the left player or `get(1)` for the right. Each selection has an ID, name, source and [input state](input-api.md). `choose(side, id)`, `cycle(side, step)`, `swap()`, `start()` and `reopen()` also work from your own UI.

With a room, the picker reads its player events. The room already polls local controllers by default. Set `localControllers: false` if you want phone input without physical pads. Without a room, the picker polls the browser Gamepad API itself. Gamepad support depends on the browser, device mapping and operating system.

For an existing game that combines devices on purpose, [ControllerManager](sdk-actions.md#controllermanager) can map several devices to one player. For a direct [Node host](quickstart.md), wire its player events to `SidePicker` or keep your own lobby. The ready-made browser panel takes a RelayRoom. [Unity has its own picker](puck-duel.md).
