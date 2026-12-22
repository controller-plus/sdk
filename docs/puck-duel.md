# Puck Duel for Unity

Play air hockey against a bot or a friend. Mix phones, regular gamepads and a shared keyboard. The first player to score five goals wins.

![A phone player bursts toward the puck against the bot](images/puck-duel-match.png)

## Open the sample

1. Use a Unity project with the Input System package. In **Edit → Project Settings → Player → Other Settings**, set **Active Input Handling** to **Input System Package (New)** or **Both**. Restart the editor if prompted.
2. In Package Manager choose **Install package from disk** (called **Add package from disk** in older editors). Select `integrations/unity/package.json` in this repository. It declares the Input System dependency.
3. Open **Controller+ Input → Samples** and import **Puck Duel**. In Assets, search for `PuckDuel`, open the scene and press **Play**.

The Mac player was built with Unity 6000.7.0f1 and Input System 6.7.0. The package minimums are not a compatibility claim for every editor and device.

## Check the phone connection

![Puck Duel’s opening screen with both sides open, the Play button and a preview QR linking to downloads](images/duel-join.png)

The QR codes in these pictures open the [Puck Duel downloads](https://controller.plus/downloads#puck-duel). To join a match, scan the code in your own game.

![The green WebRTC label beside Left shows that Mira’s phone has switched to a data channel.](images/puck-duel-webrtc.png)

The [complete project](https://github.com/controller-plus/examples/tree/main/unity/PuckDuel) includes Unity WebRTC 3.0.0. When importing the sample into your own desktop project, add `com.unity.webrtc` version `3.0.0` in Package Manager to enable the same option. Puck Duel sets `EnablePeerInput` before opening the room. It can still run without that package.

When you scan the game QR, look next to your side during a rally. **Relay** means the room server carries your input. **WebRTC** means the phone has switched to a data channel. Check the phone for **Same Wi-Fi**, **Direct** or **Nearby server**. The last of these uses TURN. Allow local network access if prompted. A hotspot can block connections between clients.

One Pro player upgrades the room’s fallback server for everyone. **Pro server** describes the room route. A guest keeps their own subscription status. Relay ping only measures the phone’s round trip to that server. [Read about routes and latency](https://controller.plus/docs/connections.html#routes-and-latency).

Hold a paddle against the puck in a corner. The puck comes off the wall at an angle, even if the bot is pressing against it. Vibration fires on contact and ends even if you keep pushing. A fresh hit or a stronger Burst can trigger a new pulse.

Look for **v1.4.3** beside the Puck Duel title or next to **Controllers** at the bottom of the rink. The number identifies the game running in that window.

## Control your speed

Move the left stick a little to line up the paddle. Push it halfway to follow the puck and to the rim to sprint. Let go to brake. Burst still makes the same short dash at any stick position. The D-pad and keyboard give full-speed directions.

With a game QR, `ControllerPlusPicker.Move(side)` keeps the strength the phone sends. With a desktop virtual pad, use the **Gamepad** profile to keep analog movement. Mapping the stick to arrow keys gives the game only pressed or released.

Puck Duel sets `GamepadDeadzone = 0.04f` on the picker for physical and virtual pads. This affects only that picker. Other games can leave the property unset for Unity’s default or raise it if a controller drifts. In `Drive`, multiply the movement vector by top speed and use its length for acceleration. Keep that length when changing direction.

## Choose sides

![Mira’s phone on the teal side and a wireless controller on the orange side](images/duel-pair.png)

Start a rally against the automatic bot. If a friend connects a gamepad that Unity recognizes, they take the open side. Your paddle stays yours, the score stays put and a fresh serve gives them time to get ready.

![The left phone player opens the right controller list. A teal outline surrounds the orange card.](images/duel-options.png)

Open **Choose controller** on either side to see the current device and available alternatives. The teal or orange border shows who is navigating. The card’s fill shows which side will change. Only **Swap** exchanges the players.

To return to solo play, press **Start** or **C**, open the other side and choose **Play vs bot**. The other controller can stay connected. To let a friend back in, choose **Open to join** or select their controller.

Tap **Burst** to dash toward the puck. A close forward hit aims for the open part of the goal. Even from far away the paddle moves toward the puck, stopping at the center line. The green meter refills in 0.72 seconds. Release and tap again for the next burst.

![Mira uses Burst from the left. The player on the gamepad defends the right goal with the score at 2 to 1.](assets/puck-duel/duel-rally.png)

## Burst

![Compact joystick and Burst](images/puck-duel-phone.png)

| Action | Phone paired with the game | Gamepad | Keyboard |
| --- | --- | --- | --- |
| Start or resume | Play or Resume | Bottom face button | Space |
| Choose a controller | Change | Top or left face button | 1 for Left, 2 for Right |
| Browse options | Left stick | Stick or D-pad | Arrow keys |
| Confirm or go back | Choose or Back | Bottom or right face button | Enter or Escape |
| Swap players | Swap | Focus the center arrows and confirm | Tab |
| Move the paddle | Left joystick | Left stick or D-pad | WASD or arrow keys |
| Burst | Burst | X or bottom face button | F or X for WASD, Right Shift for arrows |
| Pause for controllers | Start | Start | C or Escape |
| See the controls in the picker | Help | Right face button | F1 |

For a phone paired with the desktop companion as a virtual gamepad, follow the **Gamepad** column. Open the side’s options to test rumble or turn vibration off. Sound has its own switch.

Local pads and the keyboard work offline. Launch the player with `--offline` to skip opening the phone room. With a game QR, leave the phone layout on **Auto** for the left joystick. A dropped player pauses the game. Choose a replacement and resume.

Read the [local co-op UX guide](https://github.com/controller-plus/examples/blob/main/docs/local-coop-ux.md) for the choices behind the picker, code examples and tests.

## Reuse the picker

![The controls guide lists different actions for the phone on Left and the pad on Right](images/duel-help.png)

The guide names the actions for each connected device. Press **F1** in the picker to see which controls your players have.

For an optional bot, set `picker.AllowSolo = true`. In your movement loop, use `picker.IsBot(side)` to decide when to drive a paddle yourself. Use `PickBot(side)` to reserve the other side for a bot, and `OpenToJoin(side)` to allow a replacement. An automatic bot yields to a player. An explicitly selected bot stays.

For a custom UI, filter `Choices` through `CanPick(side, choice)`. A stale or occupied selection makes `Pick` return false. Only `Swap()` trades the assignments. `OwnerSide` controls the border color, while `EditingSide` controls the contents of the list. Both are negative when absent.

Use `picker.Pulse(choice, low, high, milliseconds)` for the specific player's motors. Call `Poll` every frame, including in the picker, or `RefreshDevices()` while showing a custom overlay. Stop feedback when the game loses focus and dispose the picker when the scene ends. The default picker requires two input sources.

The [picker](../integrations/unity/Runtime/ControllerPlusPicker.cs) is optional. The [panel](../integrations/unity/Runtime/ControllerPlusPickerPanel.cs) draws only when called. Add the following component beside `ControllerPlusInput` and a configured `ControllerPlusLobby`. Your own code opens the room (see [Unity setup](unity.md)). For keyboard and physical pads alone, construct `new ControllerPlusPicker()` and omit the lobby.

```csharp
using ControllerPlus;
using UnityEngine;

public sealed class ChooseSides : MonoBehaviour
{
    ControllerPlusPicker picker;
    ControllerPlusLobby lobby;
    bool picking = true;

    void Start()
    {
        lobby = GetComponent<ControllerPlusLobby>();
        if (lobby != null) lobby.ShowPairing = false;
        picker = new ControllerPlusPicker(GetComponent<ControllerPlusInput>());
    }

    void Update()
    {
        if (picker.Poll(picking)) picking = !picking;
        if (!picker.Ready) picking = true;
        if (picking) return;
        Vector2 left = picker.Move(0);
        Vector2 right = picker.Move(1);
        // Feed both vectors into your game's movement code.
    }

    void OnGUI()
    {
        if (picking && picker != null &&
            picker.Draw(new Rect(0, 0, Screen.width, Screen.height), lobby))
            picking = false;
    }

    void OnDestroy() => picker?.Dispose();
}
```

Call `Poll` once per frame. `Left` and `Right` expose each choice's ID, name, gamepad and optional phone ID. Check `IsOpen(side)` before showing a vacancy. Use `Pick(side, id)`, `Cycle(side)` and `Swap()` for custom controls. Handle `Changed` to update player labels and `RetryRequested` to retry a failed phone room. See the [complete match](../integrations/unity/Samples~/PuckDuel/PuckDuel.cs) for both.

The SDK creates a Unity gamepad for each phone. The picker matches those devices to their phone IDs so they appear only once. It does not change system input settings. Keep the game's own controller assignment code off for these two players if it would read the same devices twice.

[Browser picker](choose-sides.md) · [SDK overview](../README.md) · [SDK license](../LICENSE.md)
