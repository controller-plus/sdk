using System;
using ControllerPlus;
using UnityEngine;

// Connects the hub from the page address. A WebGL player cannot read a session file, so the driver opens
//   index.html#endpoint=<ws url>&room=<room>&token=<host token>
// (each value URL-encoded). A fragment is never sent to the web server. This is a test fixture: a shipped
// game must hand the host credential over some other authorized way and must not publish it.
[RequireComponent(typeof(ControllerPlusInput))]
public sealed class WebGLSmokeConnect : MonoBehaviour
{
    private void Start()
    {
        string url = Application.absoluteURL ?? "";
        int hash = url.IndexOf('#');
        if (hash < 0) { Debug.Log("CPSMOKE {\"ev\":\"no-credentials\"}"); return; }
        string endpoint = null, room = null, token = null;
        foreach (string pair in url.Substring(hash + 1).Split('&'))
        {
            int eq = pair.IndexOf('=');
            if (eq < 1) continue;
            string key = pair.Substring(0, eq), value = Uri.UnescapeDataString(pair.Substring(eq + 1));
            if (key == "endpoint") endpoint = value; else if (key == "room") room = value; else if (key == "token") token = value;
        }
        try { GetComponent<ControllerPlusInput>().Connect(endpoint, room, token); }
        catch (Exception ex) { Debug.Log("CPSMOKE {\"ev\":\"connect-threw\",\"message\":\"" + ex.Message.Replace("\"", "'") + "\"}"); }
    }
}
