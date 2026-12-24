using System;
using System.Net;
using System.Text.RegularExpressions;
using UnityEngine;
using UnityEngine.Networking;

namespace ControllerPlus
{
    public enum LobbyState { Idle, Opening, Open, Closing, Failed }

    /// <summary>
    /// Couch co-op pairing without a sidecar: opens a room on the Controller+ relay, connects the game to it, and shows the
    /// join QR and typed code. Calling <see cref="OpenRoom"/> is the opt-in that creates a room. The host token stays between the
    /// relay's answer and the game-host socket; it is never stored in a field, a scene, a log or a URL.
    /// </summary>
    [RequireComponent(typeof(ControllerPlusInput))]
    public sealed class ControllerPlusLobby : MonoBehaviour
    {
        public const string DefaultRelayOrigin = "https://controller.plus";
        [Serializable] private sealed class GameBody { public string id, name; }
        [Serializable] private sealed class CreateBody { public GameBody game; public int maxPlayers; }
        [Serializable] private sealed class CreatedRoom { public string room, endpoint, hostToken, joinURL, joinCode, tier, expires; }
        [Serializable] private sealed class RelayError { public string error, message; }
        private struct Request { public string GameId, GameName, Relay; public int MaxPlayers; }

        private static readonly Regex GameId = new Regex("^[a-z0-9][a-z0-9-]{0,47}$");
        private static readonly Regex Token = new Regex("^[A-Za-z0-9_-]{20,128}$");
        private static readonly Regex Code = new Regex("^[A-Z0-9]{4,12}$");
        private const int MaxAttempts = 6;
        private const float CloseWait = 2f, ConnectWait = 6f, RequestSeconds = 15f;

        private ControllerPlusInput input;
        private LobbyState state = LobbyState.Idle;
        private Request current;
        private bool hasQueued; private Request queued;
        private UnityWebRequest web; private UnityWebRequestAsyncOperation operation;
        private static bool KnownError(string name) { return name == "invalid_game" || name == "reserved_game" || name == "rate_limited" || name == "service_unavailable" || name == "invalid_request" || name == "method_not_allowed" || name == "json_required"; }
        private int attempt; private float retryAt, closeUntil;
        private ControllerPlusRelays search; private string relay = ""; private bool moved; // the relay of this create: the one the game named, or the nearest
        private string joinURL = "", joinCode = "", status = "";
        private Texture2D texture;
        private bool destroyed, subscribed, endPending, discarding, quitting;
        private ControllerPlusRoomReleaser releasing;
        private GUIStyle codeStyle, textStyle;

        /// <summary>The component the lobby drives. Subscribe to its events (ControllerJoined and the rest) as usual.</summary>
        public ControllerPlusInput Input { get { return input; } }
        /// <summary>The public invitation link, or "" until a room exists. Follows rotation.</summary>
        public string JoinURL { get { return joinURL; } }
        /// <summary>The six characters a player can type, or "" when there is none (a relay room's code ends with a rotation).</summary>
        public string JoinCode { get { return joinCode; } }
        /// <summary>The join link as a QR code (public data only). Null until a room exists. The lobby owns it and destroys it on close.</summary>
        public Texture2D QRTexture { get { return texture; } }
        /// <summary>True when the room exists and the game's connection to it is up.</summary>
        public bool IsReady { get { return state == LobbyState.Open && input != null && input.Connected; } }
        /// <summary>Plain words for players. Never holds a token.</summary>
        public string StatusMessage { get { return status; } }
        public LobbyState State { get { return state; } }
        /// <summary>Draws the QR, code and status with Unity's immediate-mode GUI (no Canvas needed). Set false to draw your own.</summary>
        public bool ShowPairing { get; set; } = true;
        public event Action<string> StatusChanged;
        public event Action RoomOpened;
        /// <summary>"closed" (CloseRoom or destruction), "ended" (the relay ended it) or "replaced" (the game called Input.Connect or Input.Close).</summary>
        public event Action<string> RoomClosed;
        public event Action<string> RoomFailed;
        public event Action InvitationChanged;

