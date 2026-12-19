using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;
using UnityEngine.InputSystem.LowLevel;

// Test fixture, compiled into the standalone player only when CONTROLLER_PLUS_QA_LOG is set. It leaves the imported Phone Dots
// sample untouched: it finds the sample's own components, adds one synthetic "physical" Gamepad, reports what the sample sees
// to a JSON-lines log, and runs commands from "<log>.cmd". It never sees or writes a host token or a join link.
public sealed class PlayerQa : MonoBehaviour
{
    [Serializable] private sealed class Cmd { public string cmd, id, title, path, cue; public float x, y; public int button; }
    private string log; private int frame;
    private ControllerPlusInput hub; private ControllerPlusLobby lobby; private MonoBehaviour dots;
    private Gamepad physical;
    private readonly Dictionary<string, int> edges = new Dictionary<string, int>();
    private readonly Dictionary<string, Gamepad> seen = new Dictionary<string, Gamepad>();

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    private static void Boot()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("CONTROLLER_PLUS_QA_LOG"))) return;
        var go = new GameObject("PlayerQa"); DontDestroyOnLoad(go); go.AddComponent<PlayerQa>();
    }

    private IEnumerator Start()
    {
        log = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_QA_LOG");
        physical = InputSystem.AddDevice<Gamepad>("QA Physical Pad");
        Write("start", "\"unity\":" + Q(Application.unityVersion) + ",\"platform\":" + Q(Application.platform.ToString()) + ",\"arch\":" + Q(SystemInfo.processorType) + ",\"graphics\":" + Q(SystemInfo.graphicsDeviceType.ToString()) + ",\"physical\":" + physical.deviceId);
        for (int i = 0; i < 100 && (hub == null || lobby == null); i++)
        {
            hub = FindFirstObjectByType<ControllerPlusInput>(); lobby = FindFirstObjectByType<ControllerPlusLobby>();
            foreach (var m in FindObjectsByType<MonoBehaviour>(FindObjectsSortMode.None)) if (m != null && m.GetType().Name == "PhoneDots") dots = m;
            yield return null;
        }
        if (hub == null || lobby == null || dots == null) { Write("error", "\"message\":\"the Phone Dots sample did not create its components\""); yield break; }
        lobby.RoomOpened += () => Write("opened", Snapshot());
        lobby.RoomClosed += r => Write("closed", "\"reason\":" + Q(r) + "," + Snapshot());
        lobby.RoomFailed += m => Write("failed", "\"message\":" + Q(m));
        hub.ControllerJoined += (id, pad) => Write("joined", "\"id\":" + Q(id) + ",\"device\":" + pad.deviceId + ",\"name\":" + Q(pad.name));
        hub.ControllerLeft += id => Write("left", "\"id\":" + Q(id));
        hub.ControllerRemoved += id => Write("removed", "\"id\":" + Q(id));
        hub.InputReceived += (id, c, t) => Write("input", "\"id\":" + Q(id) + ",\"south\":" + F(c.buttons[0]) + ",\"x\":" + F(c.axes[0]) + ",\"y\":" + F(c.axes[1]));
        Write("ready", Snapshot());
    }

    private void Update()
    {
        frame++;
        if (hub != null) foreach (var item in hub.PhoneGamepads)
        {
            var pad = item.Value; if (pad == null || !pad.added) continue;
            seen[item.Key] = pad;
            if (pad.buttonSouth.wasPressedThisFrame) { edges.TryGetValue(item.Key, out int n); edges[item.Key] = n + 1; }
        }
        if (string.IsNullOrEmpty(log)) return;
        string file = log + ".cmd";
        if (!File.Exists(file)) return;
        string[] lines = File.ReadAllLines(file); File.Delete(file);
        foreach (string line in lines) if (line.Trim().Length > 0) Run(JsonUtility.FromJson<Cmd>(line));
    }

    private void Run(Cmd c)
    {
        bool ok = true; string extra = "";
        try
        {
            switch (c.cmd)
            {
                case "state": break;
                case "pad": // drive the synthetic physical Gamepad: left stick and the south button
                    InputSystem.QueueStateEvent(physical, new GamepadState { leftStick = new Vector2(c.x, c.y), buttons = c.button != 0 ? 1u << (int)GamepadButton.South : 0u });
                    InputSystem.Update(); break;
                case "view": ok = hub.SetPrivateView(c.id, new ControllerPlusInput.PrivateView { title = c.title, text = "private" }); break;
                case "rumble": hub.Rumble(c.id, 0.5f, 0.5f, 100, "q1"); break;
                case "cue": hub.PlayFeedback(c.id, c.cue, 1, "q2"); break;
                case "qr": { byte[] png = lobby.QRTexture.EncodeToPNG(); File.WriteAllBytes(c.path, png); extra = ",\"bytes\":" + png.Length; break; }
                case "shot": StartCoroutine(Shot(c.path)); return;
                case "close": lobby.CloseRoom(); break;
                case "quit": Write("quit", ""); Application.Quit(); return;
                default: ok = false; break;
            }
        }
        catch (Exception ex) { ok = false; extra = ",\"threw\":" + Q(ex.GetType().Name + ": " + ex.Message); }
        Write("result", "\"cmd\":" + Q(c.cmd) + ",\"ok\":" + B(ok) + extra + "," + Snapshot());
    }

    private IEnumerator Shot(string path)
    {
        yield return new WaitForEndOfFrame();
        var tex = ScreenCapture.CaptureScreenshotAsTexture();
        File.WriteAllBytes(path, tex.EncodeToPNG()); int w = tex.width, h = tex.height; Destroy(tex);
        Write("result", "\"cmd\":\"shot\",\"ok\":true,\"width\":" + w + ",\"height\":" + h + "," + Snapshot());
    }

    // What the sample's own private bookkeeping says (press counter per phone), read by reflection from the imported PhoneDots.
    private string Dots()
    {
        var sb = new StringBuilder("[");
        try
        {
            var field = dots.GetType().GetField("dots", BindingFlags.NonPublic | BindingFlags.Instance);
            var map = field.GetValue(dots) as System.Collections.IDictionary; bool first = true;
            foreach (System.Collections.DictionaryEntry e in map)
            {
                var t = e.Value.GetType(); var b = BindingFlags.Public | BindingFlags.NonPublic | BindingFlags.Instance;
                var pos = (Vector2)t.GetField("position", b).GetValue(e.Value); int presses = (int)t.GetField("presses", b).GetValue(e.Value);
                var pad = t.GetField("pad", b).GetValue(e.Value) as Gamepad;
                if (!first) sb.Append(','); first = false;
                sb.Append("{\"id\":").Append(Q((string)e.Key)).Append(",\"presses\":").Append(presses).Append(",\"x\":").Append(F(pos.x)).Append(",\"y\":").Append(F(pos.y)).Append(",\"bound\":").Append(B(pad != null && pad.added)).Append('}');
            }
        }
        catch (Exception ex) { return "\"dotsError\":" + Q(ex.Message); }
        return "\"dots\":" + sb.Append(']');
    }

    private string Snapshot()
    {
        int phone = 0; foreach (var g in Gamepad.all) if (g.name.StartsWith("Controller+")) phone++;
        var sb = new StringBuilder("\"gamepads\":" + Gamepad.all.Count + ",\"phonePads\":" + phone);
        sb.Append(",\"physicalAdded\":").Append(B(physical != null && physical.added));
        if (physical != null && physical.added) sb.Append(",\"physicalX\":").Append(F(physical.leftStick.x.ReadValue())).Append(",\"physicalSouth\":").Append(B(physical.buttonSouth.isPressed));
        sb.Append(",\"edges\":{"); bool first = true; foreach (var e in edges) { if (!first) sb.Append(','); first = false; sb.Append(Q(e.Key)).Append(':').Append(e.Value); } sb.Append('}');
        sb.Append(",\"state\":").Append(Q(lobby != null ? lobby.State.ToString() : "none")).Append(",\"ready\":").Append(B(lobby != null && lobby.IsReady));
        sb.Append(",\"qr\":").Append(lobby != null && lobby.QRTexture != null ? lobby.QRTexture.width : 0).Append(",\"codeLength\":").Append(lobby != null ? lobby.JoinCode.Length : 0);
        sb.Append(',').Append(dots != null ? Dots() : "\"dots\":[]");
        return sb.ToString();
    }

    private void Write(string ev, string fields)
    {
        var line = new StringBuilder("{\"ev\":").Append(Q(ev)).Append(",\"frame\":").Append(frame).Append(",\"t\":").Append(Time.realtimeSinceStartup.ToString("0.000", CultureInfo.InvariantCulture));
        if (fields.Length > 0) line.Append(',').Append(fields);
        File.AppendAllText(log, line.Append("}\n").ToString());
    }
    private static string F(float v) { return v.ToString("0.###", CultureInfo.InvariantCulture); }
    private static string B(bool v) { return v ? "true" : "false"; }
    private static string Q(string s) { var r = new StringBuilder("\""); foreach (char c in s ?? "") { if (c == '"' || c == '\\') r.Append('\\').Append(c); else if (c < 32) r.Append("\\u").Append(((int)c).ToString("x4")); else r.Append(c); } return r.Append('"').ToString(); }
}
