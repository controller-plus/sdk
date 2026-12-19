using ControllerPlus;
using ControllerPlus.Xna;
using Microsoft.Xna.Framework.Input;

var flags = (ushort)((1 << (int)Button.South) | (1 << (int)Button.DPadLeft));
var phone = PlayerInput.FromState(new PadState(0.5f, -1f, 0f, 0f, 0.75f, 0f, flags));
GamePadState state = PhoneGamePad.GetState(phone);
if (!state.IsConnected || state.Buttons.A != ButtonState.Pressed ||
    state.Buttons.B != ButtonState.Released || state.DPad.Left != ButtonState.Pressed ||
    state.ThumbSticks.Left.X != 0.5f || state.ThumbSticks.Left.Y != 1f || state.Triggers.Left != 0.75f)
{
    throw new InvalidOperationException("FNA received an incorrect phone gamepad state.");
}
Console.WriteLine("FNA mapped the face button, D-pad, stick and trigger.");
