# Puck Duel for Unity

Play air hockey with two phones, regular gamepads or one shared keyboard. Mix them in any combination. The first player to score five goals wins.

![The puck moving across the rink between two players](images/puck-duel-match.png)

## Open the sample

1. Use a Unity project with the Input System package. In **Edit → Project Settings → Player → Other Settings**, set **Active Input Handling** to **Input System Package (New)** or **Both**. Restart the editor if prompted.
2. In Package Manager choose **Install package from disk** (called **Add package from disk** in older editors). Select `integrations/unity/package.json` in this repository. It declares the Input System dependency.
3. Open **Controller+ Input → Samples** and import **Puck Duel**. In Assets, search for `PuckDuel`, open the scene and press **Play**.

The Mac player was built with Unity 6000.7.0f1 and Input System 6.7.0. The package minimums are not a compatibility claim for every editor and device.

## Choose sides

![An arriving player has taken the open left side during a match](images/puck-duel-join.png)

The two cards start open. Scan the QR with a phone or connect a gamepad. Pick left or right with the stick. A second controller takes the remaining open side automatically, even after a swap or the start of play. The game names the new player, keeps the score and gives both sides time to get ready before the next serve.

**WASD** and **arrow keys** are available from the start. Each half becomes occupied when someone uses or explicitly selects it. An active player stays on their side when a new controller arrives. To add a phone from the rink, click the open side above the goal or press **C** for the QR.

The game requests a compact phone pad with an analog joystick on the left and an action button on the right. Keep **Menu → Layout → Auto** to use that layout. The game respects a manual layout override. Choose **Sides** on the phone to change players during play.

![The phone has a left joystick and a Sides key on the right](images/puck-duel-phone.png)

| Action | What to do |
| --- | --- |
| Pick left or right | Push the stick or D-pad toward that side. If another player has it, you exchange places. |
| Change devices | Click the arrows on a card. Press a key from either half of the keyboard to take it back when unused. |
| Swap sides | Click the center arrows or press Tab. |
| Play | Click Play, press Space or Enter, or press the bottom face button on a selected controller. |
| Move | Use the stick, D-pad or the keys shown over your goal. Your paddle stays on your half. |
| Change during play | Press C, Escape or Start. Pick again and choose Resume. The score stays. |
| Sound or rematch | M toggles sound. After five goals, press Space or the bottom face button. |

A dropped selected controller returns the match to the picker. Reconnect or choose a replacement. A late controller can take an open side without taking an occupied paddle. The sample opens a Controller+ room for up to two phones. Local gamepads and the keyboard work without the network. Start the standalone player with `--offline` to skip the room entirely.

## Reuse the picker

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