        private void Awake()
        {
            input = GetComponent<ControllerPlusInput>();
            input.ConnectionChanged += OnConnectionChanged;
            input.InvitationChanged += OnInvitation;
            input.ConnectionError += OnConnectionError;
            subscribed = true;
            Application.quitting += OnQuitting;
        }
        // At quit Unity is tearing everything down: no new objects may be made then, so an unfinished create is just dropped.
        private void OnQuitting() { quitting = true; }

        /// <summary>Opens a room and connects this game to it, on the Controller+ relay that answers this computer fastest unless you name one. Returns false when the arguments are invalid,
        /// a different room is already open or opening, or this ControllerPlusInput already has a Connect connection of the game's own.</summary>
        public bool OpenRoom(string gameId, string gameName, int maxPlayers = 4, string relayOrigin = null)
        {
            if (destroyed || input == null) return false;
            string origin;
            string problem = Validate(gameId, ref gameName, maxPlayers, relayOrigin, out origin);
            if (problem != null) { SetStatus(problem); Debug.LogWarning("Controller+ lobby: " + problem); return false; }
            var request = new Request { GameId = gameId, GameName = gameName, MaxPlayers = maxPlayers, Relay = origin };
            if (state == LobbyState.Closing) { queued = request; hasQueued = true; return true; }
            if (state == LobbyState.Opening || state == LobbyState.Open)
            {
                if (SameRequest(request, current)) return true;
                SetStatus("A room is already open. Call CloseRoom first.");
                return false;
            }
            if (input.Opener != null && input.Opener != this)
            {
                SetStatus("Another lobby on this ControllerPlusInput is opening a room.");
                Debug.LogWarning("Controller+ lobby: another ControllerPlusLobby on this GameObject is already opening a room. Use one lobby per ControllerPlusInput.");
                return false;
            }
            if (input.IsActive && input.Owner != this)
            {
                SetStatus("This ControllerPlusInput already has its own Connect connection.");
                Debug.LogWarning("Controller+ lobby: this ControllerPlusInput already has a Connect connection. Use another GameObject, or call Input.Close() first.");
                return false;
            }
            current = request; attempt = 0; retryAt = 0;
            state = LobbyState.Opening; input.Opener = this;
            SetStatus("Opening a room...");
            Begin();
            return state == LobbyState.Opening;
        }

        private void Begin()
        {
            moved = false;
            if (current.Relay != null) { relay = current.Relay; StartCreate(); return; }
            search = new ControllerPlusRelays();
            Search();
        }
        // Takes up to about a second, once while the game runs.
        private void Search()
        {
            if (!search.Step()) return;
            search = null; relay = ControllerPlusRelays.First;
            StartCreate();
        }

        /// <summary>Ends a room this lobby created and frees its input devices and texture. Never touches a room the game connected itself.</summary>
        public void CloseRoom()
        {
            hasQueued = false;
            switch (state)
            {
                case LobbyState.Opening:
                    if (web == null) { Reset("closed"); break; }
                    // The relay may already have made a room. Say closed only after the answer has come and that room has been ended.
                    discarding = true; ClearOpener(); state = LobbyState.Closing; closeUntil = Time.unscaledTime + RequestSeconds + 2f;
                    SetStatus("Closing the room...");
                    break;
                case LobbyState.Open:
                    if (input != null && input.Owner == this && isActiveAndEnabled)
                    {
                        // A room whose game connection is still starting is ended as soon as the connection is up (for a few seconds at most).
                        endPending = !input.Connected;
                        if (!endPending) input.SendCommand("end");
                        state = LobbyState.Closing; closeUntil = Time.unscaledTime + (endPending ? ConnectWait : CloseWait);
                        SetStatus("Closing the room...");
                    }
                    else FinishClose("closed", true);
                    break;
                case LobbyState.Failed: Reset(null); break;
            }
        }

        /// <summary>Asks the relay for a new invitation. The old link and typed code stop admitting phones; seated players keep their seats.</summary>
        public bool RotateInvitation() { return state == LobbyState.Open && input != null && input.SendCommand("rotate"); }

