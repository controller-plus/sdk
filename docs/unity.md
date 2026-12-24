# Start a Unity game

**Phones and regular gamepads** · [Unity air hockey and side picker](puck-duel.md) · [Browser picker](choose-sides.md) · [Custom input mapping](sdk-actions.md)

Making a game in Unity Spark? Spark games can't load this package. They take phones as keyboard keys through the Controller+ desktop app: see [Any game, no code](https://controller.plus/docs/no-code.html).

This page takes you from an empty project to phones controlling a Unity game, then shows how to add them to a game you already have. Each phone becomes a regular Input System `Gamepad`. You do not need the desktop companion, a Node process or a Controller+ account for the first run.

**Beta.** The package asks for Unity 2021.3 or newer and Input System 1.7.0 or newer. Those are requirements, not tested versions. What has run: a blank **Unity 6000.7.0f1** project on macOS (Apple silicon), with the package installed from its `.tgz` through Package Manager, both samples imported, and Play mode against a local host and simulated phones. A real macOS arm64 Mono player window ran the imported scene: the QR in its screenshot decoded to the room's invitation, two simulated phones and a separate normal Gamepad played independently, a phone paused and resumed, and rumble and a sound cue reached only the phone they targeted. A WebGL player from that Editor ran in headless Chrome, also with High managed stripping. Windows x64 and Linux x86_64 players were cross-built from the Mac and were not run. Not tested: other Editor versions, Intel Macs, Safari, Firefox, mobile browsers, `wss://` pages, the production relay, real phones and physical controllers. These runs used the 0.23.0 package. The newer package linked below has not been through them. Budget time to test your own target.

## Contents

