using System.Buffers;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;

namespace ControllerPlus;

/// <summary>Which phone output a stop request affects.</summary>
public enum FeedbackChannel { All, Sound, Vibration }

/// <summary>Builds and validates host commands. Nothing invalid is ever sent; invalid input throws before queueing.</summary>
internal static class Commands
{
    public const int MaxFrameBytes = 16384;
    public const int MaxViewBytes = 14000;

    // Words go out as they are. The writer's default turns every letter outside English into an escape,
    // and a Japanese or Russian view counted two or three times its size against the limit.
    private static readonly JsonWriterOptions Plain = new() { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping };

    public static bool ValidPlayerId(string? id) => id is { Length: > 0 and <= 64 } && id.All(c => char.IsAsciiLetterOrDigit(c) || c is '-' or '_' or '.');

    public static bool ValidFeedbackId(string? id)
    {
        if (id is not { Length: > 0 and <= 64 }) return false;
        for (int i = 0; i < id.Length; i++)
        {
            char c = id[i];
            if (char.IsAsciiLetterOrDigit(c)) continue;
            if (i > 0 && (c == '.' || c == '_' || c == '-')) continue;
            return false;
        }
        return true;
    }

    private static string Build(string command, string? playerId, Action<Utf8JsonWriter> payload)
    {
        if (playerId != null && !ValidPlayerId(playerId)) throw new ArgumentException("Invalid player ID.", nameof(playerId));
        var buffer = new ArrayBufferWriter<byte>(256);
        using (var w = new Utf8JsonWriter(buffer, Plain))
        {
            w.WriteStartObject();
            w.WriteNumber("v", 1);
            w.WriteString("type", "command");
            w.WriteString("command", command);
            w.WriteStartObject("payload");
            if (playerId != null) w.WriteString("playerId", playerId);
            payload(w);
            w.WriteEndObject();
            w.WriteEndObject();
        }
        if (buffer.WrittenCount > MaxFrameBytes) throw new ArgumentException($"The command is {buffer.WrittenCount} bytes; the limit is {MaxFrameBytes}.");
        return Encoding.UTF8.GetString(buffer.WrittenSpan);
    }

    private static JsonNode Object(JsonNode? node, string what, int maxBytes)
    {
        if (node is not JsonObject obj) throw new ArgumentException($"{what} must be a JSON object.");
        var buffer = new ArrayBufferWriter<byte>(256);
        using (var w = new Utf8JsonWriter(buffer, Plain)) obj.WriteTo(w);
        if (buffer.WrittenCount > maxBytes) throw new ArgumentException($"{what} is over {maxBytes} bytes.");
        return obj;
    }

    public static string View(string playerId, JsonNode? view)
    {
        var obj = (JsonObject)Object(view, "A view", MaxViewBytes);
        if (obj["kind"] is not JsonValue kind || !kind.TryGetValue<string>(out var k) || k.Length == 0) throw new ArgumentException("A view needs a string \"kind\".");
        if (obj["id"] is { } id && !(id is JsonValue v && v.TryGetValue<string>(out var s) && s.Length <= 64)) throw new ArgumentException("A view \"id\" is a string of at most 64 characters.");
        return Build("view", playerId, w => { w.WritePropertyName("view"); obj.WriteTo(w); });
    }

    public static string SurfacePatch(string playerId, JsonNode? patch)
    {
        var obj = (JsonObject)Object(patch, "A surface patch", MaxViewBytes);
        if (obj["surface"] is not JsonValue s || !s.TryGetValue<string>(out var id) || id.Length == 0) throw new ArgumentException("A surface patch needs a string \"surface\".");
        return Build("surface-patch", playerId, w => { w.WritePropertyName("patch"); obj.WriteTo(w); });
    }

    public static string Instruments(string playerId, JsonNode? patch)
    {
        var obj = (JsonObject)Object(patch, "An instruments patch", 2048);
        return Build("instruments", playerId, w => { w.WritePropertyName("patch"); obj.WriteTo(w); });
    }

    public static string State(JsonNode? state)
    {
        if (state is null) throw new ArgumentNullException(nameof(state));
        return Build("state", null, w => { w.WritePropertyName("state"); state.WriteTo(w); });
    }

    public static string Remove(string playerId) => Build("remove", playerId, _ => { });

    private static void Unit(float value, string name)
    {
        if (!(value >= 0f && value <= 1f)) throw new ArgumentOutOfRangeException(name, "Expected a value from 0 to 1.");
    }

    public static string Cue(string playerId, string cue, float volume, string? requestId)
    {
        if (!ValidFeedbackId(cue)) throw new ArgumentException("A cue name is 1-64 letters, digits, '.', '_' or '-'.", nameof(cue));
        Unit(volume, nameof(volume));
        if (requestId != null && !ValidFeedbackId(requestId)) throw new ArgumentException("Invalid request ID.", nameof(requestId));
        return Build("feedback", playerId, w =>
        {
            if (requestId != null) w.WriteString("id", requestId);
            w.WriteString("mode", "cue");
            w.WriteString("cue", cue);
            w.WriteNumber("volume", Math.Round(volume, 6));
        });
    }

    public static string Rumble(string playerId, float low, float high, int durationMs, string? requestId)
    {
        Unit(low, nameof(low));
        Unit(high, nameof(high));
        if (durationMs < 0 || durationMs > 5000) throw new ArgumentOutOfRangeException(nameof(durationMs), "Rumble lasts 0 to 5000 ms.");
        if (requestId != null && !ValidFeedbackId(requestId)) throw new ArgumentException("Invalid request ID.", nameof(requestId));
        return Build("feedback", playerId, w =>
        {
            if (requestId != null) w.WriteString("id", requestId);
            w.WriteString("mode", "rumble");
            w.WriteNumber("low", Math.Round(low, 6));
            w.WriteNumber("high", Math.Round(high, 6));
            w.WriteNumber("durationMs", durationMs);
        });
    }

    public static string Stop(string playerId, FeedbackChannel channel, string? requestId)
    {
        if (requestId != null && !ValidFeedbackId(requestId)) throw new ArgumentException("Invalid request ID.", nameof(requestId));
        return Build("feedback", playerId, w =>
        {
            if (requestId != null) w.WriteString("id", requestId);
            w.WriteString("mode", "stop");
            w.WriteString("channel", channel switch { FeedbackChannel.Sound => "sound", FeedbackChannel.Vibration => "vibration", _ => "all" });
        });
    }
}
