using System.Collections.Concurrent;
using System.Diagnostics;
using System.Net.WebSockets;
using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Threading.Channels;

namespace ControllerPlus;

/// <summary>
/// A game's connection to its Controller+ host. A background task owns the WebSocket (bounded frames,
/// pings, reconnect). Everything the game sees changes only inside <see cref="Poll"/>, on the thread
/// that calls it, normally once per frame. Players are keyed by their stable ID. When the connection
/// or a phone is lost, input reads neutral at once. Commands may be sent from any thread.
/// </summary>
public sealed class HostSession : IDisposable
{
    private const int FramesPerPoll = 512;
    // A game that loads a level reads nothing for a while and the phones keep sending: four moving sticks are
    // about 250 frames a second. The frames wait, limited by their size.
    private const int MaxWaiting = 4 * 1024 * 1024;
    private const int MaxIncomingBytes = 262144;
    private static readonly string[] RequestedFeatures = { "surface-patch", "view-result", "seat-lifecycle" };
    private static readonly string[] FatalCodes = { "unauthorized", "invalid_resume", "room_expired", "version_mismatch", "invalid_hello" };

    private readonly record struct Incoming(int Generation, long Stamp, string Kind, string? Json, HostError? Error);
    private readonly record struct Outgoing(int Generation, string Frame);

    private readonly HostOptions options;
    private readonly ConcurrentQueue<Incoming> queue = new();
    private int waiting; // characters of the frames in the queue
    private readonly Channel<Outgoing> outgoing = Channel.CreateBounded<Outgoing>(new BoundedChannelOptions(256) { FullMode = BoundedChannelFullMode.Wait, SingleReader = true });
    private readonly CancellationTokenSource stop = new();
    private readonly Dictionary<string, Player> players = new();
    private readonly Dictionary<string, (PadState State, long Stamp)> pending = new();
    private Task? loop;
    private int activeGeneration;       // IO side: generation of the open, authenticated connection
    private volatile int readyGeneration; // game side: generation whose roster has arrived
    private int welcomedGeneration;
    private bool rosterSeen;
    private int ownerThread;
    private bool disposed;
    private HashSet<string> features = new();
    private string joinUrl;

    public HostSession(HostCredentials credentials, HostOptions? options = null)
    {
        Credentials = credentials ?? throw new ArgumentNullException(nameof(credentials));
        this.options = options ?? new HostOptions();
        if (this.options.StaleAfter < TimeSpan.FromMilliseconds(250) || this.options.StaleAfter > TimeSpan.FromSeconds(10)) throw new ArgumentOutOfRangeException(nameof(options), "StaleAfter must be 0.25 to 10 seconds.");
        if (this.options.RetryDelay <= TimeSpan.Zero || this.options.RetryDelay > TimeSpan.FromSeconds(30)) throw new ArgumentOutOfRangeException(nameof(options), "RetryDelay must be above 0 and at most 30 seconds.");
        joinUrl = credentials.JoinUrl;
    }

    public HostCredentials Credentials { get; }
    /// <summary>True from the first roster of a connection until it is lost. Phones read neutral otherwise.</summary>
    public bool IsReady => readyGeneration != 0 && readyGeneration == Volatile.Read(ref activeGeneration);
    /// <summary>The current player invitation (join link). Changes after <c>remove</c> or when the host rotates it.</summary>
    public string JoinUrl => joinUrl;
    /// <summary>Extensions the host accepted on this connection (empty with an older host).</summary>
    public IReadOnlySet<string> Features => features;
    /// <summary>All known seats, connected or kept for a phone that is away. Read on the game thread.</summary>
    public IReadOnlyDictionary<string, Player> Players => players;

    /// <summary>The host connection was authenticated and its first roster arrived. Restore each player's current view here.</summary>
    public event Action? Ready;
    /// <summary>The host connection was lost. Every phone has already been released.</summary>
    public event Action? Disconnected;
    public event Action<Player>? PlayerJoined;
    /// <summary>A phone went away. Its seat is kept; input is neutral. Pause or wait for <see cref="PlayerResumed"/>.</summary>
    public event Action<Player>? PlayerLeft;
    public event Action<Player>? PlayerResumed;
    /// <summary>A seat is gone for good. Its <see cref="Player.Input"/> is neutral.</summary>
    public event Action<Player>? PlayerRemoved;
    public event Action<string>? InvitationChanged;
    public event Action<PlayerEventArgs>? PlayerEvent;
    public event Action<FeedbackResultArgs>? FeedbackResult;
    public event Action<ViewResultArgs>? ViewResult;
    public event Action<HostError>? Error;

