using System.Text.Json;

namespace ControllerPlus;

/// <summary>A seat. The ID (such as "p1") is stable for the life of the room, across reconnects.</summary>
public sealed class Player
{
    internal Player(string id, string name) { Id = id; Name = name; Input = new PlayerInput(); }
    public string Id { get; }
    public string Name { get; internal set; }
    /// <summary>False while the phone is away. The seat is kept (about five minutes) and input reads neutral.</summary>
    public bool Connected { get; internal set; }
    /// <summary>When an away seat expires, if the host said.</summary>
    public DateTimeOffset? ReservedUntil { get; internal set; }
    public PlayerInput Input { get; }
}

/// <summary>An error from the host or the connection. Fatal errors stop reconnecting.</summary>
public sealed record HostError(string Code, string Message, bool Fatal);

/// <summary>A game action sent by a phone (a vote, a guess). Check the sender and phase before acting on it.</summary>
public sealed record PlayerEventArgs(string PlayerId, string Event, JsonElement Payload);

/// <summary>A phone's answer to feedback sent with a request ID. Not proof that anything was heard or felt.</summary>
public sealed record FeedbackResultArgs(string PlayerId, string Id, string Status);

/// <summary>What a phone reports after drawing a view (diagnostic only).</summary>
public sealed record ViewResultArgs(string PlayerId, string Id, string Status);

public sealed class HostOptions
{
    /// <summary>Reconnect after a lost connection (not after fatal errors). Default true.</summary>
    public bool Reconnect { get; init; } = true;
    /// <summary>First retry delay; doubles up to five seconds.</summary>
    public TimeSpan RetryDelay { get; init; } = TimeSpan.FromMilliseconds(250);
    /// <summary>A held button with no refresh for this long is released. The host refreshes held input about every 250 ms.</summary>
    public TimeSpan StaleAfter { get; init; } = TimeSpan.FromSeconds(1);
    /// <summary>Time allowed for the connection and welcome. Default five seconds.</summary>
    public TimeSpan WelcomeTimeout { get; init; } = TimeSpan.FromSeconds(5);
    /// <summary>The connection is dropped when nothing arrives for this long (pings go out every two seconds). Default eight seconds.</summary>
    public TimeSpan SilenceTimeout { get; init; } = TimeSpan.FromSeconds(8);
}
