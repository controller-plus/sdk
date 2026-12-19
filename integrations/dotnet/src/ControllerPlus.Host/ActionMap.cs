namespace ControllerPlus;

/// <summary>
/// Names game actions ("jump", "fire") and binds each to one or more phone buttons. Looking an action
/// up through a <see cref="PlayerInput"/> keeps the game's code about actions, not button numbers.
/// Counts follow <see cref="PlayerInput.ConsumePresses"/>: a quick tap between frames still fires once.
/// </summary>
public sealed class ActionMap
{
    private readonly Dictionary<string, Button[]> actions = new(StringComparer.Ordinal);

    /// <summary>Bind an action. Rebinding replaces. Returns this map for chaining.</summary>
    public ActionMap Bind(string action, params Button[] buttons)
    {
        if (string.IsNullOrWhiteSpace(action) || action.Length > 48) throw new ArgumentException("An action name is 1 to 48 characters.", nameof(action));
        if (buttons.Length == 0) throw new ArgumentException("Bind at least one button.", nameof(buttons));
        foreach (var b in buttons) if (!Enum.IsDefined(b)) throw new ArgumentOutOfRangeException(nameof(buttons));
        actions[action] = (Button[])buttons.Clone();
        return this;
    }

    private Button[] Get(string action) => actions.TryGetValue(action, out var b) ? b : throw new KeyNotFoundException($"No action named \"{action}\" is bound.");

    /// <summary>True while any bound button is held.</summary>
    public bool IsDown(PlayerInput input, string action) => Get(action).Any(input.IsDown);

    /// <summary>How many times the action started since the last call (clears the counts of its buttons).</summary>
    public int ConsumePresses(PlayerInput input, string action)
    {
        int total = 0;
        foreach (var b in Get(action)) total += input.ConsumePresses(b);
        return total;
    }

    /// <summary>How many times the action ended since the last call, including a release forced by a lost phone.</summary>
    public int ConsumeReleases(PlayerInput input, string action)
    {
        int total = 0;
        foreach (var b in Get(action)) total += input.ConsumeReleases(b);
        return total;
    }
}
