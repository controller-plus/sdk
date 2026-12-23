using System;
using System.Collections.Generic;
using UnityEngine;

namespace ControllerPlus
{
    /// <summary>A swing of a Remote. The phone sends it once, right after the swing.</summary>
    [Serializable]
    public struct RemoteSwing
    {
        /// <summary>When the swing was fastest, in milliseconds of ControllerPlusInput.NowMilliseconds. `t` is the same moment on the phone's own clock.</summary>
        public double Time, t;
        /// <summary>`power` is 0 to 1, `speed` the fastest turning in radians a second (0 to 200).</summary>
        public float power, speed;
        /// <summary>`dir` is forehand, backhand, overhead or underhand; `hand` is left or right.</summary>
        public string dir, hand;
        private static readonly string[] Dirs = { "forehand", "backhand", "overhead", "underhand" };
        internal static readonly string[] Hands = { "left", "right" };
        /// <summary>From the payload of PlayerEvent. `Time` is then NaN: only the Swing event knows it.</summary>
        public static bool TryParse(string payloadJson, out RemoteSwing swing)
        {
            swing = default(RemoteSwing); if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); double power = double.NaN, speed = double.NaN, t = double.NaN; string dir = null, hand = null;
            json.Open('{');
            while (json.Next())
            {
                if (json.Is("power")) json.Number(out power); else if (json.Is("speed")) json.Number(out speed); else if (json.Is("t")) json.Number(out t);
                else if (json.Is("dir")) json.Choice(Dirs, out dir); else if (json.Is("hand")) json.Choice(Hands, out hand); else return false;
            }
            if (!json.Done || !PhonePayload.Within(power, 0, 1) || !PhonePayload.Within(speed, 0, 200) || !PhonePayload.Within(t, 0, 9007199254740991) || dir == null || hand == null) return false;
            swing = new RemoteSwing { Time = double.NaN, t = t, power = (float)power, speed = (float)speed, dir = dir, hand = hand }; return true;
        }
    }

    /// <summary>A quick jerk of a Remote without a swing, such as a reload or a shake.</summary>
    [Serializable]
    public struct RemoteFlick
    {
        /// <summary>When it was strongest, in milliseconds of ControllerPlusInput.NowMilliseconds. `t` is the same moment on the phone's own clock.</summary>
        public double Time, t;
        /// <summary>0 to 1.</summary>
        public float power;
        /// <summary>forward, up or down.</summary>
        public string dir;
        private static readonly string[] Dirs = { "forward", "up", "down" };
        /// <summary>From the payload of PlayerEvent. `Time` is then NaN: only the Flick event knows it.</summary>
        public static bool TryParse(string payloadJson, out RemoteFlick flick)
        {
            flick = default(RemoteFlick); if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); double power = double.NaN, t = double.NaN; string dir = null;
            json.Open('{');
            while (json.Next()) { if (json.Is("power")) json.Number(out power); else if (json.Is("t")) json.Number(out t); else if (json.Is("dir")) json.Choice(Dirs, out dir); else return false; }
            if (!json.Done || !PhonePayload.Within(power, 0, 1) || !PhonePayload.Within(t, 0, 9007199254740991) || dir == null) return false;
            flick = new RemoteFlick { Time = double.NaN, t = t, power = (float)power, dir = dir }; return true;
        }
    }

    /// <summary>The `controller-mode` event: which of the modes in the view the player uses now. It comes after a phone joins and on every change.</summary>
    [Serializable]
    public sealed class ControllerMode
    {
        /// <summary>gamepad, remote, wheel or flight.</summary>
        public string mode;
        /// <summary>left or right: the hand that holds a Remote.</summary>
        public string hand = "right";
        internal static readonly string[] Modes = { "gamepad", "remote", "wheel", "flight" };
        public static bool TryParse(string payloadJson, out ControllerMode value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); string mode = null, hand = null; bool handed = false;
            json.Open('{');
            while (json.Next()) { if (json.Is("mode")) json.Choice(ControllerMode.Modes, out mode); else if (json.Is("hand")) { handed = true; json.Choice(RemoteSwing.Hands, out hand); } else return false; }
            if (!json.Done || mode == null || handed && (mode != "remote" || hand == null)) return false;
            value = new ControllerMode { mode = mode, hand = hand ?? "right" }; return true;
        }
    }

    /// <summary>A key of a surface. Its own payload fields can be read from the same JSON with JsonUtility.</summary>
    [Serializable]
    public sealed class SurfaceKeyPress
    {
        /// <summary>What a confirm key sends: the value, or else the ID, of the key picked in its group. Also a key's own `target`. Null without one.</summary>
        public string target;
        /// <summary>hold or double, for a key that asks for those gestures. Null for a plain press.</summary>
        public string gesture;
        public static bool TryParse(string payloadJson, out SurfaceKeyPress press)
        {
            press = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); var read = new SurfaceKeyPress(); json.Open('{');
            while (json.Next())
            {
                if (json.Is("target")) read.target = PhonePayload.Scalar(ref json);
                else if (json.Is("gesture") && json.Peek == '"') json.Text(out read.gesture);
                else json.Skip();
            }
            if (!json.Done) return false; press = read; return true;
        }
    }

    /// <summary>Text the player sent from a keyboard. Spaces at its ends are already gone.</summary>
    [Serializable]
    public sealed class SurfaceText
    {
        public string text;
        public static bool TryParse(string payloadJson, out SurfaceText value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); string text = null; json.Open('{');
            while (json.Next()) { if (json.Is("text")) json.Text(out text); else json.Skip(); }
            if (!json.Done || text == null) return false; value = new SurfaceText { text = text }; return true;
        }
    }

    /// <summary>A piece of a line drawn on a canvas. A long line comes in pieces with the same `stroke`, each starting where the last one ended.</summary>
    [Serializable]
    public sealed class SurfaceStroke
    {
        /// <summary>Fractions of the paper: x from its left edge, y down from its top edge.</summary>
        public Vector2[] points;
        /// <summary>#RRGGBB.</summary>
        public string color;
        /// <summary>1 to 24.</summary>
        public float width;
        /// <summary>The number of the line on this phone. It starts again when the surface's ID changes.</summary>
        public int stroke;
        public static bool TryParse(string payloadJson, out SurfaceStroke value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); var points = new List<Vector2>(); var read = new SurfaceStroke { color = "#292d37", width = 4 }; double number; json.Open('{');
            while (json.Next())
            {
                if (json.Is("points"))
                {
                    var pair = new float[2]; json.Open('[');
                    while (json.More()) { if (points.Count >= 256 || !json.Numbers(pair, 2, -1e6, 1e6)) return false; points.Add(new Vector2(Mathf.Clamp01(pair[0]), Mathf.Clamp01(pair[1]))); }
                }
                else if (json.Is("color") && json.Peek == '"') json.Text(out read.color);
                else if (json.Is("width") && json.Peek != 'n') { if (json.Number(out number)) read.width = Mathf.Clamp((float)number, 1, 24); }
                else if (json.Is("stroke") && json.Peek != 'n') { if (json.Number(out number) && PhonePayload.Within(number, 0, int.MaxValue)) read.stroke = (int)number; }
                else json.Skip();
            }
            if (!json.Done || points.Count == 0 || !ControllerPlusView.IsColor(read.color)) return false;
            read.points = points.ToArray(); value = read; return true;
        }
    }

    /// <summary>The player took back their last line on a canvas: remove every piece with that number.</summary>
    [Serializable]
    public sealed class SurfaceUndo
    {
        /// <summary>-1 when the paper was already empty.</summary>
        public int stroke = -1;
        public static bool TryParse(string payloadJson, out SurfaceUndo value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); var read = new SurfaceUndo(); double number; json.Open('{');
            while (json.Next()) { if (json.Is("stroke") && json.Peek != 'n') { if (json.Number(out number) && PhonePayload.Within(number, 0, int.MaxValue)) read.stroke = (int)number; } else json.Skip(); }
            if (!json.Done) return false; value = read; return true;
        }
    }

    /// <summary>A trackpad's movement (its `pointer` event) or two-finger scrolling (its `scroll` event) since the last one.</summary>
    [Serializable]
    public sealed class SurfaceMove
    {
        /// <summary>To the right and down. At most 200 in each direction for a movement and 50 for scrolling.</summary>
        public float dx, dy;
        public static bool TryParse(string payloadJson, out SurfaceMove value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); double x = double.NaN, y = double.NaN; json.Open('{');
            while (json.Next()) { if (json.Is("dx")) json.Number(out x); else if (json.Is("dy")) json.Number(out y); else json.Skip(); }
            if (!json.Done || !PhonePayload.Within(x, -200, 200) || !PhonePayload.Within(y, -200, 200)) return false;
            value = new SurfaceMove { dx = (float)x, dy = (float)y }; return true;
        }
    }

    /// <summary>How many fingers are on a trackpad, from the event named by its touchEvent.</summary>
    [Serializable]
    public sealed class SurfaceTouch
    {
        /// <summary>0 to 5.</summary>
        public int fingers;
        /// <summary>The phone ended the touch, for example for a call.</summary>
        public bool cancelled;
        public static bool TryParse(string payloadJson, out SurfaceTouch value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); double fingers = double.NaN; bool cancelled = false; json.Open('{');
            while (json.Next()) { if (json.Is("fingers")) json.Number(out fingers); else if (json.Is("cancelled") && (json.Peek == 't' || json.Peek == 'f')) json.Flag(out cancelled); else json.Skip(); }
            if (!json.Done || !PhonePayload.Within(fingers, 0, 5)) return false;
            value = new SurfaceTouch { fingers = (int)fingers, cancelled = cancelled }; return true;
        }
    }

    /// <summary>A trackpad's click. A tap sends down and then up.</summary>
    [Serializable]
    public sealed class SurfaceClick
    {
        /// <summary>0 for one finger, 2 for two.</summary>
        public int button;
        public bool down;
        public static bool TryParse(string payloadJson, out SurfaceClick value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); double button = double.NaN; bool down = false, told = false; json.Open('{');
            while (json.Next()) { if (json.Is("button")) json.Number(out button); else if (json.Is("down") && (json.Peek == 't' || json.Peek == 'f')) { json.Flag(out down); told = true; } else json.Skip(); }
            if (!json.Done || !told || button != 0 && button != 2) return false;
            value = new SurfaceClick { button = (int)button, down = down }; return true;
        }
    }

    /// <summary>One edit from a keyboard that types live (its liveEvent): take `deleteBefore` characters away, then add `text`. Or a real key such as Enter.</summary>
    [Serializable]
    public sealed class SurfaceTyping
    {
        public int deleteBefore;
        public string text = "";
        /// <summary>Null for an edit.</summary>
        public string key;
        public static bool TryParse(string payloadJson, out SurfaceTyping value)
        {
            value = null; if (payloadJson == null) return false;
            var json = new JsonCursor(payloadJson); double back = 0; string text = null, key = null; json.Open('{');
            while (json.Next()) { if (json.Is("deleteBefore")) json.Number(out back); else if (json.Is("text")) json.Text(out text); else if (json.Is("key") && json.Peek == '"') json.Text(out key); else json.Skip(); }
            if (!json.Done || text == null && key == null || !PhonePayload.Within(back, 0, 65536)) return false;
            value = new SurfaceTyping { deleteBefore = (int)back, text = text ?? "", key = key }; return true;
        }
    }

    internal static class PhonePayload
    {
        internal static bool Within(double value, double low, double high) { return value >= low && value <= high; }
        internal static string Scalar(ref JsonCursor json)
        {
            string text; char next = json.Peek; if (next == '"') { json.Text(out text); return text; }
            int from = json.Here; return json.Skip() && next != 'n' && next != '{' && next != '[' ? json.Raw(from) : null;
        }
        /// An event name as the protocol allows it: a small letter, then up to 47 small letters, digits, dots, dashes or underscores.
        internal static bool EventName(string name)
        {
            if (string.IsNullOrEmpty(name) || name.Length > 48 || name[0] < 'a' || name[0] > 'z') return false;
            foreach (char c in name) if (!(c >= 'a' && c <= 'z' || c >= '0' && c <= '9' || c == '_' || c == '.' || c == '-')) return false;
            return true;
        }
        /// The payload of an event frame as it stands, {} without one, or null for one that is not an object.
        internal static string Of(string frame)
        {
            var json = new JsonCursor(frame); string payload = "{}"; json.Open('{');
            while (json.Next())
            {
                if (!json.Is("payload")) { json.Skip(); continue; }
                bool whole = json.Peek == '{'; int from = json.Here; json.Skip(); payload = whole ? json.Raw(from) : null;
            }
            return json.Done ? payload : null;
        }
    }

    public sealed partial class ControllerPlusInput
    {
        /// <summary>Everything a phone's player does besides the ordinary controls: player ID, event name and its payload as JSON. The keys, text, drawing and
        /// trackpad of a surface come here under the names the view gave them; read them with SurfaceKeyPress, SurfaceText, SurfaceStroke, SurfaceUndo,
        /// SurfaceMove, SurfaceTouch, SurfaceClick and SurfaceTyping. A game must still check that this player may do it now.</summary>
        public event Action<string, string, string> PlayerEvent;
        public event Action<string, RemoteSwing> Swing;
        public event Action<string, RemoteFlick> Flick;
        /// <summary>The player pressed CENTER on a Remote: the way it points now is straight ahead. The number is when, in milliseconds of NowMilliseconds.</summary>
        public event Action<string, double> RemoteCentred;

        private void RaisePlayerEvent(string id, string name, string raw, long receivedAt)
        {
            Player player; if (string.IsNullOrEmpty(id) || !roster.TryGetValue(id, out player) || !player.Connected) return;
            // The two path events are the SDK's own words between a phone and a game about their connection.
            if (!PhonePayload.EventName(name) || name == "sdk-path-drain" || name == "sdk-path-return") return;
            string payload = PhonePayload.Of(raw); if (payload == null) return;
            var swing = default(RemoteSwing); var flick = default(RemoteFlick); double t = 0; ControllerMode mode;
            if (name == "swing" && !RemoteSwing.TryParse(payload, out swing) || name == "flick" && !RemoteFlick.TryParse(payload, out flick) ||
                name == "remote-center" && !CentreTime(payload, out t) || name == "controller-mode" && !ControllerMode.TryParse(payload, out mode)) return;
            PlayerEvent?.Invoke(id, name, payload);
            if (closed || !roster.ContainsKey(id)) return;
            double received = receivedAt * 1000.0 / System.Diagnostics.Stopwatch.Frequency;
            if (name == "swing") { swing.Time = GestureTime(id, swing.t, received); Swing?.Invoke(id, swing); }
            else if (name == "flick") { flick.Time = GestureTime(id, flick.t, received); Flick?.Invoke(id, flick); }
            else if (name == "remote-center") RemoteCentred?.Invoke(id, GestureTime(id, t, received));
        }
        private static bool CentreTime(string payload, out double t)
        {
            var json = new JsonCursor(payload); t = double.NaN; json.Open('{');
            while (json.Next()) { if (!json.Is("t")) return false; json.Number(out t); }
            return json.Done && PhonePayload.Within(t, 0, 9007199254740991);
        }
        // A gesture carries the phone's own time, the clock its inputs are stamped with.
        private double GestureTime(string id, double t, double received)
        {
            InputClock clock; bool host; return clocks.TryGetValue(id, out clock) && !(hostClocks.TryGetValue(id, out host) && host) ? clock.Place(t, received) : received;
        }
    }
}
