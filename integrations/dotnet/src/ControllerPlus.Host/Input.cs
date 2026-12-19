using System.Numerics;

namespace ControllerPlus;

/// <summary>Standard positional buttons, in wire order. South is the bottom face button.</summary>
public enum Button
{
    South = 0, East = 1, West = 2, North = 3,
    LeftShoulder = 4, RightShoulder = 5, LeftTrigger = 6, RightTrigger = 7,
    Select = 8, Start = 9, LeftStick = 10, RightStick = 11,
    DPadUp = 12, DPadDown = 13, DPadLeft = 14, DPadRight = 15,
}

/// <summary>One complete controller state. Stick Y follows the phone: positive is down.</summary>
public readonly record struct PadState(
    float LeftX, float LeftY, float RightX, float RightY,
    float LeftTrigger, float RightTrigger, ushort Down)
{
    /// <summary>True when the button is held (analog value 0.5 or more).</summary>
    public bool IsDown(Button button) => (Down & (1 << (int)button)) != 0;

    public Vector2 Left => new(LeftX, LeftY);
    public Vector2 Right => new(RightX, RightY);
}

/// <summary>
/// One player's input. Created and changed only by <see cref="HostSession.Poll"/>, so every read
/// belongs to the game thread. Presses are counted per sample, so a tap that starts and ends
/// between two game frames is still reported once.
/// </summary>
public sealed class PlayerInput
{
    private const int MaxCount = 1_000_000;
    private readonly int[] presses = new int[16];
    private readonly int[] releases = new int[16];
    private PadState state;
    private ushort pressedThisFrame;

    internal long LastSampleTicks;

    /// <summary>A detached input holding one state, for adapter and game tests that have no phone.</summary>
    public static PlayerInput FromState(PadState state)
    {
        var input = new PlayerInput();
        input.Apply(state, silent: false);
        return input;
    }

    public PadState State => state;
    public bool IsDown(Button button) => state.IsDown(button);

    /// <summary>Analog value of a button, 0 to 1. Triggers are analog; other buttons are 0 or 1.</summary>
    public float Value(Button button) => button switch
    {
        Button.LeftTrigger => state.LeftTrigger,
        Button.RightTrigger => state.RightTrigger,
        _ => IsDown(button) ? 1f : 0f,
    };

    /// <summary>Returns and clears how many times the button went down since the last call.</summary>
    public int ConsumePresses(Button button)
    {
        int value = presses[(int)button];
        presses[(int)button] = 0;
        return value;
    }

    /// <summary>Returns and clears how many times the button went up, including releases forced by a lost connection.</summary>
    public int ConsumeReleases(Button button)
    {
        int value = releases[(int)button];
        releases[(int)button] = 0;
        return value;
    }

    /// <summary>
    /// Left stick plus D-pad, diagonals limited to length 1, Y positive down (screen coordinates).
    /// <paramref name="deadzone"/> is a radius from 0 up to but not including 1.
    /// </summary>
    public Vector2 Movement(float deadzone = 0f)
    {
        if (!(deadzone >= 0f && deadzone < 1f)) throw new ArgumentOutOfRangeException(nameof(deadzone));
        var v = state.Left;
        if (state.IsDown(Button.DPadLeft)) v.X -= 1;
        if (state.IsDown(Button.DPadRight)) v.X += 1;
        if (state.IsDown(Button.DPadUp)) v.Y -= 1;
        if (state.IsDown(Button.DPadDown)) v.Y += 1;
        float length = v.Length();
        if (length <= deadzone) return Vector2.Zero;
        if (length > 1f) v /= length;
        return v;
    }

    /// <summary>
    /// A state for code that polls once per frame and compares frames: buttons pressed since the
    /// previous call count as down for this call, even when already released again.
    /// </summary>
    public PadState Frame()
    {
        var frame = state with { Down = (ushort)(state.Down | pressedThisFrame) };
        pressedThisFrame = 0;
        return frame;
    }

    /// <param name="silent">Restore held state without counting presses (recovery, replay).</param>
    internal void Apply(PadState next, bool silent)
    {
        ushort rising = (ushort)(next.Down & ~state.Down), falling = (ushort)(state.Down & ~next.Down);
        for (int i = 0; i < 16; i++)
        {
            ushort bit = (ushort)(1 << i);
            if ((falling & bit) != 0 && releases[i] < MaxCount) releases[i]++;
            if (!silent && (rising & bit) != 0)
            {
                if (presses[i] < MaxCount) presses[i]++;
                pressedThisFrame |= bit;
            }
        }
        state = next;
    }

    internal void Neutralize(bool clearPending)
    {
        Apply(default, silent: true);
        if (clearPending)
        {
            Array.Clear(presses);
            pressedThisFrame = 0;
        }
    }
}
