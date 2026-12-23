using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Text;
using ControllerPlus;
using UnityEngine;

// Test fixture. Runs commands from "<log>.cmd" (one JSON object per line) against real ControllerPlusLobby components and
// writes what happened to a JSON-lines log for the Node driver. It also times every frame, so the driver can prove that a
// teardown never stalls the game. It never sees a host token.
public sealed class LifecycleReporter : MonoBehaviour
{
    [Serializable] private sealed class Cmd { public string cmd, name = "Lobby", id, gameName, relay, endpoint, room, token; public int max = 4, count, frames; public bool flag; }
    private readonly Dictionary<string, ControllerPlusLobby> lobbies = new Dictionary<string, ControllerPlusLobby>();
    private readonly Dictionary<string, GameObject> objects = new Dictionary<string, GameObject>();
    private string path; private int frame; private float lastTime, maxGap; private float floodUntil, sendingSince = -1; private int floodPerFrame; private string floodName;

    private void Start()
    {
        path = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SMOKE_LOG");
        lastTime = Time.realtimeSinceStartup;
        Write("start", "\"unity\":" + Q(Application.unityVersion));
    }

    private void Update()
    {
        frame++;
        float now = Time.realtimeSinceStartup, gap = now - lastTime; lastTime = now;
        if (gap > maxGap) maxGap = gap;
        if (now < floodUntil)
        {
            ControllerPlusLobby target = Lobby(floodName);
            // Stop once a write has stayed outstanding for half a second: the socket is wedged, and more data would only bury the end command.
            if (target != null && Sending(target.Input)) { if (sendingSince < 0) sendingSince = now; else if (now - sendingSince > 0.5f) floodUntil = 0; } else sendingSince = -1;
            if (target != null && now < floodUntil) for (int i = 0; i < floodPerFrame; i++) target.Input.RegisterFeedbackCatalog(Catalog());
        }
        string quit = path + ".quit";
        if (File.Exists(quit)) { File.Delete(quit); Write("quit", ""); Quit(); return; }
        string file = path + ".cmd";
        if (!File.Exists(file)) return;
        string[] lines = File.ReadAllLines(file); File.Delete(file);
        foreach (string line in lines) if (line.Trim().Length > 0) Run(JsonUtility.FromJson<Cmd>(line));
    }

    private ControllerPlusLobby Lobby(string name) { ControllerPlusLobby lobby; return name != null && lobbies.TryGetValue(name, out lobby) && lobby != null ? lobby : null; }

    // A catalog of about 13 KB: large enough to fill the socket buffers quickly when the peer stops reading.
    private static ControllerPlusInput.FeedbackCue[] Catalog()
    {
        var events = new ControllerPlusInput.HapticEvent[170];
        for (int i = 0; i < events.Length; i++) events[i] = new ControllerPlusInput.HapticEvent { atMs = i * 3, durationMs = 2, intensity = 0.5f, sharpness = 0.5f };
        return new[] { new ControllerPlusInput.FeedbackCue { id = "flood", fallback = "tick", pattern = events } };
    }

    private void Run(Cmd c)
    {
        bool ok = true; string extra = "";
        ControllerPlusLobby lobby = Lobby(c.name);
        try
        {
            switch (c.cmd)
            {
                case "make": Make(c.name); break;
                case "make-twin": { var twin = objects[c.name].AddComponent<ControllerPlusLobby>(); lobbies[c.name + "2"] = twin; objects[c.name + "2"] = objects[c.name]; break; }
                case "open": ok = lobby.OpenRoom(c.id, c.gameName, c.max, string.IsNullOrEmpty(c.relay) ? null : c.relay); break;
                case "close": lobby.CloseRoom(); break;
                case "destroy": Destroy(objects[c.name]); break;
                case "direct": objects[c.name].GetComponent<ControllerPlusInput>().Connect(c.endpoint, c.room, c.token); break;
                case "direct-close": objects[c.name].GetComponent<ControllerPlusInput>().Close(); break;
                case "flood": floodName = c.name; floodUntil = Time.realtimeSinceStartup + c.frames / 1000f; floodPerFrame = c.count; break; // frames = milliseconds
                case "gaps": extra = ",\"maxGapMs\":" + (maxGap * 1000).ToString("0.0", CultureInfo.InvariantCulture) + ",\"frames\":" + frame; maxGap = 0; break;
                case "insecure": extra = ",\"set\":" + B(SetInsecure(c.flag)); break;
                case "block": System.Threading.Thread.Sleep(c.frames); break; // frames = milliseconds, as a scene load does
                case "sticks": extra = ",\"sticks\":" + Q(Sticks(lobby.Input)); break;
                case "state": break;
                default: ok = false; extra = ",\"unknown\":true"; break;
            }
        }
        catch (Exception ex) { ok = false; extra = ",\"threw\":" + Q(ex.GetType().Name + ": " + ex.Message); }
        Write("result", "\"cmd\":" + Q(c.cmd) + ",\"name\":" + Q(c.name) + ",\"ok\":" + B(ok) + extra + "," + Snapshot(Lobby(c.name)));
    }

