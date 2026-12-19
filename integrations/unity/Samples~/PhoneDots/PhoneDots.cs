using System;
using System.Collections.Generic;
using System.IO;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

[RequireComponent(typeof(ControllerPlusInput))]
public sealed class PhoneDots : MonoBehaviour
{
    [Serializable] private sealed class Credentials
    {
        public string endpoint, room, hostToken;
    }
    private sealed class Dot
    {
        public Gamepad pad;
        public Vector2 position; // top left of the dot, in screen pixels
        public int presses;
        public int seat;         // 1, 2, 3 ...: the player's name and colour; a freed seat is given to the next phone
    }
    [Tooltip("Optional. Full path of a developer host session file. Empty: open a Controller+ room instead.")]
    [SerializeField] private string sessionFile = "";
    [Tooltip("Optional. Another relay origin for the room, for example one you run yourself. Empty: the default.")]
    [SerializeField] private string relayOrigin = "";
    private ControllerPlusInput hub;
    private ControllerPlusLobby lobby;
    private readonly Dictionary<string, Dot> dots = new Dictionary<string, Dot>();
    private string status = "Starting host connection…";
    private bool connected;
    private Rect play = new Rect(0, 80, 960, 400); // where dots may go: the last drawn layout, so a late phone never lands under a panel
    private GUIStyle noteStyle, nameStyle, infoStyle, numberStyle, codeStyle, captionStyle;
    private static readonly Color[] SeatColors =
    {
        new Color(0.27f, 0.68f, 1f), new Color(1f, 0.58f, 0.24f), new Color(0.46f, 0.84f, 0.38f), new Color(0.95f, 0.46f, 0.78f),
        new Color(0.95f, 0.85f, 0.30f), new Color(0.62f, 0.52f, 1f), new Color(0.30f, 0.86f, 0.80f), new Color(0.90f, 0.38f, 0.36f)
    };