- [Install the package](#install-the-package)
- [Try it: Phone Dots](#try-it-phone-dots)
- [Add phones to a game you already have](#add-phones-to-a-game-you-already-have)
- [Use your own host instead of a Controller+ room](#use-your-own-host-instead-of-a-controller-room)
- [Build a release](#build-a-release)

## Install the package

![Puck Duel in Unity with a phone on Left and a wireless gamepad on Right](assets/puck-duel/duel-rally.png)

[Play Puck Duel](https://controller.plus/downloads#puck-duel) to see a phone and a gamepad in the same Unity scene. The input picker can fill the open side when Unity recognizes a new pad.

**Prefer to start from a finished game?** Open [the complete Puck Duel Unity project](https://github.com/controller-plus/examples/tree/main/unity/PuckDuel). The package below includes it as the Puck Duel sample, along with the side picker (`ControllerPlusPicker`).

Download [controller-plus-unity-0.35.2.tgz](https://controller.plus/downloads/controller-plus-unity-0.35.2.tgz) and keep it somewhere stable (for example next to your project, outside `Assets`). The version, file name and checksum of the current release are listed in [/.well-known/controller-sdk.json](https://controller.plus/.well-known/controller-sdk.json). Then use one of these:

1. **Package Manager window (Unity 6000.7).** **Window → Package Management → Package Manager**, open the install (**+**) menu, choose **Install package from tarball…** and pick the file ([Unity's steps](https://docs.unity.com/en-us/engine/6000.7/manual/packages-list/managing-packages-window/upm-ui-actions/upm-ui-tarball)). Unity notes that the package has no signature. That is expected for a local tarball. (Unity 2021.3 labels these **Window → Package Manager** and **Add package from tarball…**. We did not run that Editor.)
2. **The manifest.** Add one line to `Packages/manifest.json`. The path is relative to the `Packages` folder: for a tarball beside the `Assets` folder it is `file:../controller-plus-unity-0.35.2.tgz`.

   ```json
   "plus.controller.input": "file:../controller-plus-unity-0.35.2.tgz"
   ```

   Unity accepts a local file only. A web address is not valid there.
3. **The installer script**, if you have the SDK archive or a checkout and prefer a command. It edits only that one manifest line, keeps the rest of the file, works with spaces in paths and can be run again:

   ```sh
   node scripts/unity-install.mjs --project "/path/to/MyGame" --tarball "/path/to/controller-plus-unity-0.35.2.tgz"
   ```

   Add `--dry-run` to see the change without writing it and `--remove` to take the line out. It also prints warnings about your Input System pin and Active Input Handling. It never changes Active Input Handling, and it leaves your Input System pin alone unless you pass `--unpin-input-system`, which removes only an old 1.x line. Close the Editor first or let it reload the manifest when it regains focus.

From a source checkout you can point at the folder instead: `--source integrations/unity`, or in Package Manager (Unity 6000.7) open the install (**+**) menu, choose **Install package from disk…** and choose `integrations/unity/package.json`. (Unity 2021.3 calls it **Add package from disk…**; we did not run that Editor.)

**The Input System.** Do not add or pin `com.unity.inputsystem` for this package. The package asks for 1.7.0 as a minimum. Unity 6000.7 ships the Input System inside the Editor (version 6.7.0) and uses it, so a blank 6000.7 project needs no entry. A project that already has a compatible Input System keeps it; the package never downgrades it. Two cases to know on 6000.7: a registry pin such as `"com.unity.inputsystem": "1.7.0"` is ignored (the Editor's 6.7.0 is used anyway), but a local copy of Input System 1.x (`"file:...inputsystem-1.7.0.tgz"` or an embedded folder) overrides it and does not compile (its Editor code uses APIs this Editor removed). Remove such a line (`--unpin-input-system` does it). Older Editors download the Input System from Unity's registry. That route is untested.

**Active Input Handling.** Phones are Input System devices. Under **Edit → Project Settings → Player → Other Settings → Active Input Handling**, choose **Input System Package (New)** or **Both**. A blank 3D project starts on the old Input Manager, which gives no phone input. The Phone Dots sample says so on screen and has an opt-in menu item, **Controller+ → Phone Dots → Use Input System (asks first)**, that sets Both after you confirm and reopens the project. Nothing else changes this setting.

## Try it: Phone Dots

1. **Window → Package Management → Package Manager** (Unity 6000.7), select **Controller+ Input**, open **Samples** and press **Import** next to **Phone Dots**. It lands in `Assets/Samples/Controller+ Input/<version>/Phone Dots`. Existing scenes and settings are not touched.
2. Open `PhoneDotsScene` from that folder (or **Controller+ → Phone Dots → Open the Phone Dots scene**). It is complete: no objects to add.
3. Press **Play**. Pressing Play here is your opt-in to open a Controller+ room: the sample asks the Controller+ relay at `https://controller.plus` for a room and shows one QR code and the join code in the top right of the Game view. The host token stays inside the running game. Nothing secret is saved in the scene. Your computer and each phone need internet access to the relay.
4. On two phones, the easy way in is the phone's own camera: scan the QR, then tap **Join in your browser** on the page it opens. No app is needed. Players who use the Controller+ app can enter the typed code there instead. The panel's caption says the same. Move a phone's left stick or D-pad: only its own numbered dot moves. Tap the bottom face button: only its score rises. The cards along the bottom name each player (Player 1, Player 2) and say Connected or Away. Disconnect a phone and return within five minutes: its dot keeps its place.

Keep the Game view focused for the first test. If the text says the room could not be opened, it names the cause and the Console has the details.

To run against a relay you operate, set `CONTROLLER_PLUS_RELAY_ORIGIN` (or the component's **Relay Origin**) to its origin before Play.

**Closing and quitting.** Leaving Play mode, destroying the object or calling `CloseRoom()` ends the room in the background; it never blocks a frame, and the package never vetoes quitting your game. One window cannot be closed from inside the game: if the whole process or the network disappears before the room has been claimed (for example the app is killed in its first moments, or the machine loses power), no cleanup can run. The hosted relay then ends a room that nobody is connected to and that has no seated players after about five minutes. Until then the room counts against the relay's limits and its invitation still works for anyone who has it.

## Add phones to a game you already have

Import the second sample, **Add phones to an existing game**. It adds a component, `PhoneSeats`, to any GameObject. It does not change your physical input, your Input Actions, your remaps or your scenes. A phone only appears as an extra `Gamepad` (so an action bound to `<Gamepad>` hears every phone and a physical pad keeps working).

A **seat ID** is the string each callback gives you. It names one player's seat and stays the same when that phone drops and comes back, so key your player objects by it. `SeatAway` means signal is lost and the seat is kept; `SeatFreed` means it is gone. Calls like `Buzz(seat)` reach only that phone.

```csharp
using System;
using System.Collections.Generic;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Phones for a game you already have. Add this to any GameObject. It does not change your physical
// input, your actions or your scenes: phones only appear as extra Gamepads.
[RequireComponent(typeof(ControllerPlusInput))]
public sealed class PhoneSeats : MonoBehaviour
{
    public event Action<string, Gamepad> SeatJoined;   // seat id, the phone's Gamepad (again after a resume)
    public event Action<string> SeatAway;              // phone left or lost signal; the seat is kept
    public event Action<string> SeatFreed;             // the seat is gone; stop tracking it

    private ControllerPlusInput hub;
    private ControllerPlusLobby lobby;
    private bool showBuiltInPanel = true;
    private readonly Dictionary<string, Gamepad> pads = new Dictionary<string, Gamepad>();

    public IReadOnlyDictionary<string, Gamepad> Pads { get { return pads; } }
    public string JoinCode { get { return lobby != null ? lobby.JoinCode : ""; } }
    public bool ShowBuiltInPanel
    {
        get { return lobby != null ? lobby.ShowPairing : showBuiltInPanel; }
        set { showBuiltInPanel = value; if (lobby != null) lobby.ShowPairing = value; }
    }
    public Texture2D QRTexture { get { return lobby != null ? lobby.QRTexture : null; } }

    private void Awake()
    {
        hub = GetComponent<ControllerPlusInput>();
        hub.ControllerJoined += (id, pad) => { pads[id] = pad; SeatJoined?.Invoke(id, pad); };
        hub.ControllerLeft += id => { pads.Remove(id); SeatAway?.Invoke(id); };
        hub.ControllerRemoved += id => { pads.Remove(id); SeatFreed?.Invoke(id); };
    }

    // Path 1: open a Controller+ room (this is the opt-in). The lobby draws one join panel (QR and code) in the top right corner.
    // To draw your own, set ShowBuiltInPanel = false and use JoinCode and QRTexture. Calling this again reuses the same lobby.
    // relayOrigin is only for a relay you operate yourself; leave it empty for Controller+.
    public bool OpenRoom(string gameId, string gameName, int maxPlayers, string relayOrigin = null)
    {
        if (lobby == null)
        {
            lobby = GetComponent<ControllerPlusLobby>();
            if (lobby == null) { lobby = gameObject.AddComponent<ControllerPlusLobby>(); lobby.ShowPairing = showBuiltInPanel; }
        }
        if (string.IsNullOrEmpty(relayOrigin)) return lobby.OpenRoom(gameId, gameName, maxPlayers);
        return lobby.OpenRoom(gameId, gameName, maxPlayers, relayOrigin);
    }

    // Path 2: a host you run yourself hands the game its credentials at run time (never store them in a scene).
    public void ConnectOwnHost(string endpoint, string room, string hostToken)
    {
        hub.Connect(endpoint, room, hostToken);
    }

    // Targeted by seat id: only that phone feels it.
    public void Buzz(string seat)
    {
        hub.Rumble(seat, 0.4f, 0.8f, 120);
        hub.PlayFeedback(seat, "ui.confirm");
    }

    // Read one phone's own controls. The seat id is stable across a phone's resume.
    public bool Pressed(string seat) { return pads.TryGetValue(seat, out var pad) && pad.added && pad.buttonSouth.wasPressedThisFrame; }
    public Vector2 Stick(string seat) { return pads.TryGetValue(seat, out var pad) && pad.added ? pad.leftStick.ReadValue() : Vector2.zero; }

    private void OnDestroy()
    {
        if (lobby != null) lobby.CloseRoom();
        if (hub != null) hub.Close();
    }
}
```

A use of it: one cube per phone. Put both components on one GameObject and press Play. The lobby draws the code and QR once, in the top right corner.

```csharp
using System.Collections.Generic;
using UnityEngine;

// Use of PhoneSeats: one cube per phone. Put this and PhoneSeats on the same GameObject, then press Play.
// Replace the cube with your own player object. The join QR and code are drawn by the lobby in the top right corner.
[RequireComponent(typeof(PhoneSeats))]
public sealed class SeatsExample : MonoBehaviour
{
    [SerializeField] private string relayOrigin = ""; // leave empty; only for a relay you run yourself
    private PhoneSeats seats;
    private readonly Dictionary<string, Transform> cubes = new Dictionary<string, Transform>();

    private void Start()
    {
        Application.runInBackground = true; // phones keep playing while another window has focus
        seats = GetComponent<PhoneSeats>();
        seats.SeatJoined += (seat, pad) =>
        {
            if (!cubes.ContainsKey(seat)) cubes[seat] = GameObject.CreatePrimitive(PrimitiveType.Cube).transform;
        };
        seats.SeatFreed += seat =>
        {
            if (cubes.TryGetValue(seat, out var cube)) { Destroy(cube.gameObject); cubes.Remove(seat); }
        };
        seats.OpenRoom("my-game", "My Game", 4, relayOrigin);
    }

    private void Update()
    {
        foreach (var entry in cubes)
        {
            Vector2 move = seats.Stick(entry.Key);
            entry.Value.position += new Vector3(move.x, 0, move.y) * (4 * Time.deltaTime);
            if (seats.Pressed(entry.Key)) seats.Buzz(entry.Key); // only this phone buzzes
        }
    }
}
```

Opening a room with `OpenRoom` is what creates it; the package opens none by itself. Both your game and each phone must be able to reach the relay. For input read from your own actions, pair each `Gamepad` with a `PlayerInput` or an `InputUser`. The same shape works with the full API in the [Unity API](integrations.md#unity): private views, readouts, feedback cues and roster events.

A phone can also be a light gun, a racket, a steering wheel, a flight stick, a keypad or a drawing pad. The package README has the [views](../integrations/unity/README.md#guns-wheels-keypads-and-private-screens), [the phone's motion](../integrations/unity/README.md#motion) and [aiming at the screen](../integrations/unity/README.md#aim-at-the-screen).

## Use your own host instead of a Controller+ room

A host you run yourself (for example the Node `ControllerHost` in this SDK) is a separate, supported path. Your game connects to it directly with credentials your host creates:

```sh
PORT=49514 PUBLIC_ORIGIN=http://192.168.1.20:49514 node examples/developer-host/server.mjs
```

Replace the example IP with the computer's Wi-Fi address. Open [the host lobby](http://127.0.0.1:49514/) to see the QR. The host writes temporary credentials to `.local/developer-session.json` in the SDK root. Keep that file private. It is a local development handoff, not something to put in a game.

In Phone Dots, set the component's **Session File** to that file, or set the `CONTROLLER_PLUS_SESSION_FILE` environment variable to its full path before starting the Editor. With a file given, the sample connects there and opens no room. In your own code call `ControllerPlusInput.Connect(endpoint, room, hostToken)` (as `PhoneSeats.ConnectOwnHost` does) with values your launcher or server hands the process at run time. If you restart the Node host it opens a new room and writes a new file; leave Play mode and enter it again.

## Build a release

Turn on **Player → Resolution and Presentation → Run In Background** in a desktop build so phones keep working when another window has focus. If phone input stops while another window has focus, set the Input System's Background Behavior to Ignore Focus (**Project Settings → Input System Package → Settings**). Never store a host token in a scene, prefab, build or public download: hand it to the running game only.

Phones stay connected while your game loads a scene. When it continues, input older than a second is skipped and the newest is used.

WebGL callbacks reach each component through a private receiver, so GameObject names do not matter: same-named or renamed objects route correctly, also under High managed stripping. WebGL cannot read a session file. It needs a runtime credential from your own server, an HTTPS-compatible socket (`wss://` from an https page) and a host that lists the page origin, for example `new ControllerHost({ ..., allowedOrigins: ['http://127.0.0.1:49091'] })`. `scripts/unity-webgl-smoke.mjs` shows a working local setup.

These checks repeat by script from the SDK root: `node scripts/unity-install-check.mjs --unity <Unity.app>/Contents/MacOS/Unity` (fresh blank project, installs the real tarball through Package Manager, imports both samples and plays the sample scene) and `node scripts/unity-smoke.mjs ...` (the Node host path). Both need a licensed Editor. A real phone, a built player, physical pads and your target OS are separate checks. See [Ship a game](shipping.md) and the [Unity API](integrations.md#unity). The [Node start page](quickstart.md) verifies phone input without Unity if setup fails.

[All start pages](index.md) · [Search developer docs](search.md) · [Ship a game](shipping.md)
