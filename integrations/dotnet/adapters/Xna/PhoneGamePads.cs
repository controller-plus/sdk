// Controller+ phones as XNA-style gamepads for MonoGame and FNA.
//
// This single file uses only the XNA API that both frameworks share (Microsoft.Xna.Framework.Input).
// Add it to a game that references ControllerPlus.Host. It is compiled in this repository against
// MonoGame 3.8.6.1 (DesktopGL) and FNA 26.12 both exercise this mapping with their own GamePadState.
using ControllerPlus;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Input;

namespace ControllerPlus.Xna;

/// <summary>Turns one phone's <see cref="PlayerInput"/> into a <see cref="GamePadState"/>.</summary>
public static class PhoneGamePad
{
    /// <summary>
    /// The phone's state for this frame. Call once per Update. A tap that began and ended between two
    /// frames shows as pressed for one frame, so code that compares last and current state sees it.
    /// The stick's Y is flipped to the XNA convention (up is positive).
    /// </summary>
    public static GamePadState GetState(PlayerInput input)
    {
        PadState s = input.Frame();
        Buttons buttons = 0;
        void Map(Button from, Buttons to) { if (s.IsDown(from)) buttons |= to; }
        Map(Button.South, Buttons.A); Map(Button.East, Buttons.B); Map(Button.West, Buttons.X); Map(Button.North, Buttons.Y);
        Map(Button.LeftShoulder, Buttons.LeftShoulder); Map(Button.RightShoulder, Buttons.RightShoulder);
        Map(Button.LeftTrigger, Buttons.LeftTrigger); Map(Button.RightTrigger, Buttons.RightTrigger);
        Map(Button.Select, Buttons.Back); Map(Button.Start, Buttons.Start);
        Map(Button.LeftStick, Buttons.LeftStick); Map(Button.RightStick, Buttons.RightStick);
        ButtonState Dpad(Button b) => s.IsDown(b) ? ButtonState.Pressed : ButtonState.Released;
        return new GamePadState(
            new GamePadThumbSticks(new Vector2(s.LeftX, -s.LeftY), new Vector2(s.RightX, -s.RightY)),
            new GamePadTriggers(s.LeftTrigger, s.RightTrigger),
            new GamePadButtons(buttons),
            new GamePadDPad(Dpad(Button.DPadUp), Dpad(Button.DPadDown), Dpad(Button.DPadLeft), Dpad(Button.DPadRight)));
    }
}

/// <summary>
/// Gives up to four phones the XNA slots One to Four, in join order. A phone keeps its slot while it is
/// away, so a reconnect returns to the same <see cref="PlayerIndex"/>. A removed seat frees its slot.
/// Create it before calling <see cref="HostSession.Start"/>; slots change inside <see cref="HostSession.Poll"/>.
/// </summary>
public sealed class PhoneGamePadSlots
{
    private readonly string?[] seats = new string?[4];
    private readonly HostSession session;

    public PhoneGamePadSlots(HostSession session)
    {
        this.session = session;
        session.PlayerJoined += p => Assign(p.Id);
        session.PlayerResumed += p => Assign(p.Id); // a game that was restarted hears this first of a phone that was away
        session.PlayerRemoved += p => { int i = Array.IndexOf(seats, p.Id); if (i >= 0) seats[i] = null; };
    }

    private void Assign(string id)
    {
        if (Array.IndexOf(seats, id) >= 0) return;
        int free = Array.IndexOf(seats, null);
        if (free >= 0) seats[free] = id; // a fifth phone has no XNA slot; use HostSession.Players for it
    }

    /// <summary>The seat ID in a slot, or null.</summary>
    public string? PlayerId(PlayerIndex index) => seats[(int)index];

    /// <summary>The slot of a seat, or null when it has none.</summary>
    public PlayerIndex? Slot(string playerId) { int i = Array.IndexOf(seats, playerId); return i < 0 ? null : (PlayerIndex)i; }

    /// <summary>The state of a slot: <c>IsConnected</c> is false when no phone is present or the phone is away.</summary>
    public GamePadState GetState(PlayerIndex index)
    {
        string? id = seats[(int)index];
        if (id == null || !session.Players.TryGetValue(id, out var player) || !player.Connected) return default;
        return PhoneGamePad.GetState(player.Input);
    }
}
