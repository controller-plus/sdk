# Puck Duel for Unity

Play air hockey against a bot or a friend. Mix phones, regular gamepads and a shared keyboard. The first player to score five goals wins.

![A phone player fires a Smash shot at the bot](images/puck-duel-match.png)

## Open the sample

1. Use a Unity project with the Input System package. In **Edit → Project Settings → Player → Other Settings**, set **Active Input Handling** to **Input System Package (New)** or **Both**. Restart the editor if prompted.
2. In Package Manager choose **Install package from disk** (called **Add package from disk** in older editors). Select `integrations/unity/package.json` in this repository. It declares the Input System dependency.
3. Open **Controller+ Input → Samples** and import **Puck Duel**. In Assets, search for `PuckDuel`, open the scene and press **Play**.

The Mac player was built with Unity 6000.7.0f1 and Input System 6.7.0. The package minimums are not a compatibility claim for every editor and device.

## Choose sides

![An arriving player has taken the open left side during a match](images/puck-duel-join.png)

Scan the QR code, press a button on a gamepad or use a keyboard. With one player, the bot takes the other side. To switch sides before the serve, tap **Swap**, tilt the stick toward the other side or press **Tab**. Choose **Play** to serve.

A second player can join at any time, even after a swap. They take the bot’s side. Both players keep their scores and get a fresh serve. Press **C** or click **Join here** above the bot’s goal to show the QR code again.

## Smash

![The compact phone controller with a joystick on the left and Smash on the right](images/puck-duel-phone.png)

Tap **Smash** as the puck reaches your half. Your paddle lunges toward it. A clean forward hit aims for the less guarded part of the goal. A miss leaves the puck alone. The meter beside your score fills in 1.6 seconds. Tap again when it turns green.

| Action | Phone | Gamepad | Keyboard |
| --- | --- | --- | --- |
| Switch sides before play | Swap | West face button | Tab |
| Start or resume | Play or Resume | Bottom face button | Space or Enter |
| Move | Left joystick | Left stick or D-pad | WASD or arrow keys |
| Smash | Smash | Bottom face button | F for WASD, Right Shift for arrows |
| Rematch | Again | Bottom face button | Space |

On the phone, leave **Menu → Layout** on **Auto** for the left joystick. To change players during play, press **C**, **Escape** or a gamepad’s **Start** button. Choose **Resume** to keep the score. **M** toggles sound.

A dropped selected controller returns the match to the picker. Reconnect or choose a replacement. A late controller can take an open side without taking an occupied paddle. The sample opens a Controller+ room for up to two phones. Local gamepads and the keyboard work without the network. Start the standalone player with `--offline` to skip the room entirely.

## Reuse the picker

For an optional bot, set `picker.AllowSolo = true`. In your movement loop, use `picker.IsBot(side)` to decide when to drive a paddle yourself. The bot never claims a device. A real player can still join the open side. The default picker requires two input sources.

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
