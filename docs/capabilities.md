# Capabilities and permissions

A game must distinguish a client implementation from hardware that is actually available and permitted. Keep a useful touch fallback where the game can support one.


| Capability | Current implementation | Validation limit |
| --- | --- | --- |
| Touch gamepad | Included browser controller | Used on iPhones and Android phones; automated touch tests run in headless Chrome |
| Physical controller input | Browser Gamepad API and the engine adapters | Physical-pad hardware was not tested |
| Gyroscope/accelerometer | Supported browser motion events; engine input exposes optional vectors | Real-phone axes, calibration and permissions need hardware checks |
| Remote motion controller | Browser portrait controls, pointer, CENTER, full-rate swings/flicks, hand and thumb settings | Shared vectors and synthetic browser motion checked; real sensor noise, grip and Safari permission prompts need phones |
| Connection details and reports | Browser status codes, 100 in-memory steps, optional host support email | No automatic report upload; native OS failures must arrive as notices |
| QR scanning | The phone's own camera, and the browser's scanner where secure camera access is allowed | Used with phone cameras; the in-page scanner needs a secure page and camera permission |
| Private roles, text, drawing and keypad | Built-in view renderers | Game rules and targeting have automated checks |
| Volume buttons | In the Android app they can press two of the controller's buttons. A game names the two with [`volumeKeys`](input-api.md#volume-buttons), and the phone lists `input.volume-keys` when it joins | iPhones and browsers do not hand them to a game. The SDK's part has automated checks; the buttons themselves need an Android phone |
| Phone haptics | Browser feedback and host output protocol | Strength and feel vary by phone; iPhone Safari cannot vibrate |
| Camera input for games, AR, microphone and light | Planned | Not available yet |
| Desktop pointer/keys/media | Separate companion path, outside this SDK | OS permissions and platform limits apply |


A browser's camera, motion and other APIs can require HTTPS and a user gesture. A local HTTP controller can still provide base touch input. Use the phone's normal camera to open its join QR when in-page scanning is unavailable.

## Request only what the game needs

Tell the player which capability is requested and which game/server receives the data. Camera or microphone access must not start merely because a QR was scanned. Stop capture and release output when the player leaves, backgrounds the app or revokes permission.

Do not treat a native client as permission to expose arbitrary platform APIs to third-party software. Apple/Google policy, operating-system restrictions and the client's declared capability set remain separate checks.

The SDK's extension points keep room for camera/AR, audio, light and future sensors. Unsupported features must report that result and offer the game's declared alternative; they must not silently simulate hardware output.

See [Remote](remote.md) for the fixed motion units, shared algorithm and no-motion fallback. The browser requests both Safari motion permissions inside an explicit tap and keeps touch input usable after refusal. [Status codes](status-codes.md) explains permission and connection failures for players and support.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
