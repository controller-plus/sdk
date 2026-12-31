# Wheel race

A canvas 2D top-down race for two phones. GAS advances the car around a short oval; steering changes its lane, and BOOST makes it faster while its charge lasts. Complete three laps, then press START to race again. The phone shows lap, speed and a short instruction on its LCD. Its shift lights use RPM calculated from the game's speed. Starting and completing a lap send a cue and rumble.

![Two phone players on the oval track. The gas pedal controls speed and tilting changes lanes.](../../docs/images/wheel-race.png)

![A driver's phone with the brake on the left, the wheel in the middle and a black BOOST key with a red charge line beside the gas](../../docs/images/wheel-race-phone.webp)

*This race names just one button in [`cockpit`](../../docs/input-api.md#big-buttons-beside-the-pedals). The line around BOOST shows how much charge is left.*

From the SDK root, with Node 22 or newer:

```sh
node examples/wheel-race/server.mjs
```

Open [the game and QR lobby](http://127.0.0.1:49701/). There is no graphics dependency or build step. For real phones, replace this example IP with the computer's reachable Wi-Fi address:

```sh
PUBLIC_ORIGIN=http://192.168.1.20:49701 node examples/wheel-race/server.mjs
```

Open that LAN URL on the display and scan its QR with both phones. Choose **Wheel** in MENU. Slide the right GAS pedal up: it stays where you leave it, so your thumb is free to hold BOOST beside it. The left pedal brakes, and dragging the wheel steers. A gamepad steers with the left stick, gives gas with the right trigger and boosts with the bottom face button.

For tilt, follow the [trusted local HTTPS setup](../local-common/README.md#motion-on-iphone). Tilt starts automatically where the browser allows it. On iPhone, tap the wheel and allow motion when you lift your finger. Move the phone gently. Once the wheel responds, hold the phone straight and tap **CENTER**. If you decline or use plain LAN HTTP, drag the wheel to steer. You can switch tilt on or off in **MENU → Controls → Tilt steering**.

```sh
node --test examples/wheel-race/test.mjs
```

The SDK driver opens two isolated phones in one headless Chrome. Real pedal, wheel and BOOST touches change speed, distance and lane, complete a lap, update the RPM, shift and charge instruments and deliver targeted feedback. It checks leave, reload/resume with lap retention, removal, QR rotation and cleanup. Real iPhone sensors and physical feedback remain [device checks](../local-common/README.md#scratch-files-and-captures).

`server.mjs` sends the control view on `join`, then updates the LCD, RPM/shift lights and the boost's charge with `host.instruments`; the SDK merges and coalesces those patches. `client.mjs` draws the oval. Shared lifecycle handlers retain seats and reset departed input. Type `remove p1` in the terminal to free a seat; Ctrl+C stops the timer, sockets and server.
