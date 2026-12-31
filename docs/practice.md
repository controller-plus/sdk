# Practice on the browser controller

Before joining a game, press **PRACTICE** on the scan screen. On the gamepad, tap the orange cartridge between **L** and **R**. The gamepad, wheel, flight stick and Remote each have their own small pixel games. Choose another controller in **MENU → Mode** to try its games.

Tap the left or right edge of the display to browse, then tap the middle to play. The buttons shown in the games match the signs and colours on your controller. **START** pauses and resumes a round. **MENU** and switching away from the page also suspend play. Press the red **BACK** key to return to the game list. Press it again to leave Practice.

## What your game sees

Practice runs on the phone. It takes no player slot and sends no controller input to your game. Opening a join link, scanning a code or entering one ends Practice, even while the games are loading. The Practice key stays hidden while joining or connected. Your game needs no new event handlers or protocol changes.

Best scores stay in the browser, by game and site. The controller's game sound and vibration settings apply. Tilt uses the controller's existing motion permission. Players can drag the wheel, instrument or Remote display when tilt is unavailable.

## Serving the controller

The SDK includes Practice by default. The browser fetches `web/pocket.wasm` beside `web/pocket.mjs` only when a player opens Practice. Keep them together when [serving the controller yourself](shipping.md). Once loaded, play needs no connection to a computer or game server. If the page's Content Security Policy blocks WebAssembly, the controller omits Practice.

To leave it out on a Node host, pass the setting where you already [serve the controller](quickstart.md).

```js
if (await serveControllerAssets(req, res, { practice: false })) return;
```

On a custom controller page, set the option before loading `controller.mjs`. Keep any other options you already use.

```js
window.controllerPlusOptions = { ...window.controllerPlusOptions, practice: false };
```
