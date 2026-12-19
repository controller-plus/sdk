using System;
using System.Collections.Generic;
using ControllerPlus;
using UnityEngine;
using UnityEngine.InputSystem;

// Phones for a game you already have. Add this to any GameObject. It does not change your physical
// input, your actions or your scenes: phones only appear as extra Gamepads.
[RequireComponent(typeof(ControllerPlusInput))]
public sealed class PhoneSeats : MonoBehaviour
{
    public event Action<string, Gamepad> SeatJoined;   // seat id, the phone's Gamepad (again after a resume)
    public event Action<string> SeatAway;              // phone left or lost signal; the seat is kept
    public event Action<string> SeatFreed;             // the seat is gone; stop tracking it

    private ControllerPlusInput hub;
    private ControllerPlusLobby lobby;
    private bool showBuiltInPanel = true;
    private readonly Dictionary<string, Gamepad> pads = new Dictionary<string, Gamepad>();

    public IReadOnlyDictionary<string, Gamepad> Pads { get { return pads; } }
    public string JoinCode { get { return lobby != null ? lobby.JoinCode : ""; } }
    public bool ShowBuiltInPanel
    {
        get { return lobby != null ? lobby.ShowPairing : showBuiltInPanel; }
        set { showBuiltInPanel = value; if (lobby != null) lobby.ShowPairing = value; }
    }
    public Texture2D QRTexture { get { return lobby != null ? lobby.QRTexture : null; } }

    private void Awake()
    {
        hub = GetComponent<ControllerPlusInput>();
        hub.ControllerJoined += (id, pad) => { pads[id] = pad; SeatJoined?.Invoke(id, pad); };
        hub.ControllerLeft += id => { pads.Remove(id); SeatAway?.Invoke(id); };
        hub.ControllerRemoved += id => { pads.Remove(id); SeatFreed?.Invoke(id); };
    }

    // Path 1: open a Controller+ room (this is the opt-in). The lobby draws one join panel (QR and code) in the top right corner.
    // To draw your own, set ShowBuiltInPanel = false and use JoinCode and QRTexture. Calling this again reuses the same lobby.
    // relayOrigin is only for a relay you operate yourself; leave it empty for Controller+.
    public bool OpenRoom(string gameId, string gameName, int maxPlayers, string relayOrigin = null)
    {
        if (lobby == null)
        {
            lobby = GetComponent<ControllerPlusLobby>();
            if (lobby == null) { lobby = gameObject.AddComponent<ControllerPlusLobby>(); lobby.ShowPairing = showBuiltInPanel; }
        }
        if (string.IsNullOrEmpty(relayOrigin)) return lobby.OpenRoom(gameId, gameName, maxPlayers);
        return lobby.OpenRoom(gameId, gameName, maxPlayers, relayOrigin);
    }

    // Path 2: a host you run yourself hands the game its credentials at run time (never store them in a scene).
    public void ConnectOwnHost(string endpoint, string room, string hostToken)
    {
        hub.Connect(endpoint, room, hostToken);
    }

    // Targeted by seat id: only that phone feels it.
    public void Buzz(string seat)
    {
        hub.Rumble(seat, 0.4f, 0.8f, 120);
        hub.PlayFeedback(seat, "ui.confirm");
    }

    // Read one phone's own controls. The seat id is stable across a phone's resume.
    public bool Pressed(string seat) { return pads.TryGetValue(seat, out var pad) && pad.added && pad.buttonSouth.wasPressedThisFrame; }
    public Vector2 Stick(string seat) { return pads.TryGetValue(seat, out var pad) && pad.added ? pad.leftStick.ReadValue() : Vector2.zero; }

    private void OnDestroy()
    {
        if (lobby != null) lobby.CloseRoom();
        if (hub != null) hub.Close();
    }
}