        private static string Validate(string gameId, ref string gameName, int maxPlayers, string relayOrigin, out string origin)
        {
            origin = null;
            if (gameId == null || !GameId.IsMatch(gameId)) return "The game id needs 1 to 48 lowercase letters, digits or dashes.";
            gameName = gameName == null ? "" : gameName.Trim();
            if (gameName.Length == 0 || gameName.Length > 80) return "The game name needs 1 to 80 characters.";
            foreach (char c in gameName) if (char.IsControl(c)) return "The game name must not contain control characters.";
            if (maxPlayers < 1 || maxPlayers > 16) return "Players must be from 1 to 16.";
            if (!string.IsNullOrEmpty(relayOrigin))
            {
                Uri uri;
                if (!Uri.TryCreate(relayOrigin, UriKind.Absolute, out uri) || (uri.Scheme != "http" && uri.Scheme != "https") || !string.IsNullOrEmpty(uri.UserInfo) ||
                    !string.IsNullOrEmpty(uri.Query) || !string.IsNullOrEmpty(uri.Fragment) || (uri.AbsolutePath != "/" && uri.AbsolutePath.Length != 0))
                    return "The relay must be an http or https origin such as https://controller.plus.";
                if (uri.Scheme == "http" && !IsLocalHost(uri))
                    return "Use an https relay. Plain http is only for localhost and private network addresses.";
                origin = uri.GetLeftPart(UriPartial.Authority);
            }
            return null;
        }
        /// <summary>True for loopback, private-range and link-local addresses and for names that only resolve locally (localhost, .local, .test, a single label).</summary>
        internal static bool IsLocalHost(Uri uri)
        {
            string host = uri.Host.Trim('[', ']');
            int scope = host.IndexOf('%'); if (scope >= 0) host = host.Substring(0, scope);
            IPAddress ip;
            if (IPAddress.TryParse(host, out ip))
            {
                if (ip.IsIPv4MappedToIPv6) ip = ip.MapToIPv4();
                if (IPAddress.IsLoopback(ip)) return true;
                byte[] b = ip.GetAddressBytes();
                if (b.Length == 4) return b[0] == 10 || (b[0] == 172 && b[1] >= 16 && b[1] <= 31) || (b[0] == 192 && b[1] == 168) || (b[0] == 169 && b[1] == 254);
                return ip.IsIPv6LinkLocal || ip.IsIPv6SiteLocal || (b[0] & 0xFE) == 0xFC;
            }
            host = host.ToLowerInvariant().TrimEnd('.');
            return host == "localhost" || host.EndsWith(".localhost", StringComparison.Ordinal) || host.EndsWith(".local", StringComparison.Ordinal) ||
                host.EndsWith(".test", StringComparison.Ordinal) || host.IndexOf('.') < 0;
        }
        // A call that names no relay is content with the room that is there.
        private static bool SameRequest(Request asked, Request there) { return asked.GameId == there.GameId && asked.GameName == there.GameName && asked.MaxPlayers == there.MaxPlayers && (asked.Relay == null || asked.Relay == there.Relay); }

        private void StartCreate()
        {
            UnityWebRequest request = null;
            try
            {
                string body = JsonUtility.ToJson(new CreateBody { game = new GameBody { id = current.GameId, name = current.GameName }, maxPlayers = current.MaxPlayers });
                request = new UnityWebRequest(relay + "/relay/api/rooms", "POST")
                {
                    uploadHandler = new UploadHandlerRaw(System.Text.Encoding.UTF8.GetBytes(body)),
                    downloadHandler = new ControllerPlusLimitedBody(),
                    timeout = (int)RequestSeconds,
                };
                request.SetRequestHeader("Content-Type", "application/json");
                var started = request.SendWebRequest();
                web = request; operation = started;
            }
            catch (Exception ex)
            {
                // SendWebRequest can throw before anything is sent, for example when the project forbids plain http.
                if (request != null) { try { request.Dispose(); } catch (Exception) { } }
                web = null; operation = null;
                Debug.LogWarning("Controller+ lobby: Unity could not send the room request (" + ex.GetType().Name + "). Check the relay address and, for plain http, Player Settings > Allow downloads over HTTP.");
                Fail("The game could not send the request to the room service.", true);
            }
        }

