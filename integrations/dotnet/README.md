# Controller+ for .NET

`ControllerPlus.Host` lets a .NET game use phones as controllers. It has no Unity dependency and uses only `ClientWebSocket` and `System.Text.Json`. Your game connects as the game host to the SDK's Node `ControllerHost`, which serves the phone page, QR code and phone connections. This is the same arrangement as the [Python bindings](../python/README.md). The game talks JSON wire v1 to the host over WebSocket. The route between a phone and the host (local network, relay) is the host's business. This package does not implement WebRTC or peer links, and none are claimed.

Works for MonoGame, FNA and custom engines. A MonoGame sample and an XNA-style adapter are included.

## What it does

| Need | How |
| --- | --- |
| Host authentication | `HostCredentials` (the JSON from `ControllerHost.credentials()`). The host token is never printed, logged or put in a URL. |
| Invitation and QR | `session.JoinUrl`, `QrCode.Encode(url).ToText()` for a terminal, `ToSvg()`, or draw `qr[x, y]` yourself. `InvitationChanged` fires when the link changes. |
| Seats by stable ID | `session.Players["p1"]`. The ID survives phone reconnects. Names may change. |
| Input on your thread | Nothing changes until you call `session.Poll()`. Events and input state all update there, on your game thread. |
| Release on loss | A phone or host connection that drops reads neutral at once. No stuck buttons. |
| No phantom presses | Replayed or recovered held state restores without counting a press. |
| Private views, feedback | `SetView`, `PatchSurface`, `Cue`, `Rumble`, `StopFeedback`, `Publish`. Validated and bounded before anything is sent. |
| Game actions | `ActionMap` names actions ("jump") and binds buttons. |

## Quick start

You need the .NET 10 SDK and Node 22+. From a checkout of this SDK (run `npm ci` first):

```sh
node examples/developer-host/server.mjs          # prints the host page; writes .local/developer-session.json (owner-only)
export CONTROLLER_PLUS_SESSION_FILE="$PWD/.local/developer-session.json"
dotnet run --project integrations/dotnet/samples/ConsoleGame
```

The console sample prints a QR code. Scan it with a phone camera or the Controller+ app. The stick moves a marker, A prints `jump`, B or the right trigger prints `fire` and buzzes that phone.

The same loop in your own code:

```csharp
using System.Text.Json.Nodes;
using ControllerPlus;

var credentials = HostCredentials.FromJson(File.ReadAllText(Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SESSION_FILE")!));
using var session = new HostSession(credentials);
var actions = new ActionMap().Bind("jump", Button.South).Bind("fire", Button.East, Button.RightTrigger);

session.Ready += () => Console.WriteLine(QrCode.Encode(session.JoinUrl).ToText());
session.PlayerJoined += p => session.SetView(p.Id, new JsonObject { ["kind"] = "gamepad", ["title"] = "My game" });
session.PlayerResumed += p => { /* the phone came back to its seat: restore its view */ };
session.Start();

while (running)
{
    session.Poll();                                   // once per frame, always on this thread
    foreach (var player in session.Players.Values)
    {
        if (!player.Connected) continue;              // paused seat: input is neutral
        position[player.Id] += player.Input.Movement(deadzone: 0.15f) * speed * dt;
        for (int i = actions.ConsumePresses(player.Input, "jump"); i > 0; i--) Jump(player.Id);
    }
    Draw();
}
```

Pass the credentials file path through an environment variable or a private pipe, not a command line argument. Never put the host token in game assets, logs, views or public state.

## Add the package to a game

Nothing is published. Build the package from this checkout and consume it from a local folder:

```sh
dotnet pack integrations/dotnet/src/ControllerPlus.Host -c Release -o /path/to/local-feed
dotnet add package ControllerPlus.Host --version 0.40.4 --source /path/to/local-feed
```

Or add a project reference: `dotnet add reference integrations/dotnet/src/ControllerPlus.Host`. The package has no dependencies. It includes `net8.0` and `net10.0` assemblies. The live host suite passed on each runtime.

`tests/package-consumer` restores the packed package from a folder and runs it, to check the package itself.

### MonoGame and FNA

Add `adapters/Xna/PhoneGamePads.cs` to your game (the package also carries it at `xna/PhoneGamePads.cs`; it is not compiled automatically, because games without an XNA framework would fail to build). It uses only types that MonoGame and FNA share:

```csharp
var slots = new PhoneGamePadSlots(session);          // phones take PlayerIndex.One to Four in join order
GamePadState pad = slots.GetState(PlayerIndex.One);   // in Update, after session.Poll()
if (pad.Buttons.A == ButtonState.Pressed && previous.Buttons.A == ButtonState.Released) Jump();
```

A tap that starts and ends between two frames still shows as pressed for one frame. Stick Y is flipped to the XNA convention (up is positive). `samples/MonoGamePhoneDots` is a complete MonoGame game. Build it against the MonoGame assembly you trust, referenced in place:

```sh
dotnet build integrations/dotnet/samples/MonoGamePhoneDots -p:MonoGameAssembly=/path/to/MonoGame.Framework.dll
```

