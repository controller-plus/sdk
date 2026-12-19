using ControllerPlus;
using ControllerPlus.Xna;
using Microsoft.Xna.Framework.Input;
using PhoneDots;

// --selftest checks the adapter against the framework's real GamePadState without opening a window.
if (args.Contains("--selftest"))
{
    var input = PlayerInput.FromState(new PadState(0.5f, -1f, 0, 0, 0.75f, 0, (ushort)(1 << (int)Button.South | 1 << (int)Button.DPadLeft | 1 << (int)Button.RightTrigger)));
    var state = PhoneGamePad.GetState(input);
    bool ok = state.Buttons.A == ButtonState.Pressed && state.DPad.Left == ButtonState.Pressed && state.ThumbSticks.Left.Y == 1f
              && state.ThumbSticks.Left.X == 0.5f && state.Buttons.B == ButtonState.Released && state.Triggers.Left == 0.75f && state.IsConnected;
    Console.WriteLine(ok ? "adapter self-test ok" : "adapter self-test FAILED");
    return ok ? 0 : 1;
}
// Reads the host credentials privately: from a file path in the environment, never from arguments.
string? file = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SESSION_FILE");
if (string.IsNullOrEmpty(file) || !File.Exists(file))
{
    Console.Error.WriteLine("Set CONTROLLER_PLUS_SESSION_FILE to the JSON file written by your ControllerHost (credentials()).");
    return 2;
}
var credentials = HostCredentials.FromJson(File.ReadAllText(file));

using var game = new PhoneDotsGame(credentials);
game.Run();
return 0;
