using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Test fixture. Runs commands from "<log>.cmd" (one JSON object per line) against real ControllerPlusLobby components
// and writes what happened to a JSON-lines log for the Node driver. It never writes a host token (it never sees one).
public sealed class LobbyReporter : MonoBehaviour
{
    [Serializable] private sealed class Cmd { public string cmd, name = "Lobby", id, gameName, relay, path, playerId, title, endpoint, room, token; public int max = 4; public bool flag; public string[] batch; }
    private readonly Dictionary<string, ControllerPlusLobby> lobbies = new Dictionary<string, ControllerPlusLobby>();
    private readonly Dictionary<string, GameObject> objects = new Dictionary<string, GameObject>();
    private string path; private int frame; private Gamepad devPad;

    private void Start()
    {
        path = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SMOKE_LOG");
        Write("start", "\"unity\":" + Q(Application.unityVersion) + ",\"platform\":" + Q(Application.platform.ToString()));
    }

    private void Update()
    {
        frame++;
        string quit = path + ".quit";
        if (File.Exists(quit)) { File.Delete(quit); Write("quit", ""); Quit(); return; }
        string file = path + ".cmd";
        if (!File.Exists(file)) return;
        string[] lines = File.ReadAllLines(file); File.Delete(file);
        foreach (string line in lines) if (line.Trim().Length > 0) Run(JsonUtility.FromJson<Cmd>(line));
    }

    private ControllerPlusLobby Lobby(string name) { ControllerPlusLobby lobby; return lobbies.TryGetValue(name, out lobby) && lobby != null ? lobby : null; }

    private void Run(Cmd c)
    {
        bool ok = true; string extra = "";
        ControllerPlusLobby lobby = Lobby(c.name);
        try
        {
            switch (c.cmd)
            {
                case "make": Make(c.name, true); break;
                case "make-input-only": { var go = new GameObject(c.name); objects[c.name] = go; go.AddComponent<ControllerPlusInput>(); break; }
                case "open": ok = lobby.OpenRoom(c.id, c.gameName, c.max, string.IsNullOrEmpty(c.relay) ? null : c.relay); break;
                case "home": Home(c.relay); break;
                case "close": lobby.CloseRoom(); break;
                case "rotate": ok = lobby.RotateInvitation(); break;
                case "hide": lobby.ShowPairing = c.flag; break;
                case "destroy": Destroy(objects[c.name]); break;
                case "disable": objects[c.name].SetActive(false); break;
                case "enable": objects[c.name].SetActive(true); break;
                case "direct": objects[c.name].GetComponent<ControllerPlusInput>().Connect(c.endpoint, c.room, c.token); break;
                case "direct-close": objects[c.name].GetComponent<ControllerPlusInput>().Close(); break;
                case "addpad": devPad = InputSystem.AddDevice<Gamepad>("DeveloperPad"); break;
                case "view": ok = lobby.Input.SetPrivateView(c.playerId, new ControllerPlusInput.PrivateView { title = c.title, text = "private" }); break;
                case "rumble": lobby.Input.Rumble(c.playerId, 0.5f, 0.5f, 100, "t1"); break;
                case "qr": extra = ",\"bytes\":" + WriteQr(lobby, c.path); break;
                case "batch": foreach (string item in c.batch) Run(JsonUtility.FromJson<Cmd>(item)); return;
                case "state": break;
                default: ok = false; extra = ",\"unknown\":true"; break;
            }
        }
        catch (Exception ex) { ok = false; extra = ",\"threw\":" + Q(ex.GetType().Name + ": " + ex.Message); }
        Write("result", "\"cmd\":" + Q(c.cmd) + ",\"name\":" + Q(c.name) + ",\"ok\":" + B(ok) + extra + "," + Snapshot(Lobby(c.name)));
    }

