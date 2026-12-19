using System;
using System.Globalization;
using System.Text;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// WebGL fixture: opens a room through the lobby and reports as "CPSMOKE {json}" console lines. The relay origin comes from the
// page address fragment (#relay=<origin>). From a phone: East closes the room, North rotates the invitation. The QR texture is
// reported as a PNG in base64 so the driver can decode what this player really drew. No token is ever printed.
public sealed class LobbyWebGLDemo : MonoBehaviour
{
    private ControllerPlusLobby lobby;
    private int frame;
    private readonly System.Collections.Generic.Dictionary<string, string> last = new System.Collections.Generic.Dictionary<string, string>();

    private void Start()
    {
        string url = Application.absoluteURL ?? ""; int hash = url.IndexOf('#'); string relay = null;
        if (hash >= 0) foreach (string pair in url.Substring(hash + 1).Split('&')) if (pair.StartsWith("relay=", StringComparison.Ordinal)) relay = Uri.UnescapeDataString(pair.Substring(6));
        Write("start", "\"unity\":" + Q(Application.unityVersion) + ",\"platform\":" + Q(Application.platform.ToString()) + ",\"editor\":" + B(Application.isEditor));
        lobby = gameObject.AddComponent<ControllerPlusLobby>();
        lobby.RoomOpened += () => Report("opened");
        lobby.InvitationChanged += () => Report("invitation");
        lobby.RoomClosed += r => Write("closed", "\"reason\":" + Q(r));
        lobby.RoomFailed += m => Write("failed", "\"message\":" + Q(m));
        lobby.StatusChanged += s => Write("status", "\"text\":" + Q(s));
        lobby.Input.ConnectionChanged += c => Write("connection", "\"connected\":" + B(c));
        lobby.Input.ControllerJoined += (id, pad) => Write("joined", "\"id\":" + Q(id) + ",\"device\":" + pad.deviceId + ",\"phonePads\":" + lobby.Input.PhoneGamepads.Count);
        lobby.Input.ControllerLeft += id => Write("left", "\"id\":" + Q(id));
        Write("open-call", "\"ok\":" + B(lobby.OpenRoom("lobby-webgl", "Lobby WebGL", 4, relay)));
    }

    // The PNG goes out in chunks: a browser console line is cut at a few thousand characters.
    private void Report(string ev)
    {
        string png = lobby.QRTexture != null ? Convert.ToBase64String(lobby.QRTexture.EncodeToPNG()) : "";
        const int size = 2000; int chunks = (png.Length + size - 1) / size;
        Write(ev, "\"joinURL\":" + Q(lobby.JoinURL) + ",\"joinCode\":" + Q(lobby.JoinCode) + ",\"qrChunks\":" + chunks);
        for (int i = 0; i < chunks; i++) Write("qr-chunk", "\"for\":" + Q(ev) + ",\"i\":" + i + ",\"data\":" + Q(png.Substring(i * size, Math.Min(size, png.Length - i * size))));
    }

    private void Update()
    {
        frame++;
        foreach (var item in lobby.Input.PhoneGamepads)
        {
            var pad = item.Value; if (pad == null || !pad.added) continue;
            Vector2 stick = pad.leftStick.ReadValue();
            string text = "\"id\":" + Q(item.Key) + ",\"x\":" + stick.x.ToString("0.###", CultureInfo.InvariantCulture) + ",\"south\":" + B(pad.buttonSouth.isPressed);
            string old; if (!last.TryGetValue(item.Key, out old) || old != text) { last[item.Key] = text; Write("pad", text); }
            if (pad.buttonEast.wasPressedThisFrame) { Write("east", ""); lobby.CloseRoom(); }
            if (pad.buttonNorth.wasPressedThisFrame) { Write("north", "\"ok\":" + B(lobby.RotateInvitation())); }
        }
    }

    private void Write(string ev, string fields)
    {
        var line = new StringBuilder("CPSMOKE {\"ev\":").Append(Q(ev)).Append(",\"frame\":").Append(frame);
        if (fields.Length > 0) line.Append(',').Append(fields);
        Debug.Log(line.Append('}').ToString());
    }
    private static string B(bool v) { return v ? "true" : "false"; }
    private static string Q(string s) { var r = new StringBuilder("\""); foreach (char c in s ?? "") { if (c == '"' || c == '\\') r.Append('\\').Append(c); else if (c < 32) r.Append("\\u").Append(((int)c).ToString("x4")); else r.Append(c); } return r.Append('"').ToString(); }
}
