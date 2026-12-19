using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Reflection;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Test code for scripts/unity-install-check.mjs. Starts itself when CONTROLLER_PLUS_INSTALL_LOG is set, so the
// sample scene stays untouched, and writes what the sample and the package did to a JSON-lines file.
// The driver ends the run by creating "<log>.quit". It never logs a join link or token.
public sealed class InstallReporter : MonoBehaviour
{
    private ControllerPlusInput hub;
    private ControllerPlusLobby lobby;
    private PhoneDots dots;
    private string path;
    private readonly Dictionary<string, string> last = new Dictionary<string, string>();
    private readonly Dictionary<string, int> edges = new Dictionary<string, int>();
    private string lastLobby = "";
    private int lastCubes = -1;
    private int frame;

    [RuntimeInitializeOnLoadMethod(RuntimeInitializeLoadType.AfterSceneLoad)]
    private static void Boot()
    {
        if (string.IsNullOrEmpty(Environment.GetEnvironmentVariable("CONTROLLER_PLUS_INSTALL_LOG"))) return;
        new GameObject("InstallReporter").AddComponent<InstallReporter>();
    }

    private void Start()
    {
        path = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_INSTALL_LOG");
        hub = FindFirstObjectByType<ControllerPlusInput>();
        dots = FindFirstObjectByType<PhoneDots>();
        bool inputSystem =
#if ENABLE_INPUT_SYSTEM
            true;
#else
            false;
#endif
        Write("start", "\"unity\":" + Quote(Application.unityVersion) + ",\"inputSystem\":" + Bool(inputSystem) + ",\"scene\":" + Quote(UnityEngine.SceneManagement.SceneManager.GetActiveScene().name) + ",\"hasHub\":" + Bool(hub != null) + ",\"hasDots\":" + Bool(dots != null));
        if (hub == null) return;
        hub.ControllerJoined += (id, pad) => Write("joined", Id(id) + ",\"device\":" + pad.deviceId + ",\"phonePads\":" + hub.PhoneGamepads.Count);
        hub.ControllerLeft += id => Write("left", Id(id));
        hub.ControllerRemoved += id => Write("removed", Id(id));
        hub.ConnectionChanged += c => Write("connection", "\"connected\":" + Bool(c));
        hub.ConnectionError += m => Write("error", "\"message\":" + Quote(m));
    }

    private void Update()
    {
        frame++;
        if (hub == null) return;
        if (lobby == null) lobby = FindFirstObjectByType<ControllerPlusLobby>();
        if (lobby != null)
        {
            var qr = lobby.QRTexture;
            string text = "\"ready\":" + Bool(lobby.IsReady) + ",\"code\":" + Quote(lobby.JoinCode) + ",\"hasUrl\":" + Bool(!string.IsNullOrEmpty(lobby.JoinURL)) +
                ",\"qr\":" + (qr != null ? qr.width + "" : "0") + ",\"status\":" + Quote(lobby.StatusMessage);
            if (text != lastLobby) { lastLobby = text; Write("lobby", text); }
        }
        int cubes = FindObjectsByType<MeshFilter>(FindObjectsSortMode.None).Length;
        if (cubes != lastCubes) { lastCubes = cubes; Write("cubes", "\"count\":" + cubes); }
        foreach (var item in hub.PhoneGamepads)
        {
            var pad = item.Value;
            if (pad == null || !pad.added) continue;
            string id = item.Key;
            Vector2 stick = pad.leftStick.ReadValue();
            if (pad.buttonSouth.wasPressedThisFrame) edges[id] = (edges.TryGetValue(id, out var n) ? n : 0) + 1;
            string text = Id(id) + ",\"x\":" + stick.x.ToString("0.###", CultureInfo.InvariantCulture) + ",\"edges\":" + (edges.TryGetValue(id, out var e) ? e : 0) + ",\"sample\":" + Sample(id);
            if (!last.TryGetValue(id, out var old) || old != text) { last[id] = text; Write("pad", text); }
        }
        string quit = path + ".quit";
        if (File.Exists(quit)) { File.Delete(quit); Write("quit", ""); Application.Quit(); UnityEditorExit(); }
    }

    private string Sample(string id)
    {
        if (dots == null) return "null";
        var field = typeof(PhoneDots).GetField("dots", BindingFlags.NonPublic | BindingFlags.Instance);
        var map = (System.Collections.IDictionary)field.GetValue(dots);
        if (!map.Contains(id)) return "null";
        object dot = map[id];
        var t = dot.GetType();
        return "{\"presses\":" + (int)t.GetField("presses").GetValue(dot) + ",\"bound\":" + Bool(t.GetField("pad").GetValue(dot) != null) + "}";
    }

    private static void UnityEditorExit()
    {
#if UNITY_EDITOR
        UnityEditor.EditorApplication.Exit(0);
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
