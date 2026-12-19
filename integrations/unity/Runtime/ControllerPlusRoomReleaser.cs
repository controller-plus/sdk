using System;
using System.IO;
using System.Text;
using UnityEngine;
using UnityEngine.Networking;

namespace ControllerPlus
{
    /// <summary>A response body that keeps at most 16 KB, so a hostile or broken relay cannot make the game buffer a large answer.</summary>
    internal sealed class ControllerPlusLimitedBody : DownloadHandlerScript
    {
        public const int Max = 16384;
        private readonly MemoryStream kept = new MemoryStream();
        public bool TooLarge { get; private set; }
        // Bytes past the limit are read and thrown away rather than aborting the transfer, which would put a transport error in the log. The request's own timeout bounds the time.
        protected override bool ReceiveData(byte[] bytes, int length)
        {
            if (bytes == null || length <= 0) return true;
            if (TooLarge || kept.Length + length > Max) { TooLarge = true; kept.SetLength(0); return true; }
            kept.Write(bytes, 0, length); return true;
        }
        protected override void ReceiveContentLengthHeader(ulong contentLength) { if (contentLength > Max) TooLarge = true; }
        protected override byte[] GetData() { return kept.ToArray(); }
        protected override string GetText() { return TooLarge ? "" : Encoding.UTF8.GetString(kept.ToArray()); }
        public string Text { get { return GetText(); } }
    }

    /// <summary>
    /// Ends a room that nobody owns any more: one whose create answer arrived after the game gave up on it or after the game connected
    /// by itself, or whose create request was still in flight when its lobby was destroyed. It lives on its own hidden object, so it never
    /// touches the game's ControllerPlusInput, and it exists only until the end command has been handed to its own connection.
    /// </summary>
    internal sealed class ControllerPlusRoomReleaser : MonoBehaviour
    {
        private const float Patience = 10f;
        private ControllerPlusInput input;
        private UnityWebRequest web;
        private bool secureRelay, finished;
        private float deadline;
        /// <summary>True once the end command has been handed to the room's connection, or the attempt was given up.</summary>
        internal bool Finished { get { return finished; } }

        private static ControllerPlusRoomReleaser Make()
        {
            if (!Application.isPlaying) return null;
            var go = new GameObject("ControllerPlus.RoomRelease." + Guid.NewGuid().ToString("N")) { hideFlags = HideFlags.HideInHierarchy };
            DontDestroyOnLoad(go);
            var made = go.AddComponent<ControllerPlusRoomReleaser>();
            made.deadline = Time.unscaledTime + Patience;
            return made;
        }

        /// <summary>Connects to a room that was created and ends it. Returns null when no releaser could be started.</summary>
        internal static ControllerPlusRoomReleaser EndRoom(string endpoint, string room, string hostToken)
        {
            var made = Make(); if (made == null) return null;
            made.Begin(endpoint, room, hostToken); return made;
        }

        /// <summary>Takes over a create request that nobody waits for any more. When the relay answers with a room, that room is ended.</summary>
        internal static ControllerPlusRoomReleaser Discard(UnityWebRequest request, bool secureRelay)
        {
            var made = Make();
            if (made == null) { try { request.Abort(); } catch (Exception) { } request.Dispose(); return null; }
            made.web = request; made.secureRelay = secureRelay; return made;
        }

        private void Begin(string endpoint, string room, string hostToken)
        {
            input = gameObject.AddComponent<ControllerPlusInput>();
            try { input.Connect(endpoint, room, hostToken); } catch (ArgumentException) { Finish(); }
        }

        private void Update()
        {
            if (finished) return;
            if (web != null)
            {
                if (!web.isDone) { if (Time.unscaledTime > deadline + 6f) Finish(); return; }
                var request = web; web = null;
                string endpoint = null, room = null, token = null;
                try
                {
                    var body = request.downloadHandler as ControllerPlusLimitedBody;
                    if (request.result == UnityWebRequest.Result.Success && request.responseCode == 201 && body != null && !body.TooLarge)
                        ControllerPlusLobby.TryReadCreated(body.Text, secureRelay, out endpoint, out room, out token);
                }
                catch (Exception) { }
                finally { request.Dispose(); }
                if (token == null) { Finish(); return; }
                deadline = Time.unscaledTime + Patience;
                Begin(endpoint, room, token);
                return;
            }
            if (input == null) { Finish(); return; }
            if (input.Connected) { input.EndNow(); input.Close(); Finish(); return; }
            if (!input.IsActive || Time.unscaledTime > deadline) { input.Close(); Finish(); }
        }

        private void Finish() { finished = true; Destroy(gameObject); }
        private void OnDestroy()
        {
            finished = true;
            if (web != null) { try { web.Abort(); } catch (Exception) { } web.Dispose(); web = null; }
            if (input != null) input.Close();
        }
    }
}
