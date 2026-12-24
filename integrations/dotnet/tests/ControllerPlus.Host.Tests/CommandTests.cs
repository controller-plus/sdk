using System.Text.Json.Nodes;
using ControllerPlus;
using static ControllerPlus.Tests.Harness;

namespace ControllerPlus.Tests;

/// <summary>Pure validation: no network.</summary>
internal static class CommandTests
{
    public static void All()
    {
        Run("credentials: ws only for local addresses, no user info, token hidden", () =>
        {
            _ = new HostCredentials("ws://127.0.0.1:49050/ws", "R", "t");
            _ = new HostCredentials("ws://192.168.1.20:49050/ws", "R", "t");
            _ = new HostCredentials("wss://games.example.com/ws", "R", "t");
            Throws<ArgumentException>(() => new HostCredentials("ws://games.example.com/ws", "R", "t"), "plain ws to the internet");
            Throws<ArgumentException>(() => new HostCredentials("ws://8.8.8.8/ws", "R", "t"), "plain ws to a public address");
            Throws<ArgumentException>(() => new HostCredentials("wss://user:pw@games.example.com/ws", "R", "t"), "user info");
            Throws<ArgumentException>(() => new HostCredentials("http://127.0.0.1/ws", "R", "t"), "scheme");
            Throws<ArgumentException>(() => new HostCredentials("wss://games.example.com/ws", "R", ""), "empty token");
            Check(!new HostCredentials("wss://games.example.com/ws", "R", "secret-value").ToString().Contains("secret-value"), "ToString hides the token");
            var parsed = HostCredentials.FromJson("{\"room\":\"R\",\"hostToken\":\"t\",\"endpoint\":\"ws://127.0.0.1:1/ws\",\"joinURL\":\"http://127.0.0.1:1/join#v=1\",\"manifest\":{}}");
            Equal("R", parsed.Room, "room");
            Throws<FormatException>(() => HostCredentials.FromJson("{\"room\":\"R\"}"), "missing field");
        });

        Run("commands: ids, ranges and sizes are validated before anything is queued", () =>
        {
            using var session = new HostSession(new HostCredentials("ws://127.0.0.1:49059/ws", "R", "t"));
            Throws<ArgumentException>(() => session.Cue("p1\"x", "ui.confirm"), "bad player id");
            Throws<ArgumentException>(() => session.Cue("p1", "bad cue"), "bad cue name");
            Throws<ArgumentOutOfRangeException>(() => session.Cue("p1", "ui.confirm", 1.5f), "volume");
            Throws<ArgumentOutOfRangeException>(() => session.Cue("p1", "ui.confirm", float.NaN), "NaN volume");
            Throws<ArgumentOutOfRangeException>(() => session.Rumble("p1", 0.5f, 0.5f, 5001), "duration");
            Throws<ArgumentOutOfRangeException>(() => session.Rumble("p1", -0.1f, 0.5f, 10), "strength");
            Throws<ArgumentException>(() => session.SetView("p1", new JsonObject { ["title"] = "no kind" }), "view without kind");
            Throws<ArgumentException>(() => session.SetView("p1", new JsonObject { ["kind"] = "gamepad", ["pad"] = new string('x', 14000) }), "view over 14,000 bytes");
            // Three bytes a letter, as in Japanese: 13,500 bytes fit. As escapes they counted 27,000.
            Check(!session.SetView("p1", new JsonObject { ["kind"] = "surface", ["text"] = new string('\u65e5', 4500) }), "a long Japanese view is valid, and not connected returns false");
            Throws<ArgumentException>(() => session.SetView("p1", new JsonObject { ["kind"] = "surface", ["text"] = new string('\u65e5', 4700) }), "a Japanese view over 14,000 bytes");
            Throws<ArgumentException>(() => session.Publish(new JsonObject { ["big"] = new string('x', 17000) }), "state over the frame limit");
            Check(!session.Cue("p1", "ui.confirm"), "valid command but not connected returns false");
        });

        Run("command JSON is exactly the wire shape", () =>
        {
            Equal("{\"v\":1,\"type\":\"command\",\"command\":\"feedback\",\"payload\":{\"playerId\":\"p1\",\"id\":\"r1\",\"mode\":\"cue\",\"cue\":\"ui.confirm\",\"volume\":0.5}}", Commands.Cue("p1", "ui.confirm", 0.5f, "r1"), "cue");
            Equal("{\"v\":1,\"type\":\"command\",\"command\":\"feedback\",\"payload\":{\"playerId\":\"p2\",\"mode\":\"rumble\",\"low\":0.25,\"high\":1,\"durationMs\":120}}", Commands.Rumble("p2", 0.25f, 1f, 120, null), "rumble");
            Equal("{\"v\":1,\"type\":\"command\",\"command\":\"feedback\",\"payload\":{\"playerId\":\"p2\",\"mode\":\"stop\",\"channel\":\"vibration\"}}", Commands.Stop("p2", FeedbackChannel.Vibration, null), "stop");
            Equal("{\"v\":1,\"type\":\"command\",\"command\":\"remove\",\"payload\":{\"playerId\":\"p3\"}}", Commands.Remove("p3"), "remove");
        });

        Run("PlayerInput: movement mixes stick and D-pad, deadzone applies", () =>
        {
            var input = new PlayerInput();
            input.Apply(new PadState(0.1f, 0, 0, 0, 0, 0, (ushort)(1 << (int)Button.DPadRight | 1 << (int)Button.DPadDown)), silent: false);
            var m = input.Movement();
            Check(Math.Abs(m.Length() - 1) < 0.001 && m.X > 0 && m.Y > 0, "diagonal limited to 1: " + m);
            input.Apply(new PadState(0.1f, 0.05f, 0, 0, 0, 0, 0), silent: false);
            Equal(System.Numerics.Vector2.Zero, input.Movement(0.2f), "inside the deadzone");
            Throws<ArgumentOutOfRangeException>(() => input.Movement(1f), "deadzone 1");
        });

        Run("QR codes for join links decode with jsQR (versions 1 to 20)", () =>
        {
            var texts = new List<string> { "a", "http://127.0.0.1:49050/join#v=1&room=ABC123&token=" + new string('t', 24) };
            foreach (int n in new[] { 14, 26, 42, 62, 84, 106, 122, 152, 154, 362, 180, 213, 251, 287, 331, 365, 413, 450, 504, 560, 620, 666 })
            {
                const string head = "https://game.example/join#v=1&room=ABC123&token=";
                texts.Add(n <= head.Length ? head[..n] : head + string.Concat(Enumerable.Range(0, n - head.Length).Select(i => (char)('A' + (i * 7 + n) % 26))));
            }
            var versions = new HashSet<int>();
            var payload = new System.Text.Json.Nodes.JsonArray();
            foreach (var text in texts)
            {
                var qr = QrCode.Encode(text);
                versions.Add(qr.Version);
                var rows = new System.Text.Json.Nodes.JsonArray();
                for (int y = 0; y < qr.Size; y++) rows.Add(string.Concat(Enumerable.Range(0, qr.Size).Select(x => qr[x, y] ? '1' : '0')));
                payload.Add(new System.Text.Json.Nodes.JsonObject { ["text"] = text, ["size"] = qr.Size, ["rows"] = rows });
            }
            var info = new System.Diagnostics.ProcessStartInfo("node") { RedirectStandardInput = true, RedirectStandardOutput = true, UseShellExecute = false, WorkingDirectory = Harness.Root };
            info.ArgumentList.Add(Path.Combine(Harness.Root, "integrations", "dotnet", "tests", "node", "qr-check.mjs"));
            using var node = System.Diagnostics.Process.Start(info)!;
            node.StandardInput.Write(payload.ToJsonString());
            node.StandardInput.Close();
            string output = node.StandardOutput.ReadToEnd();
            node.WaitForExit();
            var result = System.Text.Json.JsonDocument.Parse(output).RootElement;
            Console.WriteLine($"     QR: {payload.Count} codes, versions {string.Join(",", versions.OrderBy(v => v))}, decoded {result.GetProperty("decoded")}");
            Equal(payload.Count, result.GetProperty("decoded").GetInt32(), "every code decodes to its text: " + result.GetProperty("failures"));
            Check(versions.Count >= 10, "enough versions covered: " + versions.Count);
            Throws<ArgumentException>(() => QrCode.Encode(new string('x', 667)), "too long");
            var small = QrCode.Encode("http://127.0.0.1:49050/join#v=1&room=ABC123&token=" + new string('t', 24));
            Check(small.ToText().Split('\n').Length > 10 && small.ToSvg().StartsWith("<svg"), "renders");
        });
    }
}