        // A create request that is still in flight is handed to a releaser, because the relay may already have made the room.
        private void AbortRequest()
        {
            if (search != null) { search.Stop(); search = null; }
            if (web == null) return;
            var request = web; web = null; operation = null;
            if (quitting) { try { request.Abort(); } catch (Exception) { } request.Dispose(); return; }
            ControllerPlusRoomReleaser.Discard(request, relay.StartsWith("https:", StringComparison.Ordinal));
        }
        private void ClearOpener() { if (input != null && input.Opener == this) input.Opener = null; }

        private void Update()
        {
            if (destroyed) return;
            if (state == LobbyState.Opening)
            {
                if (search != null) Search();
                else if (web != null && (operation == null || operation.isDone)) Finish();
                else if (web == null && retryAt > 0 && Time.unscaledTime >= retryAt) { retryAt = 0; SetStatus("Opening a room..."); Begin(); }
            }
            else if (state == LobbyState.Closing && discarding) UpdateDiscard();
            else if (state == LobbyState.Closing)
            {
                if (endPending && input != null && input.Connected) { endPending = false; input.SendCommand("end"); closeUntil = Time.unscaledTime + CloseWait; }
                else if (input == null || (!endPending && input.OutputIdle) || Time.unscaledTime >= closeUntil) FinishClose("closed", false);
            }
        }

        // Reads the relay's answer. What the relay wrote is never shown or logged; only a fixed set of its error names is.
        private bool ReadAnswer(out long code, out string text, out string retryAfter, out bool transport, out bool oversize)
        {
            var request = web; web = null; operation = null;
            code = 0; text = ""; retryAfter = null; transport = false; oversize = false;
            try
            {
                var body = request.downloadHandler as ControllerPlusLimitedBody;
                oversize = body != null && body.TooLarge;
                code = request.responseCode;
                text = body != null && !oversize ? body.Text : "";
                retryAfter = request.GetResponseHeader("Retry-After");
                transport = !oversize && (request.result == UnityWebRequest.Result.ConnectionError || request.result == UnityWebRequest.Result.DataProcessingError);
                return true;
            }
            catch (Exception) { return false; }
            finally { try { request.Dispose(); } catch (Exception) { } }
        }

        // CloseRoom was called while the create request was out. Wait for the answer, end the room it names, then report closed.
        private void UpdateDiscard()
        {
            if (releasing != null) { if (releasing.Finished || Time.unscaledTime >= closeUntil) Reset("closed"); return; }
            if (web == null) { Reset("closed"); return; }
            if (operation == null || !operation.isDone)
            {
                if (Time.unscaledTime >= closeUntil)
                {
                    Debug.LogWarning("Controller+ lobby: the relay did not answer the room request. If it made a room, that room ends on its own when nobody joins.");
                    Reset("closed");
                }
                return;
            }
            long code; string text, retryAfter; bool transport, oversize;
            string endpoint = null, room = null, token = null;
            if (ReadAnswer(out code, out text, out retryAfter, out transport, out oversize) && !transport && !oversize && code == 201)
                TryReadCreated(text, relay.StartsWith("https:", StringComparison.Ordinal), out endpoint, out room, out token);
            if (token != null)
            {
                releasing = ControllerPlusRoomReleaser.EndRoom(endpoint, room, token);
                if (releasing != null) { closeUntil = Time.unscaledTime + 12f; return; }
            }
            Reset("closed");
        }