    /// <summary>Start the background connection. Subscribe to events first. Safe to call twice.</summary>
    public void Start()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        if (loop != null) return;
        loop = Task.Run(RunAsync);
    }

    // ---- game thread ----------------------------------------------------------------------

    /// <summary>
    /// Apply everything received since the last call (up to 512 frames), raise events in order, and
    /// release held input that stopped refreshing. Call from one thread only. Returns frames handled.
    /// </summary>
    public int Poll()
    {
        ObjectDisposedException.ThrowIf(disposed, this);
        int me = Environment.CurrentManagedThreadId;
        if (Interlocked.CompareExchange(ref ownerThread, me, 0) is int owner && owner != 0 && owner != me)
            throw new InvalidOperationException("Poll must always be called from the same (game) thread.");
        int handled = 0;
        while (handled < FramesPerPoll && Take(out var message))
        {
            handled++;
            try { Handle(message); }
            catch (Exception e) when (e is JsonException or InvalidOperationException or KeyNotFoundException or FormatException)
            {
                Raise(new HostError("invalid_frame", "A host frame was not understood and was ignored: " + e.Message, false));
            }
        }
        ExpireStale();
        return handled;
    }

    private bool Take(out Incoming message)
    {
        if (!queue.TryDequeue(out message)) return false;
        if (message.Json != null) Interlocked.Add(ref waiting, -message.Json.Length);
        return true;
    }

    private void Raise(HostError error) => Error?.Invoke(error);

    private void Handle(Incoming message)
    {
        if (message.Kind == "error") { Raise(message.Error!); return; }
        if (message.Kind == "lost")
        {
            if (message.Generation == welcomedGeneration) Disconnect();
            return;
        }
        if (message.Generation < welcomedGeneration) return;
        using var doc = JsonDocument.Parse(message.Json!, new JsonDocumentOptions { MaxDepth = 32 });
        var root = doc.RootElement;
        string type = root.GetProperty("type").GetString()!;
        if (type == "welcome")
        {
            Disconnect();
            welcomedGeneration = message.Generation;
            features = new HashSet<string>();
            if (root.TryGetProperty("features", out var f) && f.ValueKind == JsonValueKind.Array)
                foreach (var x in f.EnumerateArray().Take(32))
                    if (x.ValueKind == JsonValueKind.String && Array.IndexOf(RequestedFeatures, x.GetString()) >= 0) features.Add(x.GetString()!);
            return;
        }
        if (message.Generation != welcomedGeneration) return;
        switch (type)
        {
            case "state": Reconcile(root, message.Generation); break;
            case "device-input": OnInput(root, message.Stamp); break;
            case "device-left": OnLeft(root); break;
            case "join-token": OnInvitation(root); break;
            case "player-event": OnPlayerEvent(root); break;
            case "view-result": OnViewResult(root); break;
        }
    }

    private static string? Str(JsonElement e, string name, int max)
        => e.TryGetProperty(name, out var v) && v.ValueKind == JsonValueKind.String && v.GetString() is { } s && s.Length <= max ? s : null;

    private void Reconcile(JsonElement root, int generation)
    {
        var list = root.GetProperty("room").GetProperty("players");
        if (list.ValueKind != JsonValueKind.Array || list.GetArrayLength() > 256) throw new FormatException("Invalid roster.");
        var seen = new HashSet<string>();
        var raised = new List<(int Order, Player Player, string Kind)>();
        foreach (var entry in list.EnumerateArray())
        {
            string? id = Str(entry, "id", 64), name = Str(entry, "name", 200);
            if (!Commands.ValidPlayerId(id) || name == null) continue;
            bool connected = entry.TryGetProperty("connected", out var c) && c.ValueKind == JsonValueKind.True;
            seen.Add(id!);
            DateTimeOffset? until = entry.TryGetProperty("reservedUntil", out var r) && r.ValueKind == JsonValueKind.Number && r.TryGetInt64(out var ms) && ms > 0 && ms < 253402300799000
                ? DateTimeOffset.FromUnixTimeMilliseconds(ms) : null;
            if (!players.TryGetValue(id!, out var player))
            {
                player = players[id!] = new Player(id!, name) { ReservedUntil = until };
                if (connected) { player.Connected = true; PlayerJoined?.Invoke(player); }
                continue;
            }
            player.Name = name;
            player.ReservedUntil = until;
            if (connected && !player.Connected) { player.Connected = true; PlayerResumed?.Invoke(player); }
            else if (!connected && player.Connected) Leave(player);
        }
        foreach (var gone in players.Values.Where(p => !seen.Contains(p.Id)).ToList()) Remove(gone);
        if (!rosterSeen)
        {
            rosterSeen = true;
            readyGeneration = generation;
            // Held state that existed before this connection is restored without presses.
            foreach (var (id, sample) in pending)
                if (players.TryGetValue(id, out var p) && p.Connected) { p.Input.Apply(sample.State, silent: true); p.Input.LastSampleTicks = sample.Stamp; }
            pending.Clear();
            Ready?.Invoke();
        }
    }

    private void Leave(Player player)
    {
        player.Input.Neutralize(clearPending: true);
        if (!player.Connected) return;
        player.Connected = false;
        PlayerLeft?.Invoke(player);
    }

    private void Remove(Player player)
    {
        Leave(player);
        player.ReservedUntil = null;
        players.Remove(player.Id);
        PlayerRemoved?.Invoke(player);
    }

    private static bool Vector(JsonElement e, string name, int length, double low, double high, Span<float> into)
    {
        if (!e.TryGetProperty(name, out var v) || v.ValueKind != JsonValueKind.Array || v.GetArrayLength() != length) return false;
        int i = 0;
        foreach (var x in v.EnumerateArray())
        {
            if (x.ValueKind != JsonValueKind.Number || !x.TryGetDouble(out var d) || !double.IsFinite(d) || d < low || d > high) return false;
            into[i++] = (float)d;
        }
        return true;
    }

    private void OnInput(JsonElement root, long stamp)
    {
        string? id = Str(root, "playerId", 64);
        if (!Commands.ValidPlayerId(id) || !root.TryGetProperty("input", out var input)) return;
        Span<float> axes = stackalloc float[4], buttons = stackalloc float[16];
        if (!Vector(input, "axes", 4, -1, 1, axes) || !Vector(input, "buttons", 16, 0, 1, buttons)) { Raise(new HostError("invalid_input", "Input outside the protocol range was ignored.", false)); return; }
        ushort down = 0;
        for (int i = 0; i < 16; i++) if (buttons[i] >= 0.5f) down |= (ushort)(1 << i);
        var state = new PadState(axes[0], axes[1], axes[2], axes[3], buttons[6], buttons[7], down);
        bool recovered = root.TryGetProperty("recovered", out var r) && r.ValueKind == JsonValueKind.True;
        if (!rosterSeen)
        {
            if (pending.Count < 256) pending[id!] = (state, stamp);
            return;
        }
        if (!players.TryGetValue(id!, out var player))
        {
            player = players[id!] = new Player(id!, Str(root, "name", 200) ?? id!) { Connected = true };
            PlayerJoined?.Invoke(player);
        }
        else if (!player.Connected)
        {
            player.Connected = true;
            PlayerResumed?.Invoke(player);
        }
        // Input that waited more than a second still sets the controls, but its presses are not counted.
        bool old = Stopwatch.GetTimestamp() - stamp > Stopwatch.Frequency;
        player.Input.Apply(state, silent: recovered || old);
        player.Input.LastSampleTicks = stamp;
    }

    private void OnLeft(JsonElement root)
    {
        string? id = Str(root, "playerId", 64);
        if (id == null) return;
        pending.Remove(id);
        if (!players.TryGetValue(id, out var player)) return;
        if (Str(root, "reason", 16) == "removed") Remove(player); else Leave(player);
    }

    private void OnInvitation(JsonElement root)
    {
        string? url = Str(root, "joinURL", 2048);
        if (url == null || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || (uri.Scheme != "http" && uri.Scheme != "https")) return;
        joinUrl = url;
        InvitationChanged?.Invoke(url);
    }

    private void OnPlayerEvent(JsonElement root)
    {
        string? id = Str(root, "playerId", 64), name = Str(root, "event", 48);
        if (id == null || name == null || !players.TryGetValue(id, out var player) || !player.Connected) return;
        var payload = root.TryGetProperty("payload", out var p) ? p.Clone() : default;
        if (name == "feedback-result" && payload.ValueKind == JsonValueKind.Object
            && Str(payload, "id", 64) is { } rid && Str(payload, "status", 16) is { } status
            && status is "played" or "fallback" or "unavailable" or "rate_limited")
        {
            FeedbackResult?.Invoke(new FeedbackResultArgs(id, rid, status));
            return;
        }
        PlayerEvent?.Invoke(new PlayerEventArgs(id, name, payload));
    }

    private void OnViewResult(JsonElement root)
    {
        string? id = Str(root, "playerId", 64), rid = Str(root, "id", 64), status = Str(root, "status", 16);
        if (id == null || rid == null || status is not ("shown" or "fallback" or "unsupported")) return;
        if (!features.Contains("view-result") || !players.TryGetValue(id, out var player) || !player.Connected) return;
        ViewResult?.Invoke(new ViewResultArgs(id, rid, status));
    }

    private void ExpireStale()
    {
        long limit = (long)(options.StaleAfter.TotalSeconds * Stopwatch.Frequency), now = Stopwatch.GetTimestamp();
        foreach (var p in players.Values)
            if (p.Connected && !p.Input.State.Equals(default(PadState)) && now - p.Input.LastSampleTicks > limit)
                p.Input.Neutralize(clearPending: false);
    }

    private void Disconnect()
    {
        readyGeneration = 0;
        bool wasWelcomed = welcomedGeneration != 0;
        welcomedGeneration = 0;
        rosterSeen = false;
        features = new HashSet<string>();
        pending.Clear();
        foreach (var p in players.Values.ToList()) Leave(p);
        if (wasWelcomed) Disconnected?.Invoke();
    }

    // ---- commands (any thread) ------------------------------------------------------------

    private bool Send(string frame)
    {
        int generation = readyGeneration;
        return generation != 0 && generation == Volatile.Read(ref activeGeneration) && outgoing.Writer.TryWrite(new Outgoing(generation, frame));
    }

    /// <summary>Show a private view (<c>{ "kind": "gamepad", ... }</c>) on one phone. At most 14,000 UTF-8 bytes. Returns false while not connected. Invalid views throw.</summary>
    public bool SetView(string playerId, JsonNode view) => Send(Commands.View(playerId, view));
    /// <summary>Update parts of the current surface view. Needs the negotiated <c>surface-patch</c> feature; false otherwise.</summary>
    public bool PatchSurface(string playerId, JsonNode patch)
    {
        string frame = Commands.SurfacePatch(playerId, patch);
        return features.Contains("surface-patch") && Send(frame);
    }
    public bool Instruments(string playerId, JsonNode patch) => Send(Commands.Instruments(playerId, patch));
    /// <summary>Publish explicitly public JSON state to every phone. Keep secrets out of it. The frame is limited to 16,384 bytes.</summary>
    public bool Publish(JsonNode state) => Send(Commands.State(state));
    /// <summary>Remove a seat for good and rotate the invitation. Wait for <see cref="PlayerRemoved"/>.</summary>
    public bool Remove(string playerId) => Send(Commands.Remove(playerId));
    public bool Cue(string playerId, string cue, float volume = 1f, string? requestId = null) => Send(Commands.Cue(playerId, cue, volume, requestId));
    public bool Rumble(string playerId, float low, float high, int durationMs, string? requestId = null) => Send(Commands.Rumble(playerId, low, high, durationMs, requestId));
    public bool StopFeedback(string playerId, FeedbackChannel channel = FeedbackChannel.All, string? requestId = null) => Send(Commands.Stop(playerId, channel, requestId));

    // ---- I/O task -------------------------------------------------------------------------

    private void Post(int generation, string kind, string? json = null, HostError? error = null, bool force = false)
    {
        if (!force && json != null && Volatile.Read(ref waiting) + json.Length > MaxWaiting) throw new InvalidOperationException("overflow");
        if (json != null) Interlocked.Add(ref waiting, json.Length);
        queue.Enqueue(new Incoming(generation, Stopwatch.GetTimestamp(), kind, json, error));
    }

    private async Task RunAsync()
    {
        int generation = 0, attempt = 0;
        var token = stop.Token;
        while (!token.IsCancellationRequested)
        {
            generation++;
            bool fatal = false;
            welcomed = false;
            using var ws = new ClientWebSocket();
            using var link = CancellationTokenSource.CreateLinkedTokenSource(token);
            try
            {
                using (var connect = CancellationTokenSource.CreateLinkedTokenSource(token))
                {
                    connect.CancelAfter(options.WelcomeTimeout);
                    await ws.ConnectAsync(Credentials.Endpoint, connect.Token).ConfigureAwait(false);
                }
                var hello = Hello();
                await ws.SendAsync(hello, WebSocketMessageType.Text, true, link.Token).ConfigureAwait(false);
                Volatile.Write(ref activeGeneration, generation);
                var receive = ReceiveAsync(ws, generation, link.Token);
                var send = SendAsync(ws, generation, link.Token);
                var watch = WatchAsync(generation, receive, link.Token);
                var first = await Task.WhenAny(receive, send, watch).ConfigureAwait(false);
                link.Cancel();
                try { await Task.WhenAll(receive, send, watch).ConfigureAwait(false); } catch (OperationCanceledException) { }
                fatal = await first.ConfigureAwait(false) is true;
            }
            catch (OperationCanceledException) when (token.IsCancellationRequested) { }
            catch (Exception e) when (e is WebSocketException or IOException or TimeoutException or OperationCanceledException or InvalidOperationException or System.Net.Http.HttpRequestException or System.Net.Sockets.SocketException or DecoderFallbackException or JsonException or FormatException)
            {
                bool overflow = e is InvalidOperationException { Message: "overflow" };
                var error = overflow ? new HostError("queue_overflow", "The game fell too far behind the host; reconnecting for a fresh roster.", false)
                    : new HostError(e is FormatException or JsonException or DecoderFallbackException ? "protocol_error" : "transport_error", e.Message, false);
                if (overflow) while (Take(out _)) { }
                if (error.Code == "protocol_error") fatal = true;
                queue.Enqueue(new Incoming(generation, Stopwatch.GetTimestamp(), "error", null, error with { Fatal = fatal }));
            }
            finally
            {
                Volatile.Write(ref activeGeneration, 0);
                ws.Abort();
                queue.Enqueue(new Incoming(generation, Stopwatch.GetTimestamp(), "lost", null, null));
            }
            if (fatal || !options.Reconnect || token.IsCancellationRequested) break;
            if (welcomed) attempt = 0; // the wait starts short again after a connection that worked
            // Quick at first, so a relay update is a short pause, then slower up to five seconds. Half of the
            // wait is random: every game comes back, but not in the same instant.
            double wait = Math.Min(5000, options.RetryDelay.TotalMilliseconds * Math.Pow(1.5, Math.Min(attempt++, 10))) * (0.5 + Random.Shared.NextDouble() / 2);
            try { await Task.Delay(TimeSpan.FromMilliseconds(wait), token).ConfigureAwait(false); }
            catch (OperationCanceledException) { break; }
        }
    }

    private ArraySegment<byte> Hello()
    {
        using var buffer = new MemoryStream();
        using (var w = new Utf8JsonWriter(buffer))
        {
            w.WriteStartObject();
            w.WriteNumber("v", 1);
            w.WriteString("type", "hello");
            w.WriteString("role", "host");
            w.WriteString("room", Credentials.Room);
            w.WriteString("token", Credentials.Token);
            w.WriteStartArray("features");
            foreach (var f in RequestedFeatures) w.WriteStringValue(f);
            w.WriteEndArray();
            w.WriteEndObject();
        }
        return new ArraySegment<byte>(buffer.ToArray());
    }

    private long lastReceived;
    private bool welcomed;

    /// <summary>Returns true when the host refused this connection for good.</summary>
    private async Task<bool> ReceiveAsync(ClientWebSocket ws, int generation, CancellationToken ct)
    {
        var chunk = new byte[16384];
        using var message = new MemoryStream();
        var strict = new UTF8Encoding(false, true);
        Volatile.Write(ref lastReceived, Stopwatch.GetTimestamp());
        welcomed = false;
        while (!ct.IsCancellationRequested)
        {
            var result = await ws.ReceiveAsync(chunk, ct).ConfigureAwait(false);
            if (result.MessageType == WebSocketMessageType.Close)
            {
                bool refused = (int?)ws.CloseStatus == 4003;
                if (refused) Post(generation, "error", error: new HostError("refused", "The host closed this connection and will not accept it again.", true), force: true);
                return refused;
            }
            if (result.MessageType != WebSocketMessageType.Text) throw new FormatException("Expected JSON text frames only.");
            if (message.Length + result.Count > MaxIncomingBytes) throw new FormatException("A host frame was over the size limit.");
            message.Write(chunk, 0, result.Count);
            if (!result.EndOfMessage) continue;
            string json = strict.GetString(message.GetBuffer(), 0, (int)message.Length);
            message.SetLength(0);
            Volatile.Write(ref lastReceived, Stopwatch.GetTimestamp());
            using var doc = JsonDocument.Parse(json, new JsonDocumentOptions { MaxDepth = 32 });
            var root = doc.RootElement;
            if (root.ValueKind != JsonValueKind.Object || !root.TryGetProperty("v", out var v) || !v.TryGetInt32(out var ver) || ver != 1
                || !root.TryGetProperty("type", out var t) || t.ValueKind != JsonValueKind.String) throw new FormatException("Invalid host envelope.");
            switch (t.GetString())
            {
                case "ping":
                    if (root.TryGetProperty("at", out var at) && at.ValueKind == JsonValueKind.Number)
                        outgoing.Writer.TryWrite(new Outgoing(generation, "{\"v\":1,\"type\":\"pong\",\"at\":" + at.GetRawText() + "}"));
                    break;
                case "pong": break;
                case "error":
                    string code = Str(root, "code", 48) ?? "error";
                    bool final = Array.IndexOf(FatalCodes, code) >= 0;
                    Post(generation, "error", error: new HostError(code, Str(root, "message", 300) ?? "", final), force: true);
                    if (final) return true;
                    break;
                default:
                    if (t.GetString() == "welcome")
                    {
                        if (Str(root, "role", 16) != "host") throw new FormatException("Expected host authority in the welcome.");
                        welcomed = true;
                    }
                    else if (!welcomed) throw new FormatException("A host frame arrived before the welcome.");
                    Post(generation, "frame", json);
                    break;
            }
        }
        return false;
    }

    private async Task<bool> SendAsync(ClientWebSocket ws, int generation, CancellationToken ct)
    {
        while (await outgoing.Reader.WaitToReadAsync(ct).ConfigureAwait(false))
            while (outgoing.Reader.TryRead(out var item))
            {
                if (item.Generation != generation) continue; // queued for an earlier connection
                await ws.SendAsync(Encoding.UTF8.GetBytes(item.Frame), WebSocketMessageType.Text, true, ct).ConfigureAwait(false);
            }
        return false;
    }

    private async Task<bool> WatchAsync(int generation, Task<bool> receive, CancellationToken ct)
    {
        long started = Stopwatch.GetTimestamp(), pinged = 0;
        while (!ct.IsCancellationRequested)
        {
            await Task.Delay(100, ct).ConfigureAwait(false);
            long now = Stopwatch.GetTimestamp();
            double sinceStart = (now - started) / (double)Stopwatch.Frequency, silent = (now - Volatile.Read(ref lastReceived)) / (double)Stopwatch.Frequency;
            if (!welcomed && sinceStart > options.WelcomeTimeout.TotalSeconds) throw new TimeoutException("The host did not answer the connection request.");
            if (welcomed && silent > options.SilenceTimeout.TotalSeconds) throw new TimeoutException("The host stopped answering pings.");
            if (welcomed && (now - pinged) / (double)Stopwatch.Frequency >= 2)
            {
                pinged = now;
                outgoing.Writer.TryWrite(new Outgoing(generation, "{\"v\":1,\"type\":\"ping\",\"at\":" + (now / (Stopwatch.Frequency / 1000)).ToString(System.Globalization.CultureInfo.InvariantCulture) + "}"));
            }
        }
        return false;
    }

    /// <summary>Stop reconnecting, close the socket, wait for the background task, and release all input.</summary>
    public void Dispose()
    {
        if (disposed) return;
        disposed = true;
        stop.Cancel();
        outgoing.Writer.TryComplete();
        try { loop?.Wait(TimeSpan.FromSeconds(5)); } catch (AggregateException) { }
        readyGeneration = 0;
        foreach (var p in players.Values) { p.Input.Neutralize(clearPending: true); p.Connected = false; }
        stop.Dispose();
    }
}
