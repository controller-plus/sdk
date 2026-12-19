using System;
using System.Collections;
using System.Collections.Generic;
using System.Globalization;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.Networking;

// WebGL test fixture. Creates three ControllerPlusInput components on three GameObjects, two of them with the same name, each connected to
// its own host, and reports which component each phone reached as "CPSMOKE {json}" console lines. The driver changes names and closes or
// destroys components by queueing commands that this object polls from the page's own web server. The page address fragment carries
// the three host credentials: a/b/c = endpoint|room|token (each part URL-encoded). A shipped game must not publish a host token.
public sealed class RoutingReporter : MonoBehaviour
{
    private sealed class Slot { public string label; public GameObject go; public ControllerPlusInput input; public int joins; }
    private readonly Dictionary<string, Slot> slots = new Dictionary<string, Slot>();
    private readonly Dictionary<string, string[]> parts = new Dictionary<string, string[]>();
    private string commandUrl; private int frame;

    private void Start()
    {
        string url = Application.absoluteURL ?? "";
        int hash = url.IndexOf('#');
        commandUrl = new Uri(url).GetLeftPart(UriPartial.Authority) + "/cmd";
        Write("start", "\"unity\":" + Q(Application.unityVersion) + ",\"platform\":" + Q(Application.platform.ToString()));
        if (hash < 0) { Write("no-credentials", ""); return; }
        foreach (string pair in url.Substring(hash + 1).Split('&'))
        {
            int eq = pair.IndexOf('='); if (eq < 1) continue;
            var fields = Uri.UnescapeDataString(pair.Substring(eq + 1)).Split('|');
            if (fields.Length == 3) { for (int i = 0; i < 3; i++) fields[i] = Uri.UnescapeDataString(fields[i]); parts[pair.Substring(0, eq)] = fields; }
        }
        Make("A", "Twin"); Make("B", "Twin"); Make("C", "Solo");
        StartCoroutine(Poll());
    }

    private void Make(string label, string objectName)
    {
        var slot = new Slot { label = label, go = new GameObject(objectName) };
        slot.input = slot.go.AddComponent<ControllerPlusInput>();
        slots[label] = slot;
        slot.input.ControllerJoined += (id, pad) => { slot.joins++; Write("joined", "\"slot\":" + Q(label) + ",\"id\":" + Q(id)); };
        slot.input.ControllerLeft += id => Write("left", "\"slot\":" + Q(label) + ",\"id\":" + Q(id));
        slot.input.ConnectionChanged += c => Write("connection", "\"slot\":" + Q(label) + ",\"connected\":" + (c ? "true" : "false"));
        slot.input.InputReceived += (id, controls, t) => Write("input", "\"slot\":" + Q(label) + ",\"id\":" + Q(id) + ",\"x\":" + controls.axes[0].ToString("0.###", CultureInfo.InvariantCulture));
        string[] p; if (parts.TryGetValue(label.ToLowerInvariant(), out p)) slot.input.Connect(p[0], p[1], p[2]);
    }

    private IEnumerator Poll()
    {
        while (true)
        {
            using (var request = UnityWebRequest.Get(commandUrl + "?f=" + frame))
            {
                yield return request.SendWebRequest();
                if (request.result == UnityWebRequest.Result.Success && request.downloadHandler.text.Length > 0) Run(request.downloadHandler.text.Trim());
            }
            yield return new WaitForSecondsRealtime(0.2f);
        }
    }

    private void Update() { frame++; }

    private void Run(string command)
    {
        string[] words = command.Split(' ');
        Slot slot; string label = words.Length > 1 ? words[1] : "";
        switch (words[0])
        {
            case "rename": foreach (var s in slots.Values) if (s.go != null) s.go.name = words[1]; break;       // every object gets one name
            case "rename-one": if (slots.TryGetValue(label, out slot) && slot.go != null) slot.go.name = words[2]; break;
            case "close": if (slots.TryGetValue(label, out slot)) slot.input.Close(); break;
            case "destroy": if (slots.TryGetValue(label, out slot)) Destroy(slot.go); break;
            case "reconnect": { string[] p; if (slots.TryGetValue(label, out slot) && parts.TryGetValue(words[2], out p)) slot.input.Connect(p[0], p[1], p[2]); break; }
            case "count": break;
        }
        StartCoroutine(Report(command));
    }

    private IEnumerator Report(string command)
    {
        yield return null; yield return null;
        int receivers = 0; var names = new StringBuilder();
        foreach (var go in Resources.FindObjectsOfTypeAll<GameObject>())
            if (go.name.StartsWith("ControllerPlus.WebGL.", StringComparison.Ordinal)) receivers++;
        foreach (var s in slots.Values) names.Append(s.go != null ? s.go.name : "-").Append(',');
        Write("cmd", "\"cmd\":" + Q(command) + ",\"receivers\":" + receivers + ",\"names\":" + Q(names.ToString()));
    }

    private void Write(string ev, string fields)
    {
        var line = new StringBuilder("CPSMOKE {\"ev\":").Append(Q(ev)).Append(",\"t\":").Append(Time.realtimeSinceStartup.ToString("0.000", CultureInfo.InvariantCulture)).Append(",\"frame\":").Append(frame);
        if (fields.Length > 0) line.Append(',').Append(fields);
        Debug.Log(line.Append('}').ToString());
    }
    private static string Q(string s) { return "\"" + (s ?? "").Replace("\\", "\\\\").Replace("\"", "\\\"") + "\""; }
}