        private void Finish()
        {
            long code; string text, retryAfter; bool transport, oversize;
            if (operation == null && web != null) { var broken = web; web = null; try { broken.Dispose(); } catch (Exception) { } Fail("The game could not send the request to the room service.", true); return; }
            if (!ReadAnswer(out code, out text, out retryAfter, out transport, out oversize)) { Fail("The relay's answer was not a room.", true); return; }
            if (oversize) { Debug.LogWarning("Controller+ lobby: the relay's answer was larger than a room answer can be. It was dropped."); Fail("The relay's answer was not a room.", true); return; }
            if (!transport && code == 201)
            {
                CreatedRoom room = null;
                try { room = JsonUtility.FromJson<CreatedRoom>(text); } catch (Exception) { }
                string bad = Accept(room);
                if (bad == null) return;
                Fail(bad, false);
                return;
            }
            RelayError error = null;
            try { error = JsonUtility.FromJson<RelayError>(text); } catch (Exception) { }
            string reason = error != null && !string.IsNullOrEmpty(error.error) && KnownError(error.error) ? error.error : null;
            if ((transport || code >= 500) && current.Relay == null)
            {
                // The nearest relay does not answer: the next one takes the room. A refusal is final.
                if (moved) ControllerPlusRelays.Forget();
                else if (ControllerPlusRelays.Failed(relay)) { moved = true; relay = ControllerPlusRelays.First; StartCreate(); return; }
            }
            bool again = transport || code == 429 || code >= 500;
            if (again && attempt + 1 < MaxAttempts)
            {
                float wait = Mathf.Min(30f, 1.5f * Mathf.Pow(2, attempt++));
                int seconds;
                if (code == 429 && int.TryParse(retryAfter, out seconds)) wait = Mathf.Clamp(seconds, 1, 90);
                retryAt = Time.unscaledTime + wait;
                SetStatus(transport ? "Could not reach the room service. Trying again in " + Mathf.CeilToInt(wait) + " s." : "The room service is busy. Trying again in " + Mathf.CeilToInt(wait) + " s.");
                return;
            }
            Debug.LogWarning("Controller+ lobby: the relay did not open a room (" + (transport ? "no connection" : "HTTP " + code + (reason != null ? " " + reason : "")) + ").");
            Fail(Explain(transport, code, reason), true);
        }

        private static string Explain(bool transport, long code, string reason)
        {
            if (transport) return "Could not reach the room service. Check the network connection.";
            if (code == 429) return "Too many rooms are open right now. Try again in a minute.";
            if (code >= 500) return "The room service is unavailable. Try again later.";
            if (reason == "invalid_game") return "The relay refused the game id or name.";
            if (reason == "reserved_game") return "This game id is reserved. Choose your own.";
            return "The relay refused to open a room.";
        }

        /// <summary>Reads a create answer and checks what is needed to connect to it. Nothing is stored. The answer's text is not returned in any message.</summary>
        internal static bool TryReadCreated(string text, bool secureRelay, out string endpoint, out string room, out string hostToken)
        {
            endpoint = room = hostToken = null;
            CreatedRoom created = null;
            try { created = JsonUtility.FromJson<CreatedRoom>(text); } catch (Exception) { }
            if (CheckConnect(created, secureRelay) != null) return false;
            endpoint = created.endpoint; room = created.room; hostToken = created.hostToken;
            return true;
        }

        private static readonly Regex RoomId = new Regex("^[A-Za-z0-9_-]{1,64}$");
        private static string CheckConnect(CreatedRoom room, bool secureRelay)
        {
            Uri endpoint;
            if (room == null || !RoomId.IsMatch(room.room ?? "") || !Token.IsMatch(room.hostToken ?? "")) return "The relay's answer was not a room.";
            if (!Uri.TryCreate(room.endpoint, UriKind.Absolute, out endpoint) || !string.IsNullOrEmpty(endpoint.UserInfo) || !string.IsNullOrEmpty(endpoint.Query) || !string.IsNullOrEmpty(endpoint.Fragment) ||
                room.endpoint.IndexOf(room.hostToken, StringComparison.Ordinal) >= 0 ||
                (endpoint.Scheme != "wss" && !(endpoint.Scheme == "ws" && !secureRelay && IsLocalHost(endpoint))))
                return "The relay gave an unusable game endpoint.";
            return null;
        }