    private static string Sticks(ControllerPlusInput input)
    {
        var parts = new List<string>();
        foreach (var pad in input.PhoneGamepads) parts.Add(pad.Key + "=" + pad.Value.leftStick.ReadUnprocessedValue().x.ToString("0.0", CultureInfo.InvariantCulture));
        parts.Sort(StringComparer.Ordinal); return string.Join(" ", parts);
    }

    private static bool SetInsecure(bool blocked)
    {
#if UNITY_EDITOR
        UnityEditor.PlayerSettings.insecureHttpOption = blocked ? UnityEditor.InsecureHttpOption.NotAllowed : UnityEditor.InsecureHttpOption.AlwaysAllowed;
        return true;
#else
        return false;
#endif
    }

    private void Make(string name)
    {
        var go = new GameObject(name); objects[name] = go;
        var component = go.AddComponent<ControllerPlusLobby>();
        lobbies[name] = component;
        component.StatusChanged += s => Write("status", "\"name\":" + Q(name) + ",\"text\":" + Q(s));
        component.RoomOpened += () => Write("opened", "\"name\":" + Q(name) + "," + Snapshot(component));
        component.RoomClosed += r => Write("closed", "\"name\":" + Q(name) + ",\"reason\":" + Q(r));
        component.RoomFailed += m => Write("failed", "\"name\":" + Q(name) + ",\"message\":" + Q(m));
        var input = component.Input;
        input.ControllerJoined += (id, pad) => Write("joined", "\"name\":" + Q(name) + ",\"id\":" + Q(id));
        input.ControllerLeft += id => Write("left", "\"name\":" + Q(name) + ",\"id\":" + Q(id));
        input.ConnectionChanged += connected => Write("connection", "\"name\":" + Q(name) + ",\"connected\":" + B(connected));
    }

    private string Snapshot(ControllerPlusLobby l)
    {
        if (l == null) return "\"lobby\":false";
        bool sending = Sending(l.Input);
        return "\"lobby\":true,\"state\":" + Q(l.State.ToString()) + ",\"ready\":" + B(l.IsReady) + ",\"joinURL\":" + Q(l.JoinURL) + ",\"joinCode\":" + Q(l.JoinCode) +
            ",\"status\":" + Q(l.StatusMessage) + ",\"qr\":" + (l.QRTexture != null ? l.QRTexture.width.ToString() : "0") + ",\"connected\":" + B(l.Input.Connected) + ",\"sending\":" + B(sending);
    }

    // True while a write is outstanding on the component's socket (private fields, read by reflection so the package needs no test hooks).
    private static bool Sending(ControllerPlusInput input)
    {
        var type = typeof(ControllerPlusInput); const System.Reflection.BindingFlags f = System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance;
        var epoch = type.GetField("sendingEpoch", f); var generation = type.GetField("generation", f);
        return epoch != null && generation != null && (int)epoch.GetValue(input) == (int)generation.GetValue(input);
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
        var line = new StringBuilder("{\"ev\":").Append(Q(ev)).Append(",\"frame\":").Append(frame).Append(",\"t\":").Append(Time.realtimeSinceStartup.ToString("0.000", CultureInfo.InvariantCulture));
        if (fields.Length > 0) line.Append(',').Append(fields);
        File.AppendAllText(path, line.Append("}\n").ToString());
    }
    private static string B(bool v) { return v ? "true" : "false"; }
    private static string Q(string s) { var r = new StringBuilder("\""); foreach (char c in s ?? "") { if (c == '"' || c == '\\') r.Append('\\').Append(c); else if (c < 32) r.Append("\\u").Append(((int)c).ToString("x4")); else r.Append(c); } return r.Append('"').ToString(); }
}