    // Where a room without a relay address looks for the relays, instead of https://controller.plus. Forgets what was measured.
    private static void Home(string origin)
    {
        var relays = typeof(ControllerPlusLobby).Assembly.GetType("ControllerPlus.ControllerPlusRelays");
        const System.Reflection.BindingFlags Hidden = System.Reflection.BindingFlags.Static | System.Reflection.BindingFlags.NonPublic;
        relays.GetField("Home", Hidden).SetValue(null, origin);
        relays.GetMethod("Forget", Hidden).Invoke(null, null);
    }

    private void Make(string name, bool lobby)
    {
        var go = new GameObject(name); objects[name] = go;
        var component = go.AddComponent<ControllerPlusLobby>(); // RequireComponent adds ControllerPlusInput
        lobbies[name] = component;
        component.StatusChanged += s => Write("status", "\"name\":" + Q(name) + ",\"text\":" + Q(s));
        component.RoomOpened += () => Write("opened", "\"name\":" + Q(name) + "," + Snapshot(component));
        component.RoomClosed += r => Write("closed", "\"name\":" + Q(name) + ",\"reason\":" + Q(r));
        component.RoomFailed += m => Write("failed", "\"name\":" + Q(name) + ",\"message\":" + Q(m));
        component.InvitationChanged += () => Write("invitation", "\"name\":" + Q(name) + "," + Snapshot(component));
        var input = component.Input;
        input.ControllerJoined += (id, pad) => Write("joined", "\"name\":" + Q(name) + ",\"id\":" + Q(id) + ",\"device\":" + pad.deviceId);
        input.ControllerLeft += id => Write("left", "\"name\":" + Q(name) + ",\"id\":" + Q(id));
        input.ConnectionChanged += c => Write("connection", "\"name\":" + Q(name) + ",\"connected\":" + B(c));
        input.InputReceived += (id, controls, t) => Write("input", "\"name\":" + Q(name) + ",\"id\":" + Q(id) + ",\"south\":" + controls.buttons[0].ToString(CultureInfo.InvariantCulture) + ",\"x\":" + controls.axes[0].ToString(CultureInfo.InvariantCulture));
    }

    private string Snapshot(ControllerPlusLobby l)
    {
        int pads = 0; foreach (var g in Gamepad.all) if (g.name.StartsWith("Controller+")) pads++;
        string s = "\"gamepads\":" + Gamepad.all.Count + ",\"phonePads\":" + pads + ",\"devPad\":" + B(devPad != null && devPad.added);
        if (l == null) return s + ",\"lobby\":false";
        return s + ",\"lobby\":true,\"state\":" + Q(l.State.ToString()) + ",\"ready\":" + B(l.IsReady) + ",\"joinURL\":" + Q(l.JoinURL) + ",\"joinCode\":" + Q(l.JoinCode) +
            ",\"status\":" + Q(l.StatusMessage) + ",\"qr\":" + (l.QRTexture != null ? l.QRTexture.width.ToString() : "0") + ",\"show\":" + B(l.ShowPairing) + ",\"connected\":" + B(l.Input.Connected);
    }

    private static int WriteQr(ControllerPlusLobby l, string file) { byte[] png = l.QRTexture.EncodeToPNG(); File.WriteAllBytes(file, png); return png.Length; }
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
        var line = new StringBuilder("{\"ev\":").Append(Q(ev)).Append(",\"frame\":").Append(frame).Append(",\"t\":").Append(Time.realtimeSinceStartup.ToString("0.000", CultureInfo.InvariantCulture));
        if (fields.Length > 0) line.Append(',').Append(fields);
        File.AppendAllText(path, line.Append("}\n").ToString());
    }
    private static string B(bool v) { return v ? "true" : "false"; }
    private static string Q(string s) { var r = new StringBuilder("\""); foreach (char c in s ?? "") { if (c == '"' || c == '\\') r.Append('\\').Append(c); else if (c < 32) r.Append("\\u").Append(((int)c).ToString("x4")); else r.Append(c); } return r.Append('"').ToString(); }
}