        private string Accept(CreatedRoom room)
        {
            bool secure = relay.StartsWith("https:", StringComparison.Ordinal);
            string bad = CheckConnect(room, secure);
            if (bad != null) return bad; // no usable address, so there is nothing to connect to and end
            ClearOpener();
            Uri link;
            if (!Uri.TryCreate(room.joinURL, UriKind.Absolute, out link) || (link.Scheme != "http" && link.Scheme != "https") || !string.IsNullOrEmpty(link.UserInfo) ||
                room.joinURL.IndexOf(room.hostToken, StringComparison.Ordinal) >= 0 || FragmentField(link.Fragment, "room") != room.room || !Token.IsMatch(FragmentField(link.Fragment, "token") ?? ""))
                return Discard(room, "The relay gave an unusable join link.");
            var made = ControllerPlusQr.TryEncode(room.joinURL + "&via=qr");
            if (made == null) return Discard(room, "The join link is too long for a QR code.");
            if (input == null) return Discard(room, "The input component is gone.");
            // The game may have connected on its own while the request was out, or another lobby on this input may have won. Neither is taken over.
            if (input.IsActive && input.Owner != this)
                return Discard(room, "The game connected to its own room while this one was opening, so the new room was closed.");
            try { input.Connect(room.endpoint, room.room, room.hostToken); }
            catch (ArgumentException) { return Discard(room, "The relay gave an unusable game endpoint."); }
            input.Owner = this;
            room.hostToken = null;
            joinURL = room.joinURL;
            joinCode = Code.IsMatch(room.joinCode ?? "") ? room.joinCode : "";
            texture = made.ToTexture(4, 8, texture);
            state = LobbyState.Open;
            SetStatus(input.Connected ? ReadyText : "Connecting the game to the room...");
            RoomOpened?.Invoke();
            InvitationChanged?.Invoke();
            return null;
        }

        // A room the relay made that this lobby will not use: connect once, end it, and let go.
        private string Discard(CreatedRoom room, string message)
        {
            if (!quitting) ControllerPlusRoomReleaser.EndRoom(room.endpoint, room.room, room.hostToken);
            room.hostToken = null;
            return message;
        }
        private const string ReadyText = "Scan the QR code with your phone, or enter the code in the Controller+ app.";

        private static string FragmentField(string fragment, string name)
        {
            if (string.IsNullOrEmpty(fragment)) return null;
            foreach (string part in fragment.TrimStart('#').Split('&'))
            {
                int eq = part.IndexOf('=');
                if (eq > 0 && part.Substring(0, eq) == name) return part.Substring(eq + 1);
            }
            return null;
        }

        private void Fail(string message, bool final)
        {
            AbortRequest(); ClearOpener(); state = LobbyState.Failed; retryAt = 0;
            SetStatus(message);
            RoomFailed?.Invoke(message);
        }

        private void OnConnectionChanged(bool connected)
        {
            if (state != LobbyState.Open) return;
            SetStatus(connected ? ReadyText : "Lost the room connection. Reconnecting...");
        }

        private void OnConnectionError(string message)
        {
            if (state == LobbyState.Open && !string.IsNullOrEmpty(message)) SetStatus(Plain(message));
        }

        // Text that came over the network is shown short and without control characters.
        private static string Plain(string text)
        {
            var clean = new System.Text.StringBuilder();
            foreach (char c in text) { if (clean.Length >= 120) break; if (!char.IsControl(c)) clean.Append(c); }
            return clean.ToString();
        }

        private void OnInvitation(string token, string ignoredURL)
        {
            if (state != LobbyState.Open || !Token.IsMatch(token ?? "")) return;
            string old = FragmentField(new Uri(joinURL).Fragment, "token");
            if (old == token) return;
            int hash = joinURL.IndexOf('#');
            var parts = joinURL.Substring(hash + 1).Split('&');
            for (int i = 0; i < parts.Length; i++) if (parts[i].StartsWith("token=", StringComparison.Ordinal)) parts[i] = "token=" + token;
            string next = joinURL.Substring(0, hash + 1) + string.Join("&", parts);
            var made = ControllerPlusQr.TryEncode(next + "&via=qr");
            if (made == null) return;
            joinURL = next; joinCode = "";
            texture = made.ToTexture(4, 8, texture);
            InvitationChanged?.Invoke();
        }

        // Called by ControllerPlusInput.
        internal void OwnerReleased()
        {
            // The game called Connect or Close on the Input, or the Input is being destroyed. End the room that this lobby opened first.
            if (state == LobbyState.Open) { if (input != null) input.EndNow(); Reset(destroyed ? "closed" : "replaced"); }
            else if (state == LobbyState.Closing) Reset("closed");
        }
        internal void OwnerRefused(string code)
        {
            if (state == LobbyState.Open) { Reset("ended"); SetStatus("The room ended. Open a new one to keep playing."); }
        }

