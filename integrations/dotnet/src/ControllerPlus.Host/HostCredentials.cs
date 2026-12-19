using System.Net;
using System.Net.Sockets;
using System.Text.Json;

namespace ControllerPlus;

/// <summary>
/// What a game needs to act as the host of a room: the WebSocket endpoint, the room ID and the
/// private host token (the shape of <c>ControllerHost.credentials()</c>). The host token grants
/// game authority. Keep it out of logs, assets, views and public state; <see cref="ToString"/> hides it.
/// </summary>
public sealed class HostCredentials
{
    public Uri Endpoint { get; }
    public string Room { get; }
    public string JoinUrl { get; }
    private readonly string hostToken;

    public HostCredentials(string endpoint, string room, string hostToken, string joinUrl = "")
    {
        if (!Uri.TryCreate(endpoint, UriKind.Absolute, out var uri) || (uri.Scheme != "ws" && uri.Scheme != "wss")
            || !string.IsNullOrEmpty(uri.UserInfo) || uri.Host.Length == 0)
            throw new ArgumentException("The endpoint must be a ws:// or wss:// URL without user information.", nameof(endpoint));
        if (uri.Scheme == "ws" && !IsLocalHost(uri.Host))
            throw new ArgumentException("A plain ws:// endpoint is only accepted for this computer or a private network address. Use wss:// for anything else.", nameof(endpoint));
        if (string.IsNullOrWhiteSpace(room) || room.Length > 64) throw new ArgumentException("Invalid room.", nameof(room));
        if (string.IsNullOrWhiteSpace(hostToken) || hostToken.Length > 512) throw new ArgumentException("Invalid host token.", nameof(hostToken));
        if (joinUrl.Length > 2048) throw new ArgumentException("Invalid join URL.", nameof(joinUrl));
        Endpoint = uri;
        Room = room;
        this.hostToken = hostToken;
        JoinUrl = joinUrl;
    }

    /// <summary>Read the JSON that <c>ControllerHost.credentials()</c> prints or writes. Extra fields are ignored.</summary>
    public static HostCredentials FromJson(string json)
    {
        using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 16 });
        var root = doc.RootElement;
        if (root.ValueKind != JsonValueKind.Object) throw new FormatException("Host credentials must be a JSON object.");
        string Get(string name, bool required = true)
        {
            if (root.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String) return value.GetString()!;
            if (required) throw new FormatException($"Host credentials are missing \"{name}\".");
            return "";
        }
        return new HostCredentials(Get("endpoint"), Get("room"), Get("hostToken"), Get("joinURL", false));
    }

    internal string Token => hostToken;

    public override string ToString() => $"HostCredentials({Endpoint.Scheme}://{Endpoint.Authority}, room {Room}, token hidden)";

    private static bool IsLocalHost(string host)
    {
        if (host.Equals("localhost", StringComparison.OrdinalIgnoreCase) || host.EndsWith(".local", StringComparison.OrdinalIgnoreCase)) return true;
        if (!IPAddress.TryParse(host.Trim('[', ']'), out var ip)) return false;
        if (IPAddress.IsLoopback(ip)) return true;
        if (ip.AddressFamily == AddressFamily.InterNetworkV6)
            return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || (ip.GetAddressBytes()[0] & 0xFE) == 0xFC;
        var b = ip.GetAddressBytes();
        return b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254);
    }
}