    private void Start()
    {
        Application.runInBackground = true; // phones keep playing while another window has focus
        hub = GetComponent<ControllerPlusInput>();
        hub.ControllerJoined += Joined;
        hub.ControllerLeft += Left;
        hub.ControllerRemoved += Removed;
        hub.ConnectionChanged += ConnectionChanged;
        hub.ConnectionError += ConnectionError;
        string file = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SESSION_FILE");
        if (string.IsNullOrEmpty(file)) file = sessionFile;
        if (string.IsNullOrEmpty(file)) { OpenRoom(); return; }
        try
        {
            // Developer-owned connection: your own host wrote this file. Never ship it in a scene or build.
            if (!File.Exists(file))
            {
                status = "No file at " + file + ". Start your host first; it writes the session file.";
                return;
            }
            var credentials = JsonUtility.FromJson<Credentials>(File.ReadAllText(file));
            if (credentials == null || string.IsNullOrEmpty(credentials.endpoint) ||
                string.IsNullOrEmpty(credentials.room) || string.IsNullOrEmpty(credentials.hostToken))
                throw new InvalidDataException("Missing host credentials");
            hub.Connect(credentials.endpoint, credentials.room, credentials.hostToken);
        }
        catch (Exception exception)
        {
            status = "Could not use the host session file: " + exception.Message;
        }
    }
    private void OpenRoom()
    {
        // Pressing Play with no session file opens a Controller+ room: the phone join code and QR appear on screen.
        string origin = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_RELAY_ORIGIN");
        if (string.IsNullOrEmpty(origin)) origin = relayOrigin;
        lobby = gameObject.AddComponent<ControllerPlusLobby>();
        lobby.ShowPairing = false; // this sample draws its own QR and code; one panel only
        if (string.IsNullOrEmpty(origin)) lobby.OpenRoom("phone-dots", "Phone Dots", 4);
        else lobby.OpenRoom("phone-dots", "Phone Dots", 4, origin);
    }
    private void Joined(string id, Gamepad pad)
    {
        if (!dots.TryGetValue(id, out var dot))
        {
            dot = new Dot { seat = FreeSeat() };
            dot.position = SpawnPosition();
            dots.Add(id, dot);
        }
        dot.pad = pad; // resume binds the replacement device and keeps position/counter
    }
    private void Left(string id) { if (dots.TryGetValue(id, out var dot)) dot.pad = null; }
    private void Removed(string id) { dots.Remove(id); }
    private void ConnectionChanged(bool isConnected)
    {
        connected = isConnected;
        status = isConnected ? "" : "Host connection lost. Reconnecting…";
        if (!isConnected) foreach (var dot in dots.Values) dot.pad = null;
    }
    private void ConnectionError(string message) { status = message; } // details for you are in the Console
    private int FreeSeat()
    {
        for (int seat = 1; ; seat++)
        {
            bool taken = false;
            foreach (var other in dots.Values) if (other.seat == seat) taken = true;
            if (!taken) return seat;
        }
    }
    // The first free slot along the middle of the play area, so a phone that joins late does not start on top of another dot.
    private Vector2 SpawnPosition()
    {
        float u = Scale(), size = DotSize(u), step = size * 1.5f;
        float y = play.y + (play.height - size) * 0.5f;
        var at = new Vector2(play.x + size * 0.5f, y);
        for (int slot = 0; at.x + size <= play.xMax; slot++)
        {
            at.x = play.x + size * 0.5f + slot * step;
            bool free = true;
            foreach (var other in dots.Values) if (Mathf.Abs(other.position.x - at.x) < size && Mathf.Abs(other.position.y - at.y) < size) free = false;
            if (free) return at;
        }
        return at; // a crowded row: Update keeps it inside the play area
    }
    private static float Scale() { return Mathf.Clamp(Mathf.Min(Screen.height / 540f, Screen.width / 960f), 1f, 3f); }
    private static float DotSize(float u) { return 44f * u; }
    private void Update()
    {
        float u = Scale(), size = DotSize(u);
        foreach (var dot in dots.Values)
        {
            if (dot.pad != null && dot.pad.added)
            {
                Vector2 move = Vector2.ClampMagnitude(dot.pad.leftStick.ReadValue() + dot.pad.dpad.ReadValue(), 1);
                dot.position += new Vector2(move.x, -move.y) * (180 * u * Time.deltaTime);
                if (dot.pad.buttonSouth.wasPressedThisFrame) dot.presses++;
            }
            dot.position.x = Mathf.Clamp(dot.position.x, play.x, Mathf.Max(play.x, play.xMax - size));
            dot.position.y = Mathf.Clamp(dot.position.y, play.y, Mathf.Max(play.y, play.yMax - size));
        }
    }
    private void MakeStyles(float u)
    {
        if (noteStyle == null)
        {
            noteStyle = new GUIStyle(GUI.skin.label) { wordWrap = true, alignment = TextAnchor.UpperLeft };
            nameStyle = new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold, wordWrap = false, clipping = TextClipping.Clip };
            infoStyle = new GUIStyle(GUI.skin.label) { wordWrap = false, clipping = TextClipping.Clip };
            numberStyle = new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold, alignment = TextAnchor.MiddleCenter, normal = { textColor = Color.black } };
            codeStyle = new GUIStyle(GUI.skin.label) { fontStyle = FontStyle.Bold, alignment = TextAnchor.MiddleCenter, wordWrap = false, normal = { textColor = Color.black } };
            captionStyle = new GUIStyle(GUI.skin.label) { alignment = TextAnchor.UpperCenter, wordWrap = true, normal = { textColor = new Color(0.15f, 0.15f, 0.15f) } };
        }
        noteStyle.fontSize = Mathf.RoundToInt(15 * u);
        nameStyle.fontSize = Mathf.RoundToInt(14 * u);
        infoStyle.fontSize = Mathf.RoundToInt(13 * u);
        numberStyle.fontSize = Mathf.RoundToInt(20 * u);
        captionStyle.fontSize = Mathf.RoundToInt(13 * u);
    }
    private void Fill(Rect rect, Color color)
    {
        var previous = GUI.color; GUI.color = color; GUI.DrawTexture(rect, Texture2D.whiteTexture); GUI.color = previous;
    }
    private static Rect Snap(Rect r) { return new Rect(Mathf.Round(r.x), Mathf.Round(r.y), Mathf.Round(r.width), Mathf.Round(r.height)); }
    private void OnGUI()
    {
        // Layout is computed on every event so Update always has the current play area; drawing happens on Repaint only.
        float u = Scale(), width = Screen.width, height = Screen.height, margin = 16 * u;
        MakeStyles(u);
        bool repaint = Event.current.type == EventType.Repaint;

        // Join panel (one QR, one typed code), top right, only while the room is open and connected.
        Rect panel = Rect.zero;
        var qr = lobby != null && lobby.IsReady ? lobby.QRTexture : null;
        string caption = "Scan with your camera.\nOr enter this code in Controller+.";
        float side = 0, pad = 10 * u, codeHeight = 0, captionHeight = 0, codeFont = 0;
        if (qr != null)
        {
            // Whole screen pixels per QR module (the texture has 8 per module, including its quiet zone) keep it sharp for a camera.
            // The largest size that fits the window, within about half of its short side, so the whole code stays visible.
            for (int pixels = 8; pixels >= 1; pixels--)
            {
                side = qr.width * pixels / 8f;
                codeFont = Mathf.Clamp(side * 0.13f, 18 * u, 40 * u);
                codeHeight = codeFont * 1.5f;
                captionStyle.fontSize = Mathf.RoundToInt(Mathf.Clamp(side * 0.05f, 12 * u, 16 * u));
                captionHeight = captionStyle.CalcHeight(new GUIContent(caption), side);
                bool fits = side <= Mathf.Min(width, height) * 0.55f && side + pad * 2 <= width * 0.42f &&
                    side + codeHeight + captionHeight + pad * 2 <= height - margin * 2;
                if (fits) break;
            }
            panel = new Rect(width - margin - side - pad * 2, margin, side + pad * 2, side + codeHeight + captionHeight + pad * 2);
        }
        float leftWidth = (panel.width > 0 ? panel.x - margin : width) - margin;

        // Scoreboard cards in seat order along the bottom of the left side. They never overlap each other or the play area.
        var order = new List<KeyValuePair<string, Dot>>(dots);
        order.Sort((a, b) => a.Value.seat.CompareTo(b.Value.seat));
        float gap = 10 * u, minCard = 110 * u, cardHeight = 70 * u;
        int perRow = Mathf.Max(1, Mathf.FloorToInt((leftWidth + gap) / (minCard + gap)));
        int rows = order.Count == 0 ? 0 : (order.Count + perRow - 1) / perRow;
        float cardWidth = Mathf.Min(200 * u, (leftWidth - gap * (perRow - 1)) / perRow);
        float stripTop = height - margin - rows * cardHeight - Mathf.Max(0, rows - 1) * gap;
        float noteHeight = noteStyle.CalcHeight(new GUIContent(StatusText()), leftWidth);
        float playTop = margin + noteHeight + gap;
        float playBottom = rows > 0 ? stripTop - gap : height - margin;
        play = new Rect(margin, playTop, Mathf.Max(0, leftWidth), Mathf.Max(0, playBottom - playTop));
        if (!repaint) return;

        GUI.matrix = Matrix4x4.identity;
        GUI.Label(Snap(new Rect(margin, margin, leftWidth, noteHeight + 2)), StatusText(), noteStyle);
        if (qr != null)
        {
            Fill(Snap(panel), Color.white);
            float y = panel.y + pad;
            GUI.DrawTexture(Snap(new Rect(panel.x + pad, y, side, side)), qr, ScaleMode.StretchToFill, false);
            y += side;
            codeStyle.fontSize = Mathf.RoundToInt(codeFont);
            GUI.Label(Snap(new Rect(panel.x + pad, y, side, codeHeight)), lobby.JoinCode, codeStyle);
            y += codeHeight;
            captionStyle.fontSize = Mathf.RoundToInt(Mathf.Clamp(side * 0.05f, 12 * u, 16 * u));
            GUI.Label(Snap(new Rect(panel.x + pad, y, side, captionHeight + 2)), caption, captionStyle);
        }
        float dotSize = DotSize(u);
        foreach (var entry in order)
        {
            var dot = entry.Value;
            var color = SeatColors[(dot.seat - 1) % SeatColors.Length];
            if (dot.pad == null) color.a = 0.4f;
            Fill(Snap(new Rect(dot.position.x, dot.position.y, dotSize, dotSize)), color);
            GUI.Label(Snap(new Rect(dot.position.x, dot.position.y, dotSize, dotSize)), dot.seat.ToString(), numberStyle);
        }
        int index = 0;
        foreach (var entry in order)
        {
            var dot = entry.Value;
            var card = Snap(new Rect(margin + (index % perRow) * (cardWidth + gap), stripTop + (index / perRow) * (cardHeight + gap), cardWidth, cardHeight));
            index++;
            bool away = dot.pad == null;
            var color = SeatColors[(dot.seat - 1) % SeatColors.Length];
            Fill(card, new Color(0.07f, 0.08f, 0.1f, 0.92f));
            Fill(new Rect(card.x, card.y, 6 * u, card.height), away ? new Color(color.r, color.g, color.b, 0.4f) : color);
            float x = card.x + 14 * u, w = card.width - 18 * u, line = (card.height - 8 * u) / 3f;
            GUI.Label(new Rect(x, card.y + 4 * u, w, line), "Player " + dot.seat, nameStyle);
            GUI.Label(new Rect(x, card.y + 4 * u + line, w, line), "Score " + dot.presses, infoStyle);
            var previous = GUI.contentColor;
            GUI.contentColor = away ? new Color(1f, 0.78f, 0.4f) : new Color(0.6f, 0.92f, 0.62f);
            GUI.Label(new Rect(x, card.y + 4 * u + line * 2, w, line), away ? "Away" : "Connected", infoStyle);
            GUI.contentColor = previous;
        }
    }
    private string StatusText()
    {
#if !ENABLE_INPUT_SYSTEM
        return "Active Input Handling is Input Manager (Old). Choose Input System Package (New) or Both in Project Settings > Player, then restart the Editor (menu: Controller+ > Phone Dots > Use Input System).";
#else
        if (lobby != null && !lobby.IsReady && !string.IsNullOrEmpty(lobby.StatusMessage)) return lobby.StatusMessage;
        if (!string.IsNullOrEmpty(status)) return status;
        if (!connected) return "";
        if (lobby == null) return "Connected to your host. Join from a phone, then move a stick and tap the bottom face button.";
        return dots.Count == 0 ? "Waiting for phones to join." : "Move a stick and tap the bottom face button.";
#endif
    }
    private void OnDestroy()
    {
        if (hub == null) return;
        hub.ControllerJoined -= Joined;
        hub.ControllerLeft -= Left;
        hub.ControllerRemoved -= Removed;
        hub.ConnectionChanged -= ConnectionChanged;
        hub.ConnectionError -= ConnectionError;
        if (lobby != null) lobby.CloseRoom();
        hub.Close();
    }
}
