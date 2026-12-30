using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.Text;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;
#if !UNITY_WEBGL || UNITY_EDITOR
using System.IO;
using System.Net.WebSockets;
using System.Threading;
using System.Threading.Tasks;
#else
using System.Runtime.InteropServices;
#endif

namespace ControllerPlus
{
    /// <summary>Adds phone controllers to Unity's regular Input System. It does not create OS-wide devices.</summary>
    public sealed partial class ControllerPlusInput : MonoBehaviour
    {
        [Serializable] private sealed class Hello { public int v = 1; public string type = "hello"; public string role = "host"; public string room; public string token; public string[] features = SupportedFeatures; }
        [Serializable] public sealed class Controls { public float[] axes; public float[] buttons; }
        [Serializable] private sealed class Receipt { public string id, status; }
        [Serializable] private sealed class ReceiptFrame { public Receipt payload; }
        [Serializable] private sealed class Frame { public int v; public string type, playerId, name, message, code, token, joinURL, @event; public string[] features; public MotionData motion; public string id, status; public double at = double.NaN; }
        public sealed class Player
        {
            public string Id { get; }
            public string Name { get; }
            public bool Connected { get; }
            public MotionState Motion { get; }
            /// <summary>The app the phone plays with, or null when the host does not say.</summary>
            public PhoneApp App { get; }
            /// <summary>How the phone reaches the game, or null while it has not told. A change of the ping alone raises PhoneConnectionChanged, not RosterChanged.</summary>
            public PhoneConnection Connection { get; }
            /// <summary>Whether this phone knows an optional feature, such as "surface-icons-2", "surface-quick" or "surface-keyboard-live".</summary>
            public bool Supports(string feature) { return features != null && Array.IndexOf(features, feature) >= 0; }
            public bool Reserved { get { return !Connected; } }
            private readonly string[] features;
            // Motion in units this package does not know is left out rather than read wrongly.
            internal readonly bool ForeignMotion;
            internal Player(string id, string name, bool connected, MotionState motion = null, PhoneApp app = null, PhoneConnection connection = null, string[] features = null, bool foreignMotion = false)
            { Id = id; Name = name; Connected = connected; Motion = motion; App = app; Connection = connection; this.features = features; ForeignMotion = foreignMotion; }
            internal Player With(MotionState motion, PhoneConnection connection) { return new Player(Id, Name, Connected, motion, App, connection, features, ForeignMotion); }
            internal Player Away() { return new Player(Id, Name, false, null, App, null, features, ForeignMotion); }
        }
        [Serializable] public sealed class Choice { public string id; public string label; public string @event; }
        [Serializable] public sealed class PrivateView { public string kind = "gamepad"; public string title; public string hint; public string text; public string role; public string clue; public string phase; public Choice[] choices; public bool submitted; [NonSerialized] public string id, layout, move, playerLabel, playerColor; [NonSerialized] public CompactButton[] buttons; [NonSerialized] public bool start; [NonSerialized] public IReadOnlyDictionary<string, string> captions; }
        [Serializable] private sealed class ViewPayload { public string playerId; public PrivateView view; }
        [Serializable] private sealed class ViewCommand { public int v = 1; public string type = "command"; public string command = "view"; public ViewPayload payload; }
        [Serializable] private sealed class RemovePayload { public string playerId; }
        [Serializable] private sealed class RemoveCommand { public int v = 1; public string type = "command", command = "remove"; public RemovePayload payload; }
        [Serializable] private sealed class HapticPayload { public string playerId; public float intensity; }
        [Serializable] private sealed class HapticCommand { public int v = 1; public string type = "command"; public string command = "haptic"; public HapticPayload payload; }
        [Serializable] public sealed class HapticEvent { public float atMs, durationMs, intensity, sharpness = 0.5f; }
        [Serializable] public sealed class FeedbackSound { public string url, sha256; public string mime = "audio/wav"; public int maxBytes; }
        [Serializable] public sealed class FeedbackCue { public string id, fallback; public HapticEvent[] pattern; public FeedbackSound sound; }
        [Serializable] private sealed class FeedbackPayload { public string playerId, mode, cue, channel; public float low, high, durationMs, volume = 1; }
        [Serializable] private sealed class FeedbackId { public string id; }
        [Serializable] private sealed class LcdField { public string[] lcd; }
        /// <summary>The buttons a game can have as big keys beside the pedals, each with a ring (`charge`).</summary>
        private static readonly string[] ChargeButtons = { "face.south", "face.east", "face.west", "face.north", "shoulder.left", "shoulder.right", "menu.select" };
        /// <summary>Patch gamepad readouts; null removes a field. Calls merge before sending at up to 20 Hz per phone.</summary>
        public bool Instruments(string playerId, IReadOnlyDictionary<string, object> patch)
        {
            if (!ready || closed || string.IsNullOrEmpty(playerId) || playerId.Length > 64 || patch == null) return false;
            var fields = new Dictionary<string, string>();
            foreach (var item in patch)
            {
                string key = item.Key, json;
                object value = item.Value;
                if (key != "rpm" && key != "shift" && key != "stall" && key != "lcd" && key != "attitude" && key != "charge") return false;
                if (value == null) json = "null";
                else if (key == "rpm") { if (!InstrumentNumber(value, 0, 1, out json)) return false; }
                else if (key == "shift" || key == "stall") { if (!(value is bool)) return false; json = (bool)value ? "true" : "false"; }
                else if (key == "lcd")
                {
                    var lines = value as IReadOnlyList<string>;
                    if (lines == null || lines.Count > 3) return false;
                    var copy = new string[lines.Count];
                    for (int i = 0; i < lines.Count; i++)
                    {
                        string line = lines[i];
                        if (line == null || line.Length > 20) return false;
                        foreach (char c in line) if (c < 32 || c > 126) return false;
                        copy[i] = line;
                    }
                    string wrapped = JsonUtility.ToJson(new LcdField { lcd = copy });
                    json = wrapped.Substring(wrapped.IndexOf(':') + 1);
                    json = json.Substring(0, json.Length - 1);
                }
                else if (key == "charge")
                {
                    var levels = value as IReadOnlyDictionary<string, object>;
                    if (levels == null || levels.Count > 4) return false;
                    var rings = new List<string>();
                    foreach (var level in levels)
                    {
                        string full;
                        if (Array.IndexOf(ChargeButtons, level.Key) < 0 || !InstrumentNumber(level.Value, 0, 1, out full)) return false;
                        rings.Add("\"" + level.Key + "\":" + full);
                    }
                    json = "{" + string.Join(",", rings.ToArray()) + "}";
                }
                else
                {
                    var angles = value as IReadOnlyDictionary<string, object>;
                    object rollValue, pitchValue; string roll, pitch;
                    if (angles == null || angles.Count != 2 || !angles.TryGetValue("roll", out rollValue) || !angles.TryGetValue("pitch", out pitchValue) ||
                        !InstrumentNumber(rollValue, -180, 180, out roll) || !InstrumentNumber(pitchValue, -90, 90, out pitch)) return false;
                    json = "{\"roll\":" + roll + ",\"pitch\":" + pitch + "}";
                }
                fields[key] = json;
            }
            PendingReadout entry;
            if (!readouts.TryGetValue(playerId, out entry))
            {
                if (readouts.Count >= 32)
                {
                    string idle = null;
                    foreach (var pair in readouts) if (pair.Value.Fields.Count == 0) { idle = pair.Key; break; }
                    if (idle == null) return false;
                    readouts.Remove(idle);
                }
                readouts[playerId] = entry = new PendingReadout();
            }
            foreach (var field in fields) entry.Fields[field.Key] = field.Value;
            return true;
        }
        private sealed class PendingReadout { public readonly Dictionary<string, string> Fields = new Dictionary<string, string>(); public double SentAt = double.NegativeInfinity; }
        private readonly Dictionary<string, PendingReadout> readouts = new Dictionary<string, PendingReadout>();
        private double nextReadoutAt;
        private static double OutputNow { get { return (double)System.Diagnostics.Stopwatch.GetTimestamp() / System.Diagnostics.Stopwatch.Frequency; } }
        private void FlushReadouts()
        {
            double now = OutputNow;
            if (!ready || closed || now < nextReadoutAt) return;
            // Dials are the least urgent thing a phone gets. They wait while other messages stand in line and leave a quarter of what may be sent in a
            // second free, so a view, a cue or a buzz goes out at once however many phones show dials.
            while (outputTimes.Count > 0 && now - outputTimes.Peek() >= 1) outputTimes.Dequeue();
            if (outgoing.Count >= 4 || outputTimes.Count >= 96) return;
            string id = null; PendingReadout next = null;
            foreach (var item in readouts) if (item.Value.Fields.Count > 0 && now - item.Value.SentAt >= 0.05 && (next == null || item.Value.SentAt < next.SentAt)) { id = item.Key; next = item.Value; }
            if (next == null) return;
            var fields = new List<string>(); foreach (var field in next.Fields) fields.Add("\"" + field.Key + "\":" + field.Value);
            string player = JsonUtility.ToJson(new RemovePayload { playerId = id });
            string payload = player.Substring(0, player.Length - 1) + ",\"patch\":{" + string.Join(",", fields) + "}}";
            if (!Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"instruments\",\"payload\":" + payload + "}")) return;
            next.Fields.Clear(); next.SentAt = now; nextReadoutAt = now + 0.01;
        }
        private static bool InstrumentNumber(object value, double low, double high, out string json)
        {
            json = null;
            if (!(value is float || value is double || value is int || value is long || value is uint || value is short || value is byte || value is decimal)) return false;
            double number = Convert.ToDouble(value, System.Globalization.CultureInfo.InvariantCulture);
            if (double.IsNaN(number) || double.IsInfinity(number) || number < low || number > high) return false;
            json = number.ToString("R", System.Globalization.CultureInfo.InvariantCulture); return true;
        }
        public void PlayFeedback(string playerId, string cue, float volume = 1, string requestId = null) { SendFeedback(new FeedbackPayload { playerId = playerId, mode = "cue", cue = cue, volume = Mathf.Clamp01(volume) }, requestId); }
        public void Rumble(string playerId, float low, float high, int durationMs = 150, string requestId = null) { SendFeedback(new FeedbackPayload { playerId = playerId, mode = "rumble", low = Mathf.Clamp01(low), high = Mathf.Clamp01(high), durationMs = Mathf.Clamp(durationMs, 0, 5000) }, requestId); }
        public void StopFeedback(string playerId, string channel = "all", string requestId = null) { SendFeedback(new FeedbackPayload { playerId = playerId, mode = "stop", channel = channel }, requestId); }
        /// <summary>Registers custom cues (at most 32). True means queued, not accepted by the host. The JSON is written by hand because JsonUtility writes a missing sound or pattern as an empty object, which the host rejects.</summary>
        public bool RegisterFeedbackCatalog(FeedbackCue[] entries)
        {
            if (entries == null || entries.Length > 32) return false;
            var items = new List<string>();
            foreach (var cue in entries)
            {
                if (cue == null || string.IsNullOrEmpty(cue.id) || string.IsNullOrEmpty(cue.fallback)) return false;
                var fields = new List<string> { "\"id\":" + Quote(cue.id), "\"fallback\":" + Quote(cue.fallback) };
                if (cue.pattern != null && cue.pattern.Length > 0)
                {
                    var events = new List<string>();
                    foreach (var e in cue.pattern)
                    {
                        if (e == null) return false;
                        events.Add("{\"atMs\":" + CatalogNumber(e.atMs) + ",\"durationMs\":" + CatalogNumber(e.durationMs) + ",\"intensity\":" + CatalogNumber(e.intensity) + ",\"sharpness\":" + CatalogNumber(e.sharpness) + "}");
                    }
                    fields.Add("\"pattern\":[" + string.Join(",", events) + "]");
                }
                if (cue.sound != null && !string.IsNullOrEmpty(cue.sound.url))
                    fields.Add("\"sound\":{\"url\":" + Quote(cue.sound.url) + ",\"mime\":" + Quote(string.IsNullOrEmpty(cue.sound.mime) ? "audio/wav" : cue.sound.mime) + ",\"sha256\":" + Quote(cue.sound.sha256 ?? "") + ",\"maxBytes\":" + cue.sound.maxBytes.ToString(System.Globalization.CultureInfo.InvariantCulture) + "}");
                items.Add("{" + string.Join(",", fields) + "}");
            }
            string json = "{\"v\":1,\"type\":\"command\",\"command\":\"feedback-catalog\",\"payload\":{\"entries\":[" + string.Join(",", items) + "]}}";
            return Encoding.UTF8.GetByteCount(json) <= 14000 && Enqueue(json);
        }
        private static string CatalogNumber(float value) { return float.IsNaN(value) || float.IsInfinity(value) ? "0" : value.ToString("R", System.Globalization.CultureInfo.InvariantCulture); }
        private void SendFeedback(FeedbackPayload payload, string requestId)
        {
            string json = JsonUtility.ToJson(payload);
            // JsonUtility cannot omit null fields. Add the optional ID only when supplied.
            if (!string.IsNullOrEmpty(requestId)) json = json.Substring(0, json.Length - 1) + "," + JsonUtility.ToJson(new FeedbackId { id = requestId }).Substring(1);
            bool impulse = payload.mode=="rumble" && payload.durationMs>0 && payload.durationMs<250 && string.IsNullOrEmpty(requestId);
            DiscardExpired(OutputNow);
            OutgoingMessage replace=null;
            if (impulse || payload.mode=="stop" && payload.channel!="sound") {
                foreach (var pending in outgoing) {
                    if (pending.Deadline==0 || pending.Cancelled || pending.Feedback.playerId!=payload.playerId) continue;
                    if (impulse && pending.Deadline>OutputNow &&
                        Mathf.Max(pending.Feedback.low,pending.Feedback.high)>Mathf.Max(payload.low,payload.high)) return;
                    if (impulse && replace==null) replace=pending;
                    else pending.Cancelled=true;
                }
            }
            if (string.IsNullOrEmpty(requestId) && (impulse || payload.mode=="stop") &&
                TryPeerFeedback(payload.playerId,"{\"v\":1,\"type\":\"feedback\","+json.Substring(1))) {
                if (replace!=null) replace.Cancelled=true;
                if (payload.mode!="stop") return;
                // Also stop effects sent before the transport changed.
            }
            string message="{\"v\":1,\"type\":\"command\",\"command\":\"feedback\",\"payload\":" + json + "}";
            if (replace!=null) {
                replace.Message=message;replace.Feedback=payload;replace.Deadline=OutputNow+.12;
            } else Enqueue(message, payload.mode == "stop", payload, impulse);
        }
        private sealed class OutgoingMessage { public string Message; public FeedbackPayload Feedback; public volatile bool Cancelled; public double Deadline; }
        private bool Enqueue(string message, bool priority = false, FeedbackPayload feedback = null, bool impulse = false)
        {
            if (!ready || closed || Encoding.UTF8.GetByteCount(message) > 16384) return false;
            DiscardExpired(OutputNow);
            if (priority ? priorityOutgoing.Count >= 16 : outgoing.Count >= 112) return false;
            // Stops bypass unrelated work. An older queued cue uses both channels, so cancel
            // that whole request when either channel is stopped; rumble uses vibration only.
            if (feedback != null && feedback.mode == "stop")
                foreach (var pending in outgoing)
                    if (pending.Feedback != null && pending.Feedback.playerId == feedback.playerId &&
                        (pending.Feedback.mode == "cue" || feedback.channel != "sound" && pending.Feedback.mode == "rumble")) pending.Cancelled = true;
            var queued = new OutgoingMessage { Message = message, Feedback = feedback, Deadline = impulse ? OutputNow+.12 : 0 };
            if (priority) priorityOutgoing.Enqueue(queued); else outgoing.Enqueue(queued);
            return true;
        }
        private void DiscardExpired(double now)
        {
            OutgoingMessage head;
            while (outgoing.TryPeek(out head) && (head.Cancelled || head.Deadline>0 && now>=head.Deadline))
                outgoing.TryDequeue(out head);
        }
        private bool PeekOutgoing(out string message, out bool priority)
        {
            double now = OutputNow;
            while (outputTimes.Count > 0 && now - outputTimes.Peek() >= 1) outputTimes.Dequeue();
            OutgoingMessage next;
            DiscardExpired(now);
            priority = priorityOutgoing.TryPeek(out next);
            if (!priority) outgoing.TryPeek(out next);
            message = next == null ? null : next.Message;
            return next != null && outputTimes.Count < (priority ? 160 : 128);
        }
        private void SentOutgoing(bool priority)
        {
            OutgoingMessage ignored;
            if (priority) priorityOutgoing.TryDequeue(out ignored); else outgoing.TryDequeue(out ignored);
            outputTimes.Enqueue(OutputNow);
        }
        private void ClearOutgoing()
        {
            OutgoingMessage ignored; while (outgoing.TryDequeue(out ignored)) { } while (priorityOutgoing.TryDequeue(out ignored)) { }
            readouts.Clear(); outputTimes.Clear(); nextReadoutAt = 0;
        }
        private sealed class Phone { public Gamepad pad; public string id; public float seen; public bool neutral; public int[] map = DefaultMap(); public readonly bool[] down = new bool[16];
            public readonly float[] raw = new float[16], mapped = new float[16]; public double seq = double.NaN; public int wire; public MotionSample motion; public bool moving; }
        // Buttons a player was holding when their input was neutralized (silence, focus loss, leaving, host loss). Until the phone
        // reports them released, they stay up, so holding through a stall or a reconnect never counts as a new press.
        private readonly Dictionary<string, bool[]> heldThrough = new Dictionary<string, bool[]>();
        private readonly Dictionary<string, Phone> phones = new Dictionary<string, Phone>();
        private readonly Dictionary<string, Player> roster = new Dictionary<string, Player>();
        private readonly Dictionary<string, InputFrame> pendingInputs = new Dictionary<string, InputFrame>();
        private bool hasRoster, snapshotPending;
        private readonly struct ReceivedFrame {
            public readonly int Epoch, Length; public readonly char[] Text; public readonly long At;
            public ReceivedFrame(int epoch, char[] text, int length) { Epoch=epoch; Text=text; Length=length; At=System.Diagnostics.Stopwatch.GetTimestamp(); }
            public ReceivedFrame(int epoch, string json) : this(epoch, json.ToCharArray(), json.Length) { }
        }
        // Eight phones that aim send about 800 inputs a second. Their text goes round in these buffers between the socket and the game, so it makes
        // no garbage.
        private const int InputText = 1024;
        private readonly ConcurrentQueue<char[]> spareTexts = new ConcurrentQueue<char[]>();
        private char[] RentText(int length) { char[] text; return length <= InputText && spareTexts.TryDequeue(out text) ? text : new char[Math.Max(InputText, length)]; }
        private void ReturnText(char[] text) { if (text.Length == InputText && spareTexts.Count < 256) spareTexts.Enqueue(text); }
        private readonly ConcurrentQueue<ReceivedFrame> incoming = new ConcurrentQueue<ReceivedFrame>();
        // A game that loads a scene reads nothing for a while and the phones keep sending: four moving sticks are about 250 frames
        // a second, eight phones that aim about 800. The frames wait here, limited by their size, and input older than a second is skipped when the game reads again.
        private const int MaxWaiting = 4 * 1024 * 1024;
        private int waiting;
        private bool HasRoom(int length) { return System.Threading.Volatile.Read(ref waiting) + length <= MaxWaiting; }
        private void Hold(ReceivedFrame frame) { System.Threading.Interlocked.Add(ref waiting, frame.Length); incoming.Enqueue(frame); }
        private bool Take(out ReceivedFrame frame)
        {
            if (!incoming.TryDequeue(out frame)) return false;
            System.Threading.Interlocked.Add(ref waiting, -frame.Length); return true;
        }
        private long acceptInputAfter;
        private readonly ConcurrentQueue<OutgoingMessage> outgoing = new ConcurrentQueue<OutgoingMessage>();
        private readonly ConcurrentQueue<OutgoingMessage> priorityOutgoing = new ConcurrentQueue<OutgoingMessage>();
        private readonly Queue<double> outputTimes = new Queue<double>();
        private string endpoint, room, hostToken;
        private volatile bool closed = true;
        private bool ready, paused;
        private volatile int generation;
        private int attempt;
        private float retryAt, openedAt;
        private const float ConnectSeconds = 8f; // a connection that hangs this long is given up like a lost one
        public event Action<string, Gamepad> ControllerJoined;
        public event Action<string> ControllerLeft;
        public event Action<string, Gamepad> ControllerResumed;
        public event Action<string> ControllerRemoved;
        public event Action<IReadOnlyList<Player>> RosterChanged;
        public event Action<IReadOnlyList<Player>> RosterSnapshot;
        public event Action<string, string> InvitationChanged;
        public event Action<string, string, string> FeedbackResult;
        public event Action<string> PlayerEventJson;
        public event Action<string> ConnectionError;
        public event Action<bool> ConnectionChanged;
        [SerializeField] private bool pauseOnFocusLoss = false;
        public bool Connected { get { return ready; } }
        public string InvitationToken { get; private set; } = "";
        public string JoinURL { get; private set; } = "";
        public IReadOnlyList<Player> Roster { get { return new List<Player>(roster.Values).AsReadOnly(); } }
        public IReadOnlyDictionary<string, Gamepad> PhoneGamepads
        {
            get { var result = new Dictionary<string, Gamepad>(); foreach (var item in phones) result[item.Key] = item.Value.pad; return result; }
        }
        private static int[] DefaultMap() { var result = new int[16]; for (int i = 0; i < 16; i++) result[i] = i; return result; }
#if !UNITY_WEBGL || UNITY_EDITOR
        // One native connection. Only the main thread touches InFlight and Ending. A link that is Ending belongs to its end task,
        // which sends the relay's end command after the frame being written, then closes and disposes it. Nothing else may use it.
        private sealed class Link
        {
            public readonly ClientWebSocket Socket = new ClientWebSocket();
            public readonly CancellationTokenSource Stop = new CancellationTokenSource();
            public Task InFlight = Task.CompletedTask, Receiving = Task.CompletedTask;
            public volatile bool Ending;
            public void Dispose() { try { Stop.Cancel(); } catch (Exception) { } try { Socket.Dispose(); } catch (Exception) { } try { Stop.Dispose(); } catch (Exception) { } }
        }
        private Link link;
        private const int EndWaitMs = 3000, EndSendMs = 3000, EndDrainMs = 3000;
#else
        [DllImport("__Internal")] private static extern int ControllerPlusConnect(string endpoint, string objectName, string hello);
        [DllImport("__Internal")] private static extern int ControllerPlusSend(int id, string message, int priority);
        [DllImport("__Internal")] private static extern void ControllerPlusClose(int id);
        private int webId;
        private GameObject receiver;
#endif
        // The ControllerPlusLobby that opened this connection, if any. Direct Connect and Close by the game end that room first.
        internal ControllerPlusLobby Owner;
        // The lobby that has a create request out for this component, so a second lobby on the same GameObject cannot race it.
        internal ControllerPlusLobby Opener;
        internal bool IsActive { get { return !closed; } }
        private void ReleaseOwner() { var owner = Owner; Owner = null; if (owner != null) owner.OwnerReleased(); }
        internal bool SendCommand(string command) { return Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"" + command + "\"}", true); }
        // True once every queued frame has left this component (a frame being written counts as not yet left).
        internal bool OutputIdle
        {
            get
            {
                if (!outgoing.IsEmpty || !priorityOutgoing.IsEmpty) return false;
#if !UNITY_WEBGL || UNITY_EDITOR
                return sendingEpoch != generation;
#else
                return true;
#endif
            }
        }
        /// <summary>Sends the relay's end command for teardown, where no later frame will run. It never waits on the calling thread. On a native
        /// socket the command goes out right away when nothing is being written, otherwise right after the frame being written, and the
        /// socket is closed and released in the background within a few seconds. It only ever touches the connection that is open now.</summary>
        internal void EndNow()
        {
            if (!ready || closed) return;
            const string end = "{\"v\":1,\"type\":\"command\",\"command\":\"end\"}";
#if !UNITY_WEBGL || UNITY_EDITOR
            var mine = link;
            if (mine == null || mine.Ending || mine.Socket.State != WebSocketState.Open) return;
            mine.Ending = true;
            lastEnd = EndLink(mine, mine.InFlight, Encoding.UTF8.GetBytes(end));
#else
            if (webId != 0) ControllerPlusSend(webId, end, 1);
#endif
        }
        /// <summary>For a program that is about to close. Ends the room and waits until the relay has it, at most this many milliseconds, so
        /// the phones say that the game has ended instead of waiting for it to come back. Call it from OnApplicationQuit.</summary>
        public void EndBeforeQuit(int milliseconds = 400)
        {
            EndNow();
#if !UNITY_WEBGL || UNITY_EDITOR
            var ending = lastEnd;
            if (ending != null) { try { ending.Wait(Math.Max(0, Math.Min(milliseconds, 3000))); } catch (AggregateException) { } }
#endif
        }
        public void Connect(string websocketEndpoint, string roomId, string temporaryHostToken)
        {
            ReleaseOwner();
            CloseCore();
            Uri uri;
            if (!Uri.TryCreate(websocketEndpoint, UriKind.Absolute, out uri) || (uri.Scheme != "ws" && uri.Scheme != "wss") || !string.IsNullOrEmpty(uri.UserInfo))
                throw new ArgumentException("Use a ws:// or wss:// game-host endpoint.");
            endpoint = websocketEndpoint; room = roomId; hostToken = temporaryHostToken; closed = false; attempt = 0;
            Open();
        }
        private void Open()
        {
            ClearOutgoing();
            generation++; int current = generation; ready = false; openedAt = Time.unscaledTime;
            string hello = JsonUtility.ToJson(new Hello { room = room, token = hostToken });
            if (CanOfferPeers) hello=hello.Substring(0,hello.Length-1)+",\"peer\":[\"webrtc\"]}";
#if !UNITY_WEBGL || UNITY_EDITOR
            ReleaseLink();
            var made = new Link(); link = made;
            made.Receiving = Receive(current, made, hello);
#else
            if (webId != 0) ControllerPlusClose(webId);
            DestroyReceiver();
            // The browser calls back into a private object that only this connection uses, never into the game's own GameObject
            // (its name may be shared with other objects and the game may rename it).
            receiver = ControllerPlusWebGLReceiver.Create(this);
            webId = ControllerPlusConnect(endpoint, receiver.name, hello);
            if (webId == 0)
            {
                DestroyReceiver();
                // The browser refused to open the socket, for example a ws:// endpoint from an https page.
                if (attempt == 0)
                {
                    ConnectionError?.Invoke("The browser refused the connection to the game host.");
                    Debug.LogWarning("Controller+: the browser refused a connection to " + endpoint + ". A page served over https needs a wss:// endpoint.");
                }
                retryAt = Time.unscaledTime + RetryWait(attempt++);
            }
#endif
        }
        // Quick at first, so a relay update is a short pause, then slower up to five seconds. Half of the wait is
        // random: every game comes back, but not in the same instant.
        private static float RetryWait(int tries) { return Mathf.Min(5, 0.4f * Mathf.Pow(1.5f, tries)) * UnityEngine.Random.Range(0.5f, 1f); }
