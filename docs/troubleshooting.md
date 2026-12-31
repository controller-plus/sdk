# Fix a connection

Start with the section that matches what you see. The code on the controller's screen (such as J5 or N2) is explained in [status codes](status-codes.md). Building a game? See [troubleshooting for developers](#troubleshooting-for-developers).

Quick help: [Mac first launch](#macos-blocks-the-first-launch) · [Wheel centering](#the-wheel-pulls-to-one-side) · [Android Bluetooth](#bluetooth-mode-is-missing-or-will-not-connect) · [Practice and Version](#i-cannot-find-practice-or-version)

## Contents

- [The QR opens a page but the phone does not join](#the-qr-opens-a-page-but-the-phone-does-not-join)
- [The browser cannot open its camera](#the-browser-cannot-open-its-camera)
- [The phone pairs but my installed game sees no controller](#the-phone-pairs-but-my-installed-game-sees-no-controller)
- [macOS blocks the first launch](#macos-blocks-the-first-launch)
- [The wheel pulls to one side](#the-wheel-pulls-to-one-side)
- [Flight feels tilted or too sensitive](#flight-feels-tilted-or-too-sensitive)
- [Ping is high or the orange mark appears](#ping-is-high-or-the-orange-mark-appears)
- [Mouse and keys do nothing](#mouse-and-keys-do-nothing)
- [Bluetooth mode is missing or will not connect](#bluetooth-mode-is-missing-or-will-not-connect)
- [I cannot find Practice or Version](#i-cannot-find-practice-or-version)
- [A control stays held after leaving](#a-control-stays-held-after-leaving)
- [Troubleshooting for developers](#troubleshooting-for-developers)

## The QR opens a page but the phone does not join

For a local pairing, put the phone and computer on the same reachable network. Guest Wi-Fi can block devices from talking to each other. An address containing `localhost` points to the device opening it, so it is not a usable computer address from your phone.

Scan the current QR again if the invitation expired or the host removed your seat. Use a player link, not the private host link. For a saved computer, leave its desktop app running and check **My computers** in the phone app.

## The browser cannot open its camera

Use the phone's normal camera to scan the QR. For a Controller+ computer, you can also press **ENTER CODE** and type the six characters shown under its QR. In-page cameras can require a secure page and permission. Touch controls can work without camera or motion access.

## The phone pairs but my installed game sees no controller

A game on your computer sees the phone only through the [Controller+ desktop app](https://controller.plus/downloads). On Windows, install the Xbox controller driver when the app offers it; on Mac the beta sends game keys, not a gamepad. In the desktop app, press a button and watch **Test your controls**, then pick **Gamepad**, **Arrow keys** or **WASD** for that phone and check the game's control settings. See [desktop controls](https://controller.plus/docs/desktop.html).

## macOS blocks the first launch

The Mac app from [controller.plus/downloads](https://controller.plus/downloads) is signed by All Blue LLC and notarized by Apple. The first time, macOS asks whether to open an app downloaded from the internet: choose **Open**. If it still refuses, move Controller+ to Applications, then open it from there. Keys need **Accessibility** allowed for Controller+ in System Settings; the app shows the steps.

## The wheel pulls to one side

In the included browser controller, choose **MENU → Mode → Wheel**. Use trusted HTTPS. Tilt starts automatically where the browser allows it. On iPhone, tap the wheel, allow motion and wait for the wheel to respond. Hold the phone comfortably, then tap **CENTER**. Turn off **MENU → Controls → Tilt steering** to drag the wheel instead. In the phone apps, the wheel is under **MENU → Shape**, and **MENU → Controls → Steering** switches between Tilt and Drag. See [local motion setup](local-setup.md#motion-on-iphone).

## Flight feels tilted or too sensitive

In the **browser**, choose **MENU → Mode → Flight**. Use a [trusted HTTPS page](../examples/local-common/README.md#motion-on-iphone). Tilt starts automatically where the browser allows it. On iPhone, tap the dial and allow motion. Move the phone gently and wait for a response, then hold it comfortably and tap **LEVEL**. If you decline, drag the dial. You can retry or turn tilt off in **MENU → Controls → Tilt steering**. The throttle lever stays touch controlled. While Flight is selected, **MENU → Controls** also has **Pitch** and **Sensitivity**. In the phone apps, Flight is under **MENU → Shape**, and **MENU → Controls → Flying** switches between Tilt and Drag.

## Ping is high or the orange mark appears

A dash means no current ping sample. If input stops, check the reconnect status and that the computer is still running the app.

The orange mobile-data mark means your phone is using cellular data. Switch to Wi-Fi when available. A busy local network can also be slow. Ping measures the connection round trip, not the game's total response time.

## Mouse and keys do nothing

Moving the computer's mouse and typing need the Controller+ phone app ([App Store](https://apps.apple.com/app/id6830178880), [Google Play](https://play.google.com/store/apps/details?id=controller.plus)) and your approval on the computer: open **MENU → Mouse & keys** on the phone, then allow it in the desktop app. A browser controller cannot control the computer. On a Mac, Controller+ also needs **Accessibility** allowed. See [desktop controls](https://controller.plus/docs/desktop.html#mouse-and-keyboard-control).

## Bluetooth mode is missing or will not connect

Bluetooth gamepad mode is in the Android app ([Google Play](https://play.google.com/store/apps/details?id=controller.plus)), on Android 9 and later; some phone makers remove the feature, and then the app does not offer it. iPhones cannot be Bluetooth controllers. The [pairing steps](connections.md#android-bluetooth-gamepad) are on the connections page.

## I cannot find Practice or Version

Look for the orange **PRACTICE** key on the scan screen. On the gamepad, tap the cartridge between **L** and **R**. The key disappears when you join a game. A site can also leave Practice out of its controller. To leave Practice, press the red **BACK** key from the game list.

MENU shows the version at the top. In the browser, **MENU → Help and more → Connection details** shows the route, ping and recent steps. If a game says your app is too old (code V1), update the app or use the browser controller.

## A control stays held after leaving

The host neutralizes disconnected or stale input. Your simulation must also stop applying its saved velocity or acceleration for that player. Use `disconnect` to pause, preserve the seat for resume, and delete it on `removed`. See [connection quality](connection-quality.md#pause-only-the-player-who-lost-connection). For a separate desktop app, use its input test and release-specific support instructions.

## Troubleshooting for developers

Start with the API boundary that failed: room creation, hello/welcome, input, a private view, or feedback. Attach error listeners before inviting phones. Inspect error codes and payload sizes in your development environment; never put join/resume/host credentials into shared logs or screenshots.


| Symptom | Cause to check | Fix |
| --- | --- | --- |
| createRoom rejects immediately | Missing `game.name`, invalid ID, requirements or denied room creation | Supply both ID and name; handle the rejected promise. [Creation options](sdk-relay-host.md#createroom). |
| Page opens but no welcome | Wrong advertised address/port/path, TLS mismatch, Origin refusal | Use a phone-reachable origin, compatible ws/wss and exact allowed Origin. The direct host advertises its configured `path` in both credentials and manifests; serve that same upgrade path. |
| No one can rejoin after removal | Direct-host join token rotated | Refresh the QR and link from current credentials. |
| Full room with fewer visible phones | Offline seats are kept for five minutes | Count seats, not only connected phones; `remove(playerId)` an abandoned seat (then show the new QR from `invitation`) or wait for `removed` with `expired`. |
| Resume creates a new player | Lost/stale resume ticket | Store each new welcome ticket in your custom client; do not reuse a rotated ticket. |
| Gamepad progress disappears after unplugging | Deleting on `leave` | Keep the record for the five-minute reservation. A return in the same browser slot is a resumed join; delete only on `removed`. |
| A game keeps opening the wrong mode | An old `modes` list or a changing title | List supported modes in preference order. A new title/list selects the first; the player's choice persists within the same list. |
| Resume works but callback never runs | Listening to the older `connected` event (new seats only) | Listen to `join`; it fires on return too, with `resumed: true`. |
| Host reconnects but player UI says offline | Game state did not follow the adapter's roster recovery | In Godot, use `roster_snapshot`, `roster_changed`, joined/resumed signals and typed `get_roster()`; the add-on handles recovery. See [Godot signals and roster](integrations.md#godot-4) and [the full recipe](../integrations/godot/README.md). For RelayRoom, read `room.players` when attaching listeners late; keep host connection state separate from phone presence. |
| Input stops after a second while still held | Change-only RelayRoom input fed into ControllerManager's stale timer | Store room input yourself, or use the direct host Session refresh stream via bindSession. |
| Player keeps moving after disconnect | Game retained old velocity/input | Neutralize on `disconnect`/`leave` and host-socket loss; pause only the absent entity. Delete it on `removed`. See [input lifecycle](input-api.md#held-input-and-press-edges). |
| Button label seems reversed | Game read printed letters as identity | Bind `face.south`, `face.east`, etc. See [controls](sdk-controls.md). |
| No room.off or room.kick | Wrong API name | Call the unsubscribe returned by `room.on`; use `room.remove`. Node EventEmitter hosts do have off. |
| Surface shows an update note | App predates surface minimum and no legacy supplied | Provide a functional legacy view, browser option or deliberate minimum-app gate. |
| A phone that left shows up as a player in an engine | SDK older than 0.2 replayed kept, offline seats to a newly connected engine | Update the SDK and server: engines now hear only phones connected now. |
| Typed text or selection vanishes | Surface ID changes every update | Keep ID stable during the interaction; change only when resetting round/phase. |
| MENU is missing | Surface has no LCD | Include one LCD; its topmost/rightmost instance gets MENU. |
| Surface is blank or keys are tiny | Invalid tree, dropped nodes, excessive gaps/fixed sizes | Normalize locally, inspect layout, simplify and check smallest screens. |
| Remote drawing replacement is ignored | Browser canvas only restores into empty local drawing or clears to empty | Use one artist, own authoritative drawing state, and new IDs for new rounds; do not treat shared canvas as full collaborative synchronization. |
| Image key or alternate character is absent | Normalized/data-API field is not implemented in the current touch painter | Keep label/icon fallback; do not rely on image or long-press alternates without client verification. |
| RPM/stall fields have no effect | Wrong view kind/mode, invalid value types, or an older client | Send instruments on a gamepad view; use finite RPM 0…1 and boolean shift/stall. RPM/shift drive Wheel, stall drives Flight. Keep game-screen warnings too. |
| Event is rejected | Invalid event name, non-object payload, wrong phase/target | Use protocol-safe names and validate host rules; UI disabling is not authorization. |
| invalid_view / invalid_state | Wrong kind or byte budget | Measure UTF-8 JSON bytes, including command overhead; relay values cap at 14,000 bytes. |
| Custom cue falls back | Hash, origin, WAV format, size, cache readiness or preferences | Validate final bytes/catalog and serve same-origin audio. Show a visible result. |
| Device is silent | Autoplay/permission, player preference, hardware support, rate limit | Require a player gesture for browser sound; never block game progress on feedback. |
| TypeScript rejects a documented runtime option | Wrong package entry or installed SDK version | Use the documented package export and compare the installed version with its matching reference. Every package entry ships declarations. Avoid inventing API aliases. |
| Unity cannot serialize a surface | Its current PrivateView type lacks surface fields | Use supported typed legacy views or send the surface from the Node game host; the Unity typed API needs an extension for arbitrary surfaces. |


For a useful bug report, include client platform/version, SDK version, route, error code, a minimal redacted view/event and steps to reproduce. Say whether the failure occurs in the browser, a native app or an engine. Never include a live invitation or private role dump. Network and rendering failures are different; reduce the example to one phone and one view before adding more players.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
