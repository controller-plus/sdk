using System;
using System.Collections.Generic;
using System.Text.RegularExpressions;
using UnityEngine;
using UnityEngine.Networking;

namespace ControllerPlus
{
    /// <summary>
    /// Finds the relay a new room opens on. controller.plus lists its relays at https://controller.plus/api/relays. All of them
    /// are asked at once and the one that answers this computer fastest takes the room, like createRoom in the JavaScript SDK
    /// does. The lobby calls <see cref="Step"/> once a frame; the order is kept while the game runs.
    /// </summary>
    internal sealed class ControllerPlusRelays
    {
        [Serializable] private sealed class Entry { public string id = "", origin = ""; }
        [Serializable] private sealed class Listing { public int v = 0; public string @default = ""; public Entry[] relays = null; }
        private sealed class Probe { public string Origin; public double Sent, Best = -1; public int Answers; public bool Over; public UnityWebRequest Web; public UnityWebRequestAsyncOperation Operation; }

        private const int ListSeconds = 5, TrySeconds = 2;            // the longest wait for the list and for one health check
        private const double MeasureSeconds = 3, LateSeconds = .1;    // for all relays, and what the others have left once one has answered every check
        private const double TieSeconds = .02;                        // answers are read once a frame: this close to the fastest is a tie, and a tie goes to the default relay
        private const int Tries = 3, MostRelays = 64;                 // health checks per relay; the fastest counts
        private static readonly Regex Id = new Regex("^[a-z0-9-]{1,32}$");
        private static readonly Regex Plain = new Regex(@"^(https?)://([a-z0-9.-]+|\[[0-9a-f:]+\])(:[0-9]{1,5})?$");

        /// <summary>Controller+ itself. Tests point it at this computer.</summary>
        internal static string Home = ControllerPlusLobby.DefaultRelayOrigin;
        private static readonly List<string> known = new List<string>();

        /// <summary>The nearest relay, or controller.plus when nothing answered.</summary>
        internal static string First { get { return known.Count > 0 ? known[0] : Home; } }
        /// <summary>This relay did not take a room: the next room goes to another one. False when there is none.</summary>
        internal static bool Failed(string origin) { known.Remove(origin); return known.Count > 0; }
        /// <summary>Two relays in a row did not answer, so it is probably this computer's connection: the next room measures again.</summary>
        internal static void Forget() { known.Clear(); }

        private readonly List<Probe> probes = new List<Probe>();
        private Probe list;
        private string standard;
        private double ends;

        private static double Now { get { return Time.realtimeSinceStartupAsDouble; } }

        /// <summary>Looks for the nearest relay, one step per frame. True once <see cref="First"/> is the answer.</summary>
        internal bool Step()
        {
            if (known.Count > 0) { Stop(); return true; }
            if (probes.Count == 0)
            {
                if (list == null) { list = new Probe { Origin = Home }; Ask(list, "/api/relays", ListSeconds); }
                if (!list.Over && !list.Operation.isDone) return false;
                string text = list.Over ? null : Answer(list);
                var origins = text == null ? new List<string>() : Read(text);
                if (origins.Count < 2) { known.AddRange(origins); return true; }
                foreach (string origin in origins) { var probe = new Probe { Origin = origin }; probes.Add(probe); Ask(probe, "/relay/health", TrySeconds); }
                ends = Now + MeasureSeconds;
                return false;
            }
            bool waiting = false;
            foreach (var probe in probes)
            {
                if (!probe.Over && probe.Operation.isDone)
                {
                    double took = Now - probe.Sent;
                    if (Answer(probe) == null) probe.Over = true;
                    else
                    {
                        if (probe.Best < 0 || took < probe.Best) probe.Best = took;
                        if (++probe.Answers < Tries) Ask(probe, "/relay/health", TrySeconds);
                        else { probe.Over = true; ends = Math.Min(ends, Now + LateSeconds); }
                    }
                }
                waiting |= !probe.Over;
            }
            if (waiting && Now < ends) return false;
            Order();
            Stop();
            return true;
        }

        /// <summary>Gives up what is still being asked.</summary>
        internal void Stop()
        {
            if (list != null) Drop(list);
            foreach (var probe in probes) Drop(probe);
        }

        private static void Ask(Probe probe, string path, int seconds)
        {
            try
            {
                probe.Web = new UnityWebRequest(probe.Origin + path, "GET") { downloadHandler = new ControllerPlusLimitedBody(), timeout = seconds, redirectLimit = 0 };
                probe.Web.SetRequestHeader("Accept", "application/json");
                probe.Sent = Now;
                probe.Operation = probe.Web.SendWebRequest();
            }
            catch (Exception) { Drop(probe); } // for example when the project forbids plain http
        }

        // The text of a good answer, or null.
        private static string Answer(Probe probe)
        {
            var body = probe.Web.downloadHandler as ControllerPlusLimitedBody;
            string text = probe.Web.result == UnityWebRequest.Result.Success && probe.Web.responseCode == 200 && body != null && !body.TooLarge ? body.Text : null;
            probe.Web.Dispose(); probe.Web = null;
            return text;
        }

        private static void Drop(Probe probe)
        {
            probe.Over = true;
            if (probe.Web == null) return;
            try { probe.Web.Abort(); } catch (Exception) { }
            probe.Web.Dispose(); probe.Web = null;
        }

        // The listed relays with a plain origin of the same kind as controller.plus, and which of them is the default one.
        private List<string> Read(string text)
        {
            Listing listing = null;
            try { listing = JsonUtility.FromJson<Listing>(text); } catch (Exception) { }
            var ids = new List<string>(); var origins = new List<string>();
            if (listing == null || listing.v != 1 || listing.relays == null) return origins;
            string scheme = Home.Substring(0, Home.IndexOf(':') + 1);
            foreach (var entry in listing.relays)
            {
                if (origins.Count == MostRelays) break;
                if (entry == null || !Id.IsMatch(entry.id ?? "") || !Plain.IsMatch(entry.origin ?? "") || !entry.origin.StartsWith(scheme, StringComparison.Ordinal)) continue;
                if (ids.Contains(entry.id) || origins.Contains(entry.origin)) continue;
                ids.Add(entry.id); origins.Add(entry.origin);
            }
            if (origins.Count == 0) return origins;
            int at = ids.IndexOf(listing.@default ?? "");
            standard = at >= 0 ? origins[at] : origins.Contains(Home) ? Home : origins[0];
            return origins;
        }

        // Nearest first and those that did not answer in time last. Nothing when none answered.
        private void Order()
        {
            double fastest = double.MaxValue;
            foreach (var probe in probes) if (probe.Best >= 0) fastest = Math.Min(fastest, probe.Best);
            if (fastest == double.MaxValue) return;
            probes.Sort((a, b) => Rank(a, fastest).CompareTo(Rank(b, fastest)));
            foreach (var probe in probes) known.Add(probe.Origin);
        }
        private double Rank(Probe probe, double fastest)
        {
            bool isStandard = probe.Origin == standard;
            if (probe.Best < 0) return isStandard ? 1e6 : 1e7;
            return isStandard && probe.Best - fastest <= TieSeconds ? -1 : probe.Best;
        }
    }
}