Nothing from MonoGame is copied into the repository. For FNA, reference the FNA project or assembly in your own game and add the same adapter file.

## Seats, input and routing

Every message from the host names a stable player ID (`p1`, `p2`). Input is routed by that ID only: a button from `p2` can never reach `p1`'s `PlayerInput`, and commands (`SetView`, `Cue`, ...) go to exactly the seat you name. Seats are kept for about five minutes after a phone leaves (`Player.ReservedUntil`).

Reading input (all on the game thread):

| Call | Meaning |
| --- | --- |
| `IsDown(button)`, `Value(button)` | Held now. `Value` is analog for the triggers. |
| `ConsumePresses(button)` | Times the button went down since the last call. A tap between frames counts once. |
| `ConsumeReleases(button)` | Times it went up, including a release forced by a lost phone. |
| `Movement(deadzone)` | Left stick plus D-pad, diagonals limited to length 1, Y positive down. |
| `Frame()` | One state per frame for code that compares frames (used by the XNA adapter). |

Stick Y follows the phone: positive is down.

## Release, reconnect and recovery

| Event | What the game sees |
| --- | --- |
| Phone connection drops | `PlayerLeft`. Its input is neutral immediately. Held buttons produce a release. Pending presses are discarded. The seat stays in `Players` with `Connected == false`. |
| Phone returns with its resume ticket | `PlayerResumed`, same ID. Input starts neutral. A hold that continues is restored without a press. If you restarted your game while the phone was away, this is the first you hear of it, without `PlayerJoined`: add the player here too when you do not know the ID. |
| Host connection drops (host crash, network) | `Disconnected`, after every phone has been released. The session reconnects by itself, quickly at first and then slower (0.25 s up to 5 s). |
| Host connection returns | `Ready`, then `PlayerResumed` for seats that are connected again. Held buttons are restored without a press (the host replays them). Restore each phone's current view in `Ready` and `PlayerResumed`; old sounds and rumbles are not replayed. |
| Held input stops refreshing | A held button not refreshed for `StaleAfter` (default 1 s; the host refreshes about every 250 ms) is released. |
| `Remove(id)` | `PlayerLeft`, `PlayerRemoved`, then `InvitationChanged` with a new join link. Show the new QR. |
| Game reads nothing for a while (a level load) | Phones stay connected. Frames wait, up to 4 MB, which is over a minute of four players moving their sticks. A press made more than a second before `Poll` reads it is not counted. Beyond 4 MB the connection is dropped and re-established for a fresh roster, and `Error` reports `queue_overflow`. |
| Refused credentials, expired room, protocol violation | `Error` with `Fatal == true`. No retry. Start a new host and a new session. |

Commands return `false` while the session is not ready (nothing is queued for later). Invalid commands throw before anything is sent.

## Limits

Frames to the host are at most 16,384 bytes; private views at most 14,000 UTF-8 bytes; incoming frames at most 262,144 bytes, JSON text only, at most 32 levels deep. Names and IDs are length-checked. Up to 4 MB of incoming frames wait for `Poll`, and the send queue holds 256 frames. Plain `ws://` is accepted only for this computer or a private-network address. Anything else must use `wss://`, with the platform's normal certificate and host name checks (the package never disables them).

## Compatibility (what was actually tested)

| Item | Tested |
| --- | --- |
| SDK and host | This SDK's `ControllerHost` (0.40.4), wire v1 JSON. Features requested: `surface-patch`, `view-result`, `seat-lifecycle`. Not requested: `input-time`, `motion-state`, `connection-info`, binary wire format, peer links. |
| Runtime | .NET 8.0.34 and .NET 10 on macOS arm64. All 23 session checks passed on each. Windows and Linux execution remain untested. |
| Node | v22.22.0 for the host and simulated phones. |
| Phones | The SDK's own `Session` client in Node (binary input path included). No physical phone and no browser was used. |
| MonoGame | 3.8.6.1 DesktopGL: sample and adapter compile; the adapter's conversion runs against the real `GamePadState` (`--selftest`). The game window was not opened. |
| FNA | FNA 26.12 on .NET 8.0.34. The shared adapter ran with an actual FNA GamePadState and checked buttons, D-pad, stick direction and analog trigger values. |
| Hosted relay | Not tested. |

## Tests

```sh
export CONTROLLER_PLUS_SAMPLE_DLL=/path/to/built/ConsoleGame.dll   # optional: enables the sample end-to-end test
dotnet run --project integrations/dotnet/tests/ControllerPlus.Host.Tests
```

The suite starts a real Node `ControllerHost` and simulated phones for the lifecycle tests (ports 49050 to 49059 only). A small scripted server is used only for malformed or hostile host traffic that a real host never sends. Both are labelled in the test names and in the report.

## License

See `LICENSE.md`. License selection is a release decision for the SDK.

Run the FNA check against your framework assembly with `dotnet run --project tests/FnaAdapter -p:FnaAssembly=/absolute/path/to/FNA.dll` from this directory.