        private void FinishClose(string reason, bool endFirst)
        {
            if (input != null)
            {
                if (endFirst && input.Owner == this) input.EndNow();
                if (input.Owner == this) input.Owner = null;
                input.Close();
            }
            Reset(reason);
        }

        private void Reset(string reason)
        {
            bool had = state != LobbyState.Idle;
            if (input != null && input.Owner == this) input.Owner = null;
            AbortRequest(); ClearOpener();
            state = LobbyState.Idle; retryAt = 0; attempt = 0; endPending = false; discarding = false; releasing = null;
            joinURL = ""; joinCode = "";
            if (texture != null) { Destroy(texture); texture = null; }
            SetStatus("");
            InvitationChanged?.Invoke();
            if (reason != null && had) RoomClosed?.Invoke(reason);
            if (hasQueued && !destroyed) { hasQueued = false; var next = queued; OpenRoom(next.GameId, next.GameName, next.MaxPlayers, next.Relay); }
        }

        private void SetStatus(string text)
        {
            if (status == text) return;
            status = text;
            StatusChanged?.Invoke(text);
        }

        // A room that is only waiting to finish closing cannot finish while the component is off; end it now.
        private void OnDisable() { if (state == LobbyState.Closing && !destroyed) FinishClose("closed", true); }

        private void OnDestroy()
        {
            Application.quitting -= OnQuitting;
            destroyed = true;
            hasQueued = false;
            if (input != null)
            {
                if (subscribed) { input.ConnectionChanged -= OnConnectionChanged; input.InvitationChanged -= OnInvitation; input.ConnectionError -= OnConnectionError; }
                if (input.Owner == this)
                {
                    if (state == LobbyState.Open) input.EndNow();
                    input.Owner = null;
                    input.Close();
                }
            }
            AbortRequest(); ClearOpener();
            if (texture != null) { Destroy(texture); texture = null; }
            state = LobbyState.Idle;
        }

        private void OnGUI()
        {
            if (!ShowPairing || destroyed || Event.current.type != EventType.Repaint) return;
            if (state == LobbyState.Idle || (texture == null && string.IsNullOrEmpty(status))) return;
            if (codeStyle == null)
            {
                codeStyle = new GUIStyle(GUI.skin.label) { alignment = TextAnchor.MiddleCenter, fontStyle = FontStyle.Bold, normal = { textColor = Color.black } };
                textStyle = new GUIStyle(GUI.skin.label) { alignment = TextAnchor.UpperCenter, wordWrap = true, normal = { textColor = Color.black } };
            }
            float target = Mathf.Clamp(Mathf.Min(Screen.width, Screen.height) * 0.4f, 160f, 400f), pad = 12f, margin = 16f;
            // Whole pixels per module (the texture has 8) keep the point-filtered code sharp enough for a phone camera.
            float side = target; 
            if (texture != null) { int k = 1; foreach (int divisor in new[] { 1, 2, 4, 8 }) if (Mathf.Abs(texture.width / (float)divisor - target) < Mathf.Abs(texture.width / (float)k - target)) k = divisor; side = texture.width / (float)k; }
            float scale = side / 300f; codeStyle.fontSize = Mathf.RoundToInt(28 * scale); textStyle.fontSize = Mathf.RoundToInt(14 * scale);
            float codeHeight = joinCode.Length > 0 ? 40 * scale : 0, textHeight = textStyle.CalcHeight(new GUIContent(status), side);
            var box = new Rect(Screen.width - side - pad * 2 - margin, margin, side + pad * 2, (texture != null ? side : 0) + codeHeight + textHeight + pad * 2);
            var previous = GUI.color; GUI.color = Color.white;
            GUI.DrawTexture(box, Texture2D.whiteTexture);
            float y = box.y + pad;
            if (texture != null) { GUI.DrawTexture(new Rect(box.x + pad, y, side, side), texture, ScaleMode.StretchToFill, false); y += side; }
            if (joinCode.Length > 0) { GUI.Label(new Rect(box.x + pad, y, side, codeHeight), joinCode, codeStyle); y += codeHeight; }
            GUI.Label(new Rect(box.x + pad, y, side, textHeight + 2), status, textStyle);
            GUI.color = previous;
        }
    }
}
