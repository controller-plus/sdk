using System;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using UnityEngine;

namespace ControllerPlus
{
    public sealed partial class ControllerPlusInput
    {
        private static readonly string[] SupportedFeatures = { "input-time", "surface-patch", "motion-state", "view-result", "connection-info" };
        private readonly HashSet<string> features = new HashSet<string>();
        private readonly Dictionary<string, InputClock> clocks = new Dictionary<string, InputClock>();
        private readonly Dictionary<string, bool> hostClocks = new Dictionary<string, bool>();
        private readonly Dictionary<string, MotionState> motions = new Dictionary<string, MotionState>();
        public IReadOnlyCollection<string> Features { get { return new List<string>(features).AsReadOnly(); } }
        /// <summary>Input time uses Stopwatch's monotonic milliseconds, as NowMilliseconds does.</summary>
        public static double NowMilliseconds { get { return System.Diagnostics.Stopwatch.GetTimestamp() * 1000.0 / System.Diagnostics.Stopwatch.Frequency; } }
        public event Action<string, Controls, double> InputReceived;
        public event Action<string, MotionState> Status;
        public event Action<string, string, string> ViewResult;
        public sealed class MotionState
        {
            public string Tilt { get; }
            public bool Receiving { get; }
            internal MotionState(string tilt, bool receiving) { Tilt = tilt; Receiving = receiving; }
        }
        [Serializable] private sealed class MotionData { public string tilt; public bool receiving; }
        public sealed class ClockEstimate
        {
            public double OffsetMs { get; }
            public double JitterMs { get; }
            public int Samples { get; }
            internal ClockEstimate(double offset, double jitter, int samples) { OffsetMs = offset; JitterMs = jitter; Samples = samples; }
        }
        public ClockEstimate Clock(string playerId) { InputClock clock; return clocks.TryGetValue(playerId, out clock) ? clock.Read() : null; }
        private MotionState MotionFor(string id) { MotionState motion; return motions.TryGetValue(id, out motion) ? motion : null; }
        private void ForgetDiagnostics(string id) { clocks.Remove(id); hostClocks.Remove(id); motions.Remove(id); }
        private void ClearDiagnostics() { clocks.Clear(); hostClocks.Clear(); motions.Clear(); features.Clear(); }
        private static bool Finite(double value) { return !double.IsNaN(value) && !double.IsInfinity(value); }
        private static bool Stamp(double value) { return Finite(value) && value >= 0 && value <= 9007199254740991.0; }
        private double SampleTime(InputFrame frame)
        {
            double arrival = frame.receivedAt * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
            if (!features.Contains("input-time")) return arrival;
            bool host = !double.IsNaN(frame.time);
            double stamp = host ? frame.time : frame.at;
            if (double.IsNaN(stamp)) return arrival;
            if (!Stamp(stamp) || host && !double.IsNaN(frame.at)) return double.NaN;
            bool sequence = !double.IsNaN(frame.seq), wire = frame.wire == 1;
            if (sequence && (!Stamp(frame.seq) || Math.Floor(frame.seq) != frame.seq || wire && frame.seq > 65535)) return double.NaN;
            InputClock clock; bool previousHost;
            if (!clocks.TryGetValue(frame.playerId, out clock) || !hostClocks.TryGetValue(frame.playerId, out previousHost) || previousHost != host)
            { clock = new InputClock(); clocks[frame.playerId] = clock; hostClocks[frame.playerId] = host; }
            return clock.Sample(stamp, arrival, sequence, frame.seq, wire);
        }
        private void AcceptMotion(Frame frame)
        {
            if (!ready || !features.Contains("motion-state") || string.IsNullOrEmpty(frame.playerId) || frame.motion == null) return;
            string tilt = frame.motion.tilt;
            if (tilt != "on" && tilt != "off" && tilt != "needs-permission" && tilt != "denied" && tilt != "unavailable") return;
            Player player;
            if (hasRoster && (!roster.TryGetValue(frame.playerId, out player) || !player.Connected)) return;
            var motion = new MotionState(tilt, frame.motion.receiving); motions[frame.playerId] = motion;
            if (roster.TryGetValue(frame.playerId, out player)) roster[frame.playerId] = player.With(motion, player.Connection);
            Status?.Invoke(frame.playerId, motion);
        }
        private sealed class InputClock
        {
            private readonly List<double> arrivals = new List<double>(), offsets = new List<double>();
            private double raw, source, arrival, sequence;
            private bool hasSequence, wireSequence;
            internal double Sample(double at, double received, bool sequenced, double seq, bool wire)
            {
                if (sequenced && hasSequence && wire == wireSequence)
                {
                    double difference = seq - sequence;
                    if (wire) { difference = (difference + 65536) % 65536; if (difference >= 32768) difference = -1; }
                    if (difference <= 0) return received;
                }
                double nextRaw = at % 4294967296.0, nextSource = at;
                if (offsets.Count > 0)
                {
                    double delta = nextRaw - raw;
                    if (delta < -2147483648.0) delta += 4294967296.0; else if (delta > 2147483648.0) delta -= 4294967296.0;
                    nextSource = source + delta;
                    if (delta < 0 || received < arrival || Math.Abs(received - arrival - delta) > 1000) { arrivals.Clear(); offsets.Clear(); nextSource = at; }
                }
                raw = nextRaw; source = nextSource; arrival = received; sequence = seq; hasSequence = sequenced; wireSequence = wire;
                while (arrivals.Count > 0 && received - arrivals[0] > 10000) { arrivals.RemoveAt(0); offsets.RemoveAt(0); }
                arrivals.Add(received); offsets.Add(received - source);
                if (offsets.Count > 128) { arrivals.RemoveAt(0); offsets.RemoveAt(0); }
                return Math.Min(received, source + Least());
            }
            private double Least() { double least = offsets[0]; for (int i = 1; i < offsets.Count; i++) if (offsets[i] < least) least = offsets[i]; return least; }
            /// Another stamp of the same phone clock, such as a gesture's own time.
            internal double Place(double at, double received)
            {
                if (offsets.Count == 0) return received;
                double delta = at % 4294967296.0 - raw; if (delta < -2147483648.0) delta += 4294967296.0; else if (delta > 2147483648.0) delta -= 4294967296.0;
                double time = source + delta + Least(); return time <= received && received - time <= 1000 ? time : received;
            }
            internal ClockEstimate Read()
            {
                if (offsets.Count == 0) return null;
                var sorted = offsets.ToArray(); Array.Sort(sorted);
                return new ClockEstimate(sorted[0], sorted[(int)Math.Ceiling((sorted.Length - 1) * .9)] - sorted[0], sorted.Length);
            }
        }
        internal static string Quote(string value)
        {
            var result = new StringBuilder("\"");
            foreach (char c in value) { if (c == '"' || c == '\\') result.Append('\\').Append(c); else if (c < 32) result.Append("\\u").Append(((int)c).ToString("x4")); else result.Append(c); }
            return result.Append('"').ToString();
        }
        private static bool PatchId(string id, int maximum) { return !string.IsNullOrEmpty(id) && id.Length <= maximum && id != "__proto__" && id != "constructor" && id != "prototype"; }
        /// <summary>Display-only fields, including LCD sub/meter/flash. Null deletes a field; nested objects replace it.</summary>
        public sealed class SurfacePatch
        {
            public string Surface;
            public IReadOnlyDictionary<string, IReadOnlyDictionary<string, object>> Parts;
            public IReadOnlyDictionary<string, IReadOnlyDictionary<string, object>> Keys;
        }
        public bool PatchSurface(string playerId, SurfacePatch patch)
        {
            if (string.IsNullOrEmpty(playerId) || patch == null || !PatchId(patch.Surface, 60)) return false;
            int targets = 0; var fields = new List<string> { "\"surface\":" + Quote(patch.Surface) }; string group;
            if (patch.Parts != null) { if (!PatchGroup(patch.Parts, false, ref targets, out group)) return false; fields.Add("\"parts\":" + group); }
            if (patch.Keys != null) { if (!PatchGroup(patch.Keys, true, ref targets, out group)) return false; fields.Add("\"keys\":" + group); }
            string json = "{" + string.Join(",", fields) + "}";
            return features.Contains("surface-patch") && Encoding.UTF8.GetByteCount(json) <= 14000 && Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"surface-patch\",\"payload\":{\"playerId\":" + Quote(playerId) + ",\"patch\":" + json + "}}");
        }
        private static bool PatchDisplay(object value, bool meter, out string json)
        {
            json = null; var display = value as IReadOnlyDictionary<string, object>;
            if (display == null) return false;
            var fields = new List<string>();
            foreach (var field in display)
            {
                string name = field.Key; object item = field.Value; string encoded;
                int maximum = meter && name == "label" ? 24 : !meter && name == "text" ? 120 : !meter && name == "id" ? 40 : -1;
                if (maximum >= 0 || !meter && name == "tone")
                {
                    string text = item as string;
                    if (text == null || maximum >= 0 && text.Length > maximum) return false;
                    if (name == "tone" && text != "normal" && text != "good" && text != "bad" && text != "alert" && text != "dim") return false;
                    encoded = Quote(text);
                }
                else if (meter && (name == "value" || name == "max"))
                {
                    if (!(item is byte || item is sbyte || item is short || item is ushort || item is int || item is uint || item is long || item is ulong || item is float || item is double || item is decimal)) return false;
                    double number = Convert.ToDouble(item, CultureInfo.InvariantCulture);
                    if (!Finite(number) || number < (name == "max" ? 1 : 0) || number > 1e9) return false;
                    encoded = number.ToString("R", CultureInfo.InvariantCulture);
                }
                else return false;
                fields.Add(Quote(name) + ":" + encoded);
            }
            json = "{" + string.Join(",", fields) + "}"; return true;
        }
        private static bool PatchGroup(IReadOnlyDictionary<string, IReadOnlyDictionary<string, object>> targets, bool keys, ref int count, out string json)
        {
            json = null; var entries = new List<string>();
            foreach (var target in targets)
            {
                if (++count > 160 || !PatchId(target.Key, 40) || target.Value == null) return false;
                var fields = new List<string>();
                foreach (var field in target.Value)
                {
                    string name = field.Key; object value = field.Value; int maximum = -1;
                    if (!keys && name == "title") maximum = 80; else if (!keys && name == "text") maximum = 512; else if (!keys && name == "sub") maximum = 256;
                    else if (keys && name == "label") maximum = 96; else if (keys && name == "badge") maximum = 12;
                    bool flag = keys && (name == "selected" || name == "disabled"), tone = keys && name == "badgeTone", color = keys && name == "color";
                    bool display = !keys && (name == "meter" || name == "flash");
                    if (maximum < 0 && !flag && !tone && !color && !display) return false;
                    string encoded = "null";
                    if (value != null)
                    {
                        if (display) { if (!PatchDisplay(value, name == "meter", out encoded)) return false; }
                        else if (flag) { if (!(value is bool)) return false; encoded = (bool)value ? "true" : "false"; }
                        else
                        {
                            string text = value as string; if (text == null || maximum >= 0 && text.Length > maximum) return false;
                            if (tone && text != "normal" && text != "alert" && text != "good") return false;
                            if (color) { if ((text.Length != 7 && text.Length != 9) || text[0] != '#') return false; for (int i = 1; i < text.Length; i++) if (!Uri.IsHexDigit(text[i])) return false; }
                            encoded = Quote(text);
                        }
                    }
                    fields.Add(Quote(name) + ":" + encoded);
                }
                entries.Add(Quote(target.Key) + ":{" + string.Join(",", fields) + "}");
            }
            json = "{" + string.Join(",", entries) + "}"; return true;
        }
        [Serializable] public sealed class CompactButton { public string id, label; }
        private bool BuildView(string playerId, PrivateView view)
        {
            if (string.IsNullOrEmpty(playerId) || view == null || view.id != null && (view.id.Length == 0 || view.id.Length > 64)) return false;
            string json = JsonUtility.ToJson(view); var fields = new List<string>();
            if (view.playerLabel != null)
            {
                if (view.playerLabel.Length < 1 || view.playerLabel.Length > 16) return false;
                foreach (char c in view.playerLabel) if (c < 32 || c > 126) return false;
                fields.Add("\"playerLabel\":" + Quote(view.playerLabel));
            }
            if (view.playerColor != null)
            {
                if (view.playerColor.Length != 7 || view.playerColor[0] != '#') return false;
                for (int i = 1; i < 7; i++) if (!Uri.IsHexDigit(view.playerColor[i])) return false;
                fields.Add("\"playerColor\":" + Quote(view.playerColor));
            }
            if (view.id != null) fields.Add("\"id\":" + Quote(view.id));
            if (view.layout != null) { if (view.layout != "compact" && view.layout != "full" && view.layout != "classic") return false; fields.Add("\"layout\":" + Quote(view.layout)); }
            if (view.move != null) { if (view.move != "stick" && view.move != "dpad") return false; fields.Add("\"move\":" + Quote(view.move)); }
            if (view.buttons != null)
            {
                if (view.buttons.Length < 1 || view.buttons.Length > 4) return false;
                var buttons = new List<string>(); var ids = new HashSet<string>();
                foreach (var button in view.buttons) { if (button == null || (button.id != "face.south" && button.id != "face.east" && button.id != "face.west" && button.id != "face.north") || !ids.Add(button.id) || button.label == null || button.label.Length > 12) return false; buttons.Add(JsonUtility.ToJson(button)); }
                fields.Add("\"buttons\":[" + string.Join(",", buttons) + "]");
            }
            if (view.start) fields.Add("\"start\":true");
            if (view.captions != null) { var captions = new List<string>(); foreach (var caption in view.captions) { if (string.IsNullOrEmpty(caption.Key) || caption.Value == null) return false; captions.Add(Quote(caption.Key) + ":" + Quote(caption.Value)); } fields.Add("\"captions\":{" + string.Join(",", captions) + "}"); }
            if (fields.Count > 0) json = json.Substring(0, json.Length - 1) + "," + string.Join(",", fields) + "}";
            if (Encoding.UTF8.GetByteCount(json) > 14000 || !Enqueue("{\"v\":1,\"type\":\"command\",\"command\":\"view\",\"payload\":{\"playerId\":" + Quote(playerId) + ",\"view\":" + json + "}}")) return false;
            readouts.Remove(playerId); return true;
        }
    }
}
