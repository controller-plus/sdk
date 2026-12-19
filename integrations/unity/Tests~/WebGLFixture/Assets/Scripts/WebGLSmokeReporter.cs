using System;
using System.Collections.Generic;
using System.Globalization;
using System.Reflection;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Reports what the integration did as "CPSMOKE {json}" console lines, which the Node driver reads from the
// browser. Same signals as the Editor SmokeReporter, minus files. It never prints the endpoint or the token.
public sealed class WebGLSmokeReporter : MonoBehaviour
{
    private ControllerPlusInput hub;
    private readonly Dictionary<string, string> last = new Dictionary<string, string>();
    private readonly Dictionary<string, int> edges = new Dictionary<string, int>();
    private FieldInfo dotsField;
    private InputAction south;
    private int frame;

    private void Start()
    {
        hub = FindFirstObjectByType<ControllerPlusInput>();
        dotsField = typeof(PhoneDots).GetField("dots", BindingFlags.NonPublic | BindingFlags.Instance);
        south = new InputAction("south", InputActionType.Button, "<Gamepad>/buttonSouth");
        south.started += c => Write("action", "\"phase\":\"started\",\"device\":" + c.control.device.deviceId);
        south.canceled += c => Write("action", "\"phase\":\"canceled\",\"device\":" + c.control.device.deviceId);
        south.Enable();
        Write("start", "\"unity\":" + Quote(Application.unityVersion) + ",\"platform\":" + Quote(Application.platform.ToString()) + ",\"editor\":" + Bool(Application.isEditor));
        hub.ControllerJoined += (id, pad) => Write("joined", Id(id) + ",\"device\":" + pad.deviceId + ",\"phonePads\":" + hub.PhoneGamepads.Count + ",\"allGamepads\":" + Gamepad.all.Count);
        hub.ControllerResumed += (id, pad) => Write("resumed", Id(id));
        hub.ControllerLeft += id => Write("left", Id(id) + ",\"phonePads\":" + hub.PhoneGamepads.Count);
        hub.ControllerRemoved += id => Write("removed", Id(id));
        hub.ConnectionChanged += c => Write("connection", "\"connected\":" + Bool(c));
        hub.ConnectionError += m => Write("error", "\"message\":" + Quote(m));
        hub.RosterSnapshot += p => Write("snapshot", "\"players\":" + p.Count);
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
            if (pad.buttonSouth.wasPressedThisFrame) edges[id] = (edges.TryGetValue(id, out var n) ? n : 0) + 1;
            string text = Id(id) + ",\"x\":" + stick.x.ToString("0.###", CultureInfo.InvariantCulture) + ",\"y\":" + stick.y.ToString("0.###", CultureInfo.InvariantCulture) +
                ",\"south\":" + Bool(pad.buttonSouth.isPressed) + ",\"east\":" + Bool(pad.buttonEast.isPressed) + ",\"edges\":" + (edges.TryGetValue(id, out var e) ? e : 0) + ",\"sample\":" + Sample(id);
            if (!last.TryGetValue(id, out var old) || old != text) { last[id] = text; Write("pad", text); }
        }
    }

    private string Sample(string id)
    {
        var dots = (System.Collections.IDictionary)dotsField.GetValue(FindFirstObjectByType<PhoneDots>());
        if (!dots.Contains(id)) return "null";
        object dot = dots[id];
        var t = dot.GetType();
        return "{\"presses\":" + (int)t.GetField("presses").GetValue(dot) + ",\"bound\":" + Bool(t.GetField("pad").GetValue(dot) != null) + "}";
    }

    private void Write(string ev, string fields)
    {
        var line = new StringBuilder("CPSMOKE {\"ev\":").Append(Quote(ev)).Append(",\"t\":").Append(Time.realtimeSinceStartup.ToString("0.000", CultureInfo.InvariantCulture)).Append(",\"frame\":").Append(frame);
        if (fields.Length > 0) line.Append(',').Append(fields);
        Debug.Log(line.Append('}').ToString());
    }
    private static string Id(string id) { return "\"id\":" + Quote(id); }
    private static string Bool(bool v) { return v ? "true" : "false"; }
    private static string Quote(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }
}
