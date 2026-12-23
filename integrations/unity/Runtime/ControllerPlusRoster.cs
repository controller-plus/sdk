using System;
using System.Collections.Generic;

namespace ControllerPlus
{
    /// <summary>The app a phone plays with.</summary>
    public sealed class PhoneApp
    {
        /// <summary>ios, android or web.</summary>
        public string Platform { get; }
        public string Version { get; }
        internal PhoneApp(string platform, string version) { Platform = platform; Version = version; }
    }

    /// <summary>How a phone reaches the game, as the phone reports it. For showing only: never let it decide a score.</summary>
    public sealed class PhoneConnection
    {
        /// <summary>local, peer, turn, relay, developer or unknown.</summary>
        public string Route { get; }
        /// <summary>wifi, cellular, ethernet, other or unknown.</summary>
        public string Network { get; }
        /// <summary>The way there and back in milliseconds, or null while it is not known.</summary>
        public int? PingMs { get; }
        internal PhoneConnection(string route, string network, int? pingMs) { Route = route; Network = network; PingMs = pingMs; }
    }

    public sealed partial class ControllerPlusInput
    {
        /// <summary>A phone reported its route, network or ping: at most every two seconds for each phone. Roster has the same.</summary>
        public event Action<string, PhoneConnection> PhoneConnectionChanged;
        private static readonly string[] Routes = { "local", "peer", "turn", "relay", "developer", "unknown" }, Networks = { "wifi", "cellular", "ethernet", "other", "unknown" }, Tilts = { "on", "off", "needs-permission", "denied", "unavailable" };
        private sealed class RosterEntry { public string id, name; public bool connected, foreignMotion; public PhoneApp app; public PhoneConnection connection; public MotionState motion; public string[] features; }

        // Null when the frame has no list of players.
        private static RosterEntry[] ReadRoster(string raw)
        {
            var json = new JsonCursor(raw); List<RosterEntry> players = null; json.Open('{');
            while (json.Next())
            {
                if (!json.Is("room") || json.Peek != '{') { json.Skip(); continue; }
                json.Open('{');
                while (json.Next())
                {
                    if (!json.Is("players") || json.Peek != '[') { json.Skip(); continue; }
                    players = new List<RosterEntry>(); json.Open('[');
                    while (json.More()) if (json.Peek == '{') players.Add(ReadPlayer(ref json)); else { json.Skip(); players.Add(null); }
                }
            }
            return json.Done && players != null ? players.ToArray() : null;
        }
        private static RosterEntry ReadPlayer(ref JsonCursor json)
        {
            var entry = new RosterEntry(); string network = null; double number; json.Open('{');
            while (json.Next())
            {
                char next = json.Peek;
                if (json.Is("id") && next == '"') json.Text(out entry.id);
                else if (json.Is("name") && next == '"') json.Text(out entry.name);
                else if (json.Is("connected") && next == 't') json.Flag(out entry.connected);
                else if (json.Is("network") && next == '"') json.Choice(Networks, out network);
                else if (json.Is("motionRevision") && next != 'n') entry.foreignMotion = !json.Number(out number) || number != 1;
                else if (json.Is("connection") && next == '{') entry.connection = ReadConnection(ref json);
                else if (json.Is("app") && next == '{')
                {
                    string platform = null, version = null; json.Open('{');
                    while (json.Next()) if (json.Is("platform") && json.Peek == '"') json.Text(out platform); else if (json.Is("version") && json.Peek == '"') json.Text(out version); else json.Skip();
                    if (!string.IsNullOrEmpty(platform)) entry.app = new PhoneApp(platform, version);
                }
                else if (json.Is("motion") && next == '{')
                {
                    string tilt = null; bool receiving = false; json.Open('{');
                    while (json.Next()) if (json.Is("tilt") && json.Peek == '"') json.Choice(Tilts, out tilt); else if (json.Is("receiving") && json.Peek == 't') json.Flag(out receiving); else json.Skip();
                    if (tilt != null) entry.motion = new MotionState(tilt, receiving);
                }
                else if (json.Is("features") && next == '[')
                {
                    var features = new List<string>(); json.Open('['); string feature;
                    while (json.More()) if (json.Peek != '"') json.Skip(); else if (json.Text(out feature)) features.Add(feature);
                    entry.features = features.ToArray();
                }
                else json.Skip();
            }
            // Before a phone's first report the host knows its network from the join.
            if (entry.connection == null && network != null && network != "unknown") entry.connection = new PhoneConnection("unknown", network, null);
            return entry;
        }
        private static PhoneConnection ReadConnection(ref JsonCursor json)
        {
            string route = "unknown", network = "unknown"; double ping = -1; json.Open('{');
            while (json.Next())
            {
                char next = json.Peek;
                if (json.Is("route") && next == '"') json.Choice(Routes, out route);
                else if (json.Is("network") && next == '"') json.Choice(Networks, out network);
                else if (json.Is("pingMs") && next != 'n') json.Number(out ping);
                else json.Skip();
            }
            if (!json.Fine || route == null || network == null || ping > 65534 || ping != Math.Floor(ping)) return null;
            return new PhoneConnection(route, network, ping < 0 ? (int?)null : (int)ping);
        }
        private void AcceptConnection(string id, string raw)
        {
            Player player; if (!ready || string.IsNullOrEmpty(id) || !roster.TryGetValue(id, out player) || !player.Connected) return;
            var json = new JsonCursor(raw); PhoneConnection connection = null; json.Open('{');
            while (json.Next()) if (json.Is("connection") && json.Peek == '{') connection = ReadConnection(ref json); else json.Skip();
            if (!json.Done || connection == null) return;
            roster[id] = player.With(player.Motion, connection); PhoneToRelay(id, connection); PhoneConnectionChanged?.Invoke(id, connection);
        }
    }
}
