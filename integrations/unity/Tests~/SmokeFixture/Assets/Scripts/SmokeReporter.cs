using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Writes what the integration did to a JSON-lines file so the Node driver can check real Unity
// behavior: events, the state of every phone Gamepad, and the Phone Dots sample's own counters.
// Control: the driver creates "<log>.quit" to end the run, or "<log>.connect" containing
// "endpoint room token" to call Connect again (used to test a refused session).
public sealed class SmokeReporter : MonoBehaviour
{
    private ControllerPlusInput hub;
    private string path;
    private readonly Dictionary<string, string> last = new Dictionary<string, string>();
    private readonly Dictionary<string, int> edges = new Dictionary<string, int>();
    private FieldInfo dotsField;
    private int frame;
    private InputAction south;

    private void Start()
    {
        path = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SMOKE_LOG");
        hub = FindFirstObjectByType<ControllerPlusInput>();
        dotsField = typeof(PhoneDots).GetField("dots", BindingFlags.NonPublic | BindingFlags.Instance);
        south = new InputAction("south", InputActionType.Button, "<Gamepad>/buttonSouth");
        south.started += c => Write("action", "\"phase\":\"started\",\"device\":" + c.control.device.deviceId);
        south.canceled += c => Write("action", "\"phase\":\"canceled\",\"device\":" + c.control.device.deviceId);
        south.Enable();
        Write("start", "\"unity\":" + Quote(Application.unityVersion) + ",\"inputSystem\":true");
        hub.ControllerJoined += (id, pad) => { Write("joined", Id(id) + ",\"device\":" + pad.deviceId + ",\"added\":" + Bool(pad.added) + ",\"south\":" + Bool(pad.buttonSouth.isPressed) + ",\"phonePads\":" + hub.PhoneGamepads.Count + ",\"allGamepads\":" + Gamepad.all.Count); };
        hub.ControllerResumed += (id, pad) => Write("resumed", Id(id));
        hub.ControllerLeft += id => Write("left", Id(id) + ",\"phonePads\":" + hub.PhoneGamepads.Count);
        hub.ControllerRemoved += id => Write("removed", Id(id));
        hub.ConnectionChanged += c => Write("connection", "\"connected\":" + Bool(c));
        hub.ConnectionError += m => Write("error", "\"message\":" + Quote(m));
        hub.InvitationChanged += (t, u) => Write("invitation", "\"hasToken\":" + Bool(!string.IsNullOrEmpty(t)));
        hub.RosterSnapshot += p => Write("snapshot", "\"players\":" + p.Count);
        hub.PlayerEventJson += j => Write("player-event", "\"bytes\":" + j.Length);
        hub.InputReceived += (id, c, t) => Write("input-received", Id(id) + ",\"south\":" + c.buttons[0].ToString(CultureInfo.InvariantCulture));
    }

    private void Update()
    {
        frame++;
        foreach (var item in hub.PhoneGamepads)
        {
            var pad = item.Value;
            if (pad == null || !pad.added) continue;
            string id = item.Key;
            Vector2 stick = pad.leftStick.ReadValue();
            bool south = pad.buttonSouth.isPressed, east = pad.buttonEast.isPressed;
            if (pad.buttonSouth.wasPressedThisFrame) edges[id] = (edges.TryGetValue(id, out var n) ? n : 0) + 1;
            string text = Id(id) + ",\"x\":" + stick.x.ToString("0.###", CultureInfo.InvariantCulture) + ",\"y\":" + stick.y.ToString("0.###", CultureInfo.InvariantCulture) +
                ",\"south\":" + Bool(south) + ",\"east\":" + Bool(east) + ",\"edges\":" + (edges.TryGetValue(id, out var e) ? e : 0) + ",\"sample\":" + Sample(id);
            if (!last.TryGetValue(id, out var old) || old != text) { last[id] = text; Write("pad", text); }
        }
        // A state change on a phone that left is reported once so the driver sees the final value.
        string command = path + ".quit";
        if (File.Exists(command)) { File.Delete(command); Write("quit", ""); Quit(); }
        command = path + ".connect";
        if (File.Exists(command))
        {
            string[] parts = File.ReadAllText(command).Trim().Split(' ');
            File.Delete(command);
            try { hub.Connect(parts[0], parts[1], parts[2]); } catch (Exception ex) { Write("connect-threw", "\"message\":" + Quote(ex.Message)); }
        }
    }

    private string Sample(string id)
    {
        var dots = (System.Collections.IDictionary)dotsField.GetValue(FindFirstObjectByType<PhoneDots>());
        if (!dots.Contains(id)) return "null";
        object dot = dots[id];
        var t = dot.GetType();
        int presses = (int)t.GetField("presses").GetValue(dot);
        bool bound = t.GetField("pad").GetValue(dot) != null;
        return "{\"presses\":" + presses + ",\"bound\":" + Bool(bound) + "}";
    }

    private static void Quit()
    {
#if UNITY_EDITOR
        UnityEditor.EditorApplication.Exit(0);
#else
        Application.Quit();
#endif
    }

    private void Write(string ev, string fields)
    {
        if (string.IsNullOrEmpty(path)) return;
        var line = new StringBuilder("{\"ev\":").Append(Quote(ev)).Append(",\"t\":").Append(Time.realtimeSinceStartup.ToString("0.000", CultureInfo.InvariantCulture)).Append(",\"frame\":").Append(frame);
        if (fields.Length > 0) line.Append(',').Append(fields);
        File.AppendAllText(path, line.Append("}\n").ToString());
    }
    private static string Id(string id) { return "\"id\":" + Quote(id); }
    private static string Bool(bool v) { return v ? "true" : "false"; }
    private static string Quote(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }
}
