// The XNA types that adapters/Xna/PhoneGamePads.cs uses, so its seats are tested without a game framework.
namespace Microsoft.Xna.Framework
{
    public enum PlayerIndex { One, Two, Three, Four }
    public record struct Vector2(float X, float Y);
}

namespace Microsoft.Xna.Framework.Input
{
    public enum ButtonState { Released, Pressed }
    [Flags] public enum Buttons { A = 1, B = 2, X = 4, Y = 8, LeftShoulder = 16, RightShoulder = 32, LeftTrigger = 64, RightTrigger = 128, Back = 256, Start = 512, LeftStick = 1024, RightStick = 2048 }
    public record struct GamePadThumbSticks(Vector2 Left, Vector2 Right);
    public record struct GamePadTriggers(float Left, float Right);
    public record struct GamePadButtons(Buttons Down) { public ButtonState A => (Down & Buttons.A) != 0 ? ButtonState.Pressed : ButtonState.Released; }
    public record struct GamePadDPad(ButtonState Up, ButtonState Down, ButtonState Left, ButtonState Right);
    public record struct GamePadState(GamePadThumbSticks ThumbSticks, GamePadTriggers Triggers, GamePadButtons Buttons, GamePadDPad DPad) { public bool IsConnected { get; } = true; }
}