#if !UNITY_WEBGL || UNITY_EDITOR
        private async Task Receive(int current, Link owner, string hello)
        {
            var connection = owner.Socket; var stop = owner.Stop.Token;
            try
            {
                await connection.ConnectAsync(new Uri(endpoint), stop).ConfigureAwait(false);
                byte[] bytes = Encoding.UTF8.GetBytes(hello);
                await connection.SendAsync(new ArraySegment<byte>(bytes), WebSocketMessageType.Text, true, stop).ConfigureAwait(false);
                byte[] buffer = new byte[8192];
                while (!stop.IsCancellationRequested && connection.State == WebSocketState.Open)
                {
                    WebSocketReceiveResult packet; int held = 0;
                    do
                    {
                        if (held == buffer.Length) Array.Resize(ref buffer, buffer.Length * 2);
                        packet = await connection.ReceiveAsync(new ArraySegment<byte>(buffer, held, buffer.Length - held), stop).ConfigureAwait(false);
                        if (packet.MessageType == WebSocketMessageType.Close) throw new IOException("Game-host connection closed.");
                        held += packet.Count;
                        if (held > 262144) throw new IOException("Game-host frame exceeded the size limit.");
                    } while (!packet.EndOfMessage);
                    // A link that is ending keeps reading (and drops what it reads) so its end task sees the relay close the socket.
                    if (current != generation) { if (!owner.Ending) return; continue; }
                    if (!HasRoom(held)) throw new IOException("The game is not consuming controller frames.");
                    char[] text = RentText(held);
                    Hold(new ReceivedFrame(current, text, Encoding.UTF8.GetChars(buffer, 0, held, text, 0)));
                }
                // The loop ended without an error (the socket left the open state). Report it so Unity reconnects.
                if (current == generation && !stop.IsCancellationRequested) Hold(new ReceivedFrame(current, "{\"type\":\"transport-closed\"}"));
            }
            catch (OperationCanceledException) { }
            catch (Exception) { if (current == generation) Hold(new ReceivedFrame(current, "{\"type\":\"transport-closed\"}")); }
        }
        private volatile int sendingEpoch = -1;
        // Everything that may go now leaves in one go and away from the game thread. Coming back to the game thread after every message would let only one
        // leave for each picture the game draws.
        private void FlushOutgoing()
        {
            var mine = link;
            if (!ready || closed || sendingEpoch == generation || mine == null || mine.Ending || mine.Socket.State != WebSocketState.Open) return;
            List<byte[]> batch = null; string message; bool priority;
            while (PeekOutgoing(out message, out priority)) { SentOutgoing(priority); (batch = batch ?? new List<byte[]>()).Add(Encoding.UTF8.GetBytes(message)); }
            if (batch == null) return;
            sendingEpoch = generation; mine.InFlight = Write(mine, batch, generation); // the end task waits for this, since a socket takes one send at a time
        }
        private async Task Write(Link mine, List<byte[]> batch, int epoch)
        {
            try
            {
                var stop = mine.Stop.Token;
                foreach (byte[] data in batch)
                {
                    if (mine.Ending) break;
                    await mine.Socket.SendAsync(new ArraySegment<byte>(data), WebSocketMessageType.Text, true, stop).ConfigureAwait(false);
                }
            }
            catch (Exception) { }
            finally { if (sendingEpoch == epoch) sendingEpoch = -1; }
        }
        // Drops a link nobody is ending. A link that is ending is left to its end task.
        private Task lastEnd;
        private void ReleaseLink() { var old = link; link = null; if (old != null && !old.Ending) old.Dispose(); }
        // Runs off the game thread after its first await. Waits (bounded) for the write in flight, sends end on that same connection, then
        // closes it and lets go of it. A stuck drain, a refused send or a slow peer end in the same release, so nothing is left open.
        private static async Task EndLink(Link ending, Task inFlight, byte[] data)
        {
            try
            {
                if (!inFlight.IsCompleted)
                {
                    using (var wait = new CancellationTokenSource())
                    {
                        var first = await Task.WhenAny(inFlight, Task.Delay(EndWaitMs, wait.Token)).ConfigureAwait(false);
                        wait.Cancel();
                        if (first != inFlight) return;
                    }
                }
                using (var limit = new CancellationTokenSource(EndSendMs))
                    await ending.Socket.SendAsync(new ArraySegment<byte>(data), WebSocketMessageType.Text, true, limit.Token).ConfigureAwait(false);
                // No close frame of our own: a relay that is still working through earlier frames could treat it as the game leaving
                // before it reads the end. The relay closes the socket once the room has ended, which finishes the receive loop.
                await Task.WhenAny(ending.Receiving, Task.Delay(EndDrainMs)).ConfigureAwait(false);
            }
            catch (Exception) { }
            finally { ending.Dispose(); }
        }
#endif
        // Called by the WebGL bridge. Only enqueue here; Input System changes happen on Unity's main thread.
        [UnityEngine.Scripting.Preserve]
        public void WebGLMessage(string message) {
#if UNITY_WEBGL && !UNITY_EDITOR
            if (message == null || message.Length > 262160) return;
            int split = message.IndexOf('|'), id;
            if (split < 1 || !int.TryParse(message.Substring(0, split), out id) || id != webId || closed) return;
            int length = message.Length - split - 1;
            if (HasRoom(length)) { char[] text = RentText(length); message.CopyTo(split + 1, text, 0, length); Hold(new ReceivedFrame(generation, text, length)); return; }
            // A tab left in the background for minutes. A dropped frame could be a phone that joined, so start over with a fresh roster.
            ControllerPlusClose(webId); webId = 0;
            Hold(new ReceivedFrame(generation, "{\"type\":\"transport-closed\"}"));
#endif
        }
        [UnityEngine.Scripting.Preserve]
        public void WebGLClosed(string value) {
#if UNITY_WEBGL && !UNITY_EDITOR
            int id; if (!int.TryParse(value, out id) || id != webId || closed) return;
            Hold(new ReceivedFrame(generation, "{\"type\":\"transport-closed\"}"));
#endif
        }
        // Receive network data without waiting a render frame per socket read.
        // Only Unity's thread creates pads, applies input and raises events.
        public float InputSilenceSeconds { get; set; } = 1f;
        private void OnEnable() { InputSystem.onBeforeUpdate+=BeforeInput; }
        private void OnDisable() { InputSystem.onBeforeUpdate-=BeforeInput; }
        private void BeforeInput()
        {
            if (InputState.currentUpdateType==InputUpdateType.Dynamic && ready && hasRoster && !paused)
                DrainNetwork();
        }
        private void DrainNetwork()
        {
            string raw; ReceivedFrame queued;
            while (Take(out queued))
            {
                bool usable;
                if (queued.Epoch != generation) { ReturnText(queued.Text); continue; }
                if (arriving.Read(queued.Text, queued.Length, out usable))
                {
                    if (usable && ready && !paused && queued.At >= acceptInputAfter && System.Diagnostics.Stopwatch.GetTimestamp() - queued.At <= System.Diagnostics.Stopwatch.Frequency)
                    {
                        arriving.receivedAt = queued.At; arriving.playerId = KnownId(queued.Text, arriving);
                        if (hasRoster) Apply(arriving); else if (pendingInputs.Count < 256) pendingInputs[arriving.playerId] = arriving.Copy();
                    }
                    ReturnText(queued.Text); continue;
                }
                raw = new string(queued.Text, 0, queued.Length); ReturnText(queued.Text);
                Frame frame;
                try { frame = new Frame(); JsonUtility.FromJsonOverwrite(raw, frame); } catch { continue; }
                if (frame == null) continue;
                if (frame.type == "transport-closed") { Lost(); continue; }
                if (frame.v != 1) continue;
                if (frame.type == "welcome") { ReadPeerIce(raw); relayOwn = null; relayNext = 0; ready = true; attempt = 0; retryAt = 0; snapshotPending = true; features.Clear(); if (frame.features != null) foreach (string feature in frame.features) if (Array.IndexOf(SupportedFeatures, feature) >= 0) features.Add(feature); ConnectionChanged?.Invoke(true); }
                else if (frame.type == "signal" && ready && CanOfferPeers) AcceptPeerSignal(raw);
                else if (frame.type == "pong") RelayAnswered(frame.at, queued.At / (double)System.Diagnostics.Stopwatch.Frequency);
                else if (frame.type == "state" && ready) Reconcile(ReadRoster(raw));
                else if (frame.type == "ping" && Finite(frame.at)) { Enqueue("{\"v\":1,\"type\":\"pong\",\"at\":" + frame.at.ToString("R", System.Globalization.CultureInfo.InvariantCulture) + "}", true); }
                else if (frame.type == "device-left") {
                    if (frame.playerId == null) continue;
                    pendingInputs.Remove(frame.playerId);
                    Player player; if (roster.TryGetValue(frame.playerId, out player)) roster[frame.playerId] = player.Away();
                    ForgetDiagnostics(frame.playerId);
                    if (Remove(frame.playerId)) RosterChanged?.Invoke(Roster);
                }
                else if (frame.type == "join-token") { InvitationToken = frame.token ?? ""; JoinURL = frame.joinURL ?? ""; InvitationChanged?.Invoke(InvitationToken, JoinURL); }
                else if (frame.type == "status") { AcceptMotion(frame); AcceptConnection(frame.playerId, raw); }
                else if (frame.type == "view-result" && ready && features.Contains("view-result") && !string.IsNullOrEmpty(frame.playerId) && !string.IsNullOrEmpty(frame.id) && frame.id.Length <= 64 && (frame.status == "shown" || frame.status == "fallback" || frame.status == "unsupported")) { ViewResult?.Invoke(frame.playerId, frame.id, frame.status); }
                else if (frame.type == "player-event") {
                    if (frame.@event=="sdk-path-drain" && CanOfferPeers) PeerDrain(raw);
                    PlayerEventJson?.Invoke(raw);
                    RaisePlayerEvent(frame.playerId, frame.@event, raw, queued.At);
                    if (frame.@event == "feedback-result") {
                        ReceiptFrame receipt;
                        try { receipt = JsonUtility.FromJson<ReceiptFrame>(raw); } catch { continue; }
                        if (receipt != null && receipt.payload != null && !string.IsNullOrEmpty(receipt.payload.id) &&
                            (receipt.payload.status == "played" || receipt.payload.status == "fallback" || receipt.payload.status == "unavailable" || receipt.payload.status == "rate_limited"))
                            FeedbackResult?.Invoke(frame.playerId, receipt.payload.id, receipt.payload.status);
                    }
                }
                else if (frame.type == "error")
                {
                    bool final = frame.code == "unauthorized" || frame.code == "room_expired";
                    if (final)
                    {
                        var owner = Owner; Owner = null;
                        CloseCore();
                        if (owner != null) owner.OwnerRefused(frame.code);
                        Debug.LogWarning("Controller+: the host refused this session (" + frame.code + "). Unity will not retry. If the host was restarted, read its new session file and call Connect again (in the sample, leave Play mode and enter it again).");
                    }
                    ConnectionError?.Invoke(frame.message);
                }
            }
        }
        // The connection ended, or never came up. Unity tries again a little later.
        private void Lost()
        {
            bool neverReady = !ready && attempt == 0;
            ready = false; DisconnectPhones(); ConnectionChanged?.Invoke(false); ClearOutgoing();
            if (!closed && neverReady)
            {
                // The message may reach players; the details are for the developer, in the Console.
                ConnectionError?.Invoke("Could not reach the game host. Retrying.");
                Debug.LogWarning("Controller+: could not reach the game host at " + endpoint + ". Check that it is running and that Unity has its current endpoint, room and host token."
#if UNITY_WEBGL && !UNITY_EDITOR
                    + " A browser also sends the game page's origin: the host must list it (ControllerHost allowedOrigins)."
#endif
                    + " Unity keeps retrying.");
            }
            if (!closed) retryAt = Time.unscaledTime + RetryWait(attempt++);
        }
        private void Update()
        {
            DrainNetwork();
            if (!closed && !ready && retryAt <= 0 && Time.unscaledTime - openedAt > ConnectSeconds) Lost();
            TickPeers();
            float silence=Mathf.Clamp(InputSilenceSeconds,.2f,1f);
            foreach (var phone in phones.Values) if (!phone.neutral && Time.unscaledTime - phone.seen > silence) Neutral(phone);
            if (!closed && !ready && retryAt > 0 && Time.unscaledTime >= retryAt) { retryAt = 0; Open(); }
            FlushReadouts();
#if !UNITY_WEBGL || UNITY_EDITOR
            FlushOutgoing();
#else
            string raw; bool priority;
            if (ready && !closed && webId != 0) while (PeekOutgoing(out raw, out priority)) { if (ControllerPlusSend(webId, raw, priority ? 1 : 0) == 0) break; SentOutgoing(priority); }
#endif
        }
        private static readonly GamepadButton[] PadButtons = { GamepadButton.South, GamepadButton.East, GamepadButton.West, GamepadButton.North, GamepadButton.LeftShoulder, GamepadButton.RightShoulder, GamepadButton.Select, GamepadButton.Start, GamepadButton.LeftStick, GamepadButton.RightStick, GamepadButton.DpadUp, GamepadButton.DpadDown, GamepadButton.DpadLeft, GamepadButton.DpadRight };
        private static readonly int[] PadPositions = { 0, 1, 2, 3, 4, 5, 8, 9, 10, 11, 12, 13, 14, 15 };
        private void Apply(InputFrame frame, bool directPeer=false)
        {
            if (string.IsNullOrEmpty(frame.playerId)) return;
            Player player; if (!roster.TryGetValue(frame.playerId, out player) || !player.Connected) return;
            Phone phone;
            if (!phones.TryGetValue(frame.playerId, out phone) || closed || !phone.pad.added) return;
            if (EnablePeerInput && !AcceptSequence(frame,phone,directPeer)) return;
            double inputTime = SampleTime(frame); if (!Finite(inputTime)) return;
            // A phone sends what it still holds again every 400 ms under the same number. That is new motion only after a silence.
            bool repeat = phone.moving && !double.IsNaN(frame.seq) && frame.seq == phone.seq && frame.wire == phone.wire; phone.seq = frame.seq; phone.wire = frame.wire;
            float[] raw = phone.raw, b = phone.mapped; Array.Copy(frame.buttons, raw, 16);
            bool[] through; heldThrough.TryGetValue(frame.playerId, out through);
            if (frame.recovered)
            {
                // The host released this player after silence, then heard the same held state again. Those buttons never went up.
                if (through == null) through = new bool[16];
                for (int i = 0; i < 16; i++) if (raw[i] > 0.5f) through[i] = true;
                heldThrough[frame.playerId] = through;
            }
            if (through != null)
            {
                bool any = false;
                for (int i = 0; i < 16; i++) { if (!through[i]) continue; if (raw[i] > 0.5f) { raw[i] = 0; any = true; } else through[i] = false; }
                if (!any) heldThrough.Remove(frame.playerId);
            }
            int down = 0; for (int i = 0; i < 16; i++) if (phone.down[i] = raw[i] > 0.5f) down |= 1 << i;
            for (int i = 0; i < 16; i++) b[i] = raw[phone.map[i]];
            var state = new GamepadState { leftStick = new Vector2(frame.axes[0], -frame.axes[1]), rightStick = new Vector2(frame.axes[2], -frame.axes[3]), leftTrigger = b[6], rightTrigger = b[7] };
            for (int i = 0; i < PadPositions.Length; i++) state = state.WithButton(PadButtons[i], b[PadPositions[i]] > 0.5f);
            InputSystem.QueueStateEvent(phone.pad, state); phone.seen = Time.unscaledTime; phone.neutral = false;
            var controls = InputReceived == null ? null : new Controls { axes = (float[])frame.axes.Clone(), buttons = (float[])frame.buttons.Clone() };
            if (!frame.moving || player.ForeignMotion) phone.moving = false;
            else if (!repeat)
            {
                phone.moving = true; phone.motion = new MotionSample(inputTime, frame.qx, frame.qy, frame.qz, frame.qw, frame.gyro, frame.accel, down);
                MotionReceived?.Invoke(phone.id, phone.motion);
                if (closed || !phone.pad.added) return; // the listener may have ended the game
            }
            if (controls != null) InputReceived?.Invoke(phone.id, controls, inputTime);
        }
        private void Reconcile(RosterEntry[] entries)
        {
            if (entries == null) return;
            var next = new Dictionary<string, Player>();
            foreach (var entry in entries) {
                if (entry == null || string.IsNullOrEmpty(entry.id) || next.ContainsKey(entry.id)) return;
                if (entry.motion != null) motions[entry.id] = entry.motion;
                if (entry.connected) PhoneToRelay(entry.id, entry.connection);
                next.Add(entry.id, new Player(entry.id, entry.name ?? "", entry.connected, entry.connected ? MotionFor(entry.id) : null, entry.app, entry.connected ? entry.connection : null, entry.features, entry.foreignMotion));
            }
            var previous = new Dictionary<string, Player>(roster);
            roster.Clear(); foreach (var item in next) roster.Add(item.Key, item.Value);
            hasRoster = true;
            foreach (string id in new List<string>(phones.Keys)) { Player player; if (!next.TryGetValue(id, out player) || !player.Connected) Remove(id); }
            foreach (string id in previous.Keys) if (!next.ContainsKey(id)) { ForgetDiagnostics(id); heldThrough.Remove(id); ControllerRemoved?.Invoke(id); }
            foreach (var player in next.Values) if (player.Connected && !phones.ContainsKey(player.Id) && phones.Count < 32 && !closed) {
                var phone = new Phone { pad = InputSystem.AddDevice<Gamepad>("Controller+ " + player.Id), id = player.Id, neutral = true };
                phones.Add(player.Id, phone);
                ControllerJoined?.Invoke(player.Id, phone.pad);
                if (previous.ContainsKey(player.Id) && !closed && phone.pad.added) ControllerResumed?.Invoke(player.Id, phone.pad);
                // An input that overtook the list waits for these two, so a game always knows the player an input is from.
                InputFrame input; if (!closed && !paused && phone.pad.added && pendingInputs.TryGetValue(player.Id, out input) && input.receivedAt >= acceptInputAfter &&
                    System.Diagnostics.Stopwatch.GetTimestamp() - input.receivedAt <= System.Diagnostics.Stopwatch.Frequency) Apply(input);
            }
            pendingInputs.Clear();
            RosterChanged?.Invoke(Roster);
            if (snapshotPending) { snapshotPending = false; RosterSnapshot?.Invoke(Roster); }
        }
        private void DisconnectPhones()
        {
            ClearPeers(); ClearDiagnostics(); hasRoster = false; snapshotPending = false; pendingInputs.Clear();
            foreach (string id in new List<string>(roster.Keys)) roster[id] = roster[id].Away();
            foreach (string id in new List<string>(phones.Keys)) Remove(id);
            RosterChanged?.Invoke(Roster);
        }
        public void Remap(string playerId, int[] positions)
        {
            if (positions == null || positions.Length != 16) throw new ArgumentException("Provide sixteen button positions.");
            foreach (int index in positions) if (index < 0 || index > 15) throw new ArgumentOutOfRangeException(nameof(positions));
            Phone phone; if (phones.TryGetValue(playerId, out phone)) { Neutral(phone, false); heldThrough.Remove(playerId); phone.map = (int[])positions.Clone(); }
        }
        /// <summary>True means queued. False means the view is invalid (see the limits in the README), the host is not ready or the queue is full.</summary>
        public bool SetPrivateView(string playerId, PrivateView view) { return BuildView(playerId, view); }
        public void Haptic(string playerId, float intensity = 0.5f) { Enqueue(JsonUtility.ToJson(new HapticCommand { payload = new HapticPayload { playerId = playerId, intensity = Mathf.Clamp01(intensity) } }), false, new FeedbackPayload { playerId = playerId, mode = "rumble" }); }
        public bool RemovePlayer(string playerId) { if (string.IsNullOrEmpty(playerId) || !Enqueue(JsonUtility.ToJson(new RemoveCommand { payload = new RemovePayload { playerId = playerId } }), true)) return false; readouts.Remove(playerId); return true; }
        private void Neutral(Phone phone, bool rememberHeld = true)
        {
            if (rememberHeld && phone.id != null)
            {
                bool any = false; bool[] through; if (!heldThrough.TryGetValue(phone.id, out through)) through = new bool[16];
                for (int i = 0; i < 16; i++) if (phone.down[i]) { through[i] = true; any = true; }
                if (any) heldThrough[phone.id] = through;
            }
            Array.Clear(phone.down, 0, 16);
            if (phone.pad.added) InputSystem.QueueStateEvent(phone.pad, new GamepadState());
            phone.neutral = true; phone.moving = false;
        }
        private void ReleaseAll() { foreach (var phone in phones.Values) Neutral(phone); }
        private bool Remove(string playerId) {
            RetirePeer(playerId);
            foreach (var stale in outgoing) if (stale.Deadline>0 && stale.Feedback.playerId==playerId) stale.Cancelled=true;
            Phone phone; if (playerId == null || !phones.TryGetValue(playerId, out phone)) return false; Neutral(phone); if (phone.pad.added) InputState.Change(phone.pad, new GamepadState()); InputSystem.RemoveDevice(phone.pad); phones.Remove(playerId); ForgetDiagnostics(playerId); ControllerLeft?.Invoke(playerId); return true; }
        private void OnApplicationPause(bool value) { paused = value; acceptInputAfter = System.Diagnostics.Stopwatch.GetTimestamp(); if (value) { pendingInputs.Clear(); ReleaseAll(); } }
        private void OnApplicationFocus(bool value) { if (pauseOnFocusLoss) paused = !value; if (!value) { acceptInputAfter = System.Diagnostics.Stopwatch.GetTimestamp(); pendingInputs.Clear(); ReleaseAll(); } }
#if UNITY_WEBGL && !UNITY_EDITOR
        private void DestroyReceiver() { if (receiver != null) Destroy(receiver); receiver = null; }
#endif
        public void Close() { ReleaseOwner(); CloseCore(); }
        private void CloseCore()
        {
            bool wasReady = ready; closed = true; ready = false; generation++; retryAt = 0; ReleaseAll();
#if !UNITY_WEBGL || UNITY_EDITOR
            ReleaseLink();
#else
            if (webId != 0) ControllerPlusClose(webId); webId = 0;
            DestroyReceiver();
#endif
            foreach (string id in new List<string>(phones.Keys)) Remove(id);
            ClearPeers(); ClearDiagnostics(); roster.Clear(); pendingInputs.Clear(); heldThrough.Clear(); hasRoster = false; snapshotPending = false; InvitationToken = ""; JoinURL = "";
            ReceivedFrame ignoredFrame; while (Take(out ignoredFrame)) { } ClearOutgoing(); hostToken = null; endpoint = null; room = null; if (wasReady) ConnectionChanged?.Invoke(false);
        }
        private void OnDestroy() { Close(); foreach (var phone in phones.Values) if (phone.pad.added) InputSystem.RemoveDevice(phone.pad); phones.Clear(); }
    }
}
