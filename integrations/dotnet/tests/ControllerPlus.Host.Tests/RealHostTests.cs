using System.Text.Json;
using System.Text.Json.Nodes;
using ControllerPlus;
using static ControllerPlus.Tests.Harness;

namespace ControllerPlus.Tests;

/// <summary>Everything here talks to the SDK's real Node ControllerHost with the SDK's own Session client as phones.</summary>
internal static class RealHostTests
{
    private static NodeDriver Start(string root, int port, out HostSession session, out List<string> log, HostOptions? options = null, string? capture = null)
    {
        var driver = new NodeDriver(root, port, capture);
        var events = new List<string>();
        log = events;
        session = new HostSession(driver.Credentials, options);
        var s = session;
        s.Ready += () => events.Add("ready");
        s.Disconnected += () => events.Add("disconnected");
        s.PlayerJoined += p => events.Add("join:" + p.Id);
        s.PlayerLeft += p => events.Add("left:" + p.Id);
        s.PlayerResumed += p => events.Add("resumed:" + p.Id);
        s.PlayerRemoved += p => events.Add("removed:" + p.Id);
        s.InvitationChanged += _ => events.Add("invitation");
        s.Error += e => events.Add("error:" + e.Code);
        s.Start();
        return driver;
    }

    private static void Join(NodeDriver driver, HostSession session, string name, string id)
    {
        driver.Send("phone", new { name, displayName = "Phone " + name });
        Until(session, () => session.Players.TryGetValue(id, out var p) && p.Connected, "seat " + id);
    }

    public static void All(string root)
    {
        Run("two phones get stable IDs and input stays with its owner", () =>
        {
            using var driver = Start(root, 49050, out var session, out var log);
            using var owned = session;
            Until(session, () => session.IsReady, "ready");
            Join(driver, session, "a", "p1");
            Join(driver, session, "b", "p2");
            Equal("Phone a", session.Players["p1"].Name, "name of p1");
            Equal("Phone b", session.Players["p2"].Name, "name of p2");
            Check(log.IndexOf("ready") < log.IndexOf("join:p1"), "ready comes before the first join");

            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["0"] = 1 }, axes = new[] { 0.5, -1, 0, 0 } });
            Until(session, () => session.Players["p1"].Input.IsDown(Button.South), "p1 south down");
            Check(!session.Players["p2"].Input.IsDown(Button.South), "p2 is not affected");
            Equal(1, session.Players["p1"].Input.ConsumePresses(Button.South), "p1 presses");
            Equal(0, session.Players["p2"].Input.ConsumePresses(Button.South), "p2 presses");
            var move = session.Players["p1"].Input.Movement();
            Check(Math.Abs(move.X - 0.447) < 0.02 && Math.Abs(move.Y + 0.894) < 0.02, $"movement normalised, got {move}");
            driver.Send("input", new { name = "b", buttons = new Dictionary<string, int> { ["1"] = 1 } });
            Until(session, () => session.Players["p2"].Input.IsDown(Button.East), "p2 east down");
            Check(!session.Players["p1"].Input.IsDown(Button.East), "p1 does not get p2's button");
        });

        Run("a held button survives three seconds (host refreshes keep it alive) and releases once", () =>
        {
            using var driver = Start(root, 49051, out var session, out _);
            using var owned = session;
            Join(driver, session, "a", "p1");
            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["0"] = 1 } });
            Until(session, () => session.Players["p1"].Input.IsDown(Button.South), "down");
            var input = session.Players["p1"].Input;
            Settle(session, 3);
            Check(input.IsDown(Button.South), "still held after 3 s");
            Equal(1, input.ConsumePresses(Button.South), "one press only for a long hold");
            Equal(0, input.ConsumeReleases(Button.South), "no release while held");
            driver.Send("input", new { name = "a" });
            Until(session, () => !input.IsDown(Button.South), "released");
            Equal(1, input.ConsumeReleases(Button.South), "one release");
        });

        Run("a tap between two polls is counted once; Frame() shows it for one frame", () =>
        {
            using var driver = Start(root, 49052, out var session, out _);
            using var owned = session;
            Join(driver, session, "a", "p1");
            var input = session.Players["p1"].Input;
            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["2"] = 1 } });
            driver.Send("input", new { name = "a" });
            Thread.Sleep(150); // both samples queue before the game's next frame
            session.Poll();
            Check(!input.IsDown(Button.West), "already released");
            Check(input.Frame().IsDown(Button.West), "frame snapshot shows the tap");
            Check(!input.Frame().IsDown(Button.West), "and only once");
            Equal(1, input.ConsumePresses(Button.West), "press counted");
            Equal(0, input.ConsumePresses(Button.West), "press consumed");
        });

        Run("phone loss releases at once, keeps the seat, resume keeps the ID with no phantom press", () =>
        {
            using var driver = Start(root, 49053, out var session, out var log);
            using var owned = session;
            Join(driver, session, "a", "p1");
            var input = session.Players["p1"].Input;
            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["0"] = 1 }, axes = new[] { 1, 0, 0, 0 } });
            Until(session, () => input.IsDown(Button.South), "held");
            input.ConsumePresses(Button.South);
            driver.Send("lose", new { name = "a" });
            Until(session, () => !session.Players["p1"].Connected, "left");
            Check(input.State.Down == 0 && input.State.LeftX == 0, "neutral after loss");
            Check(session.Players.ContainsKey("p1"), "seat kept");
            Check(session.Players["p1"].ReservedUntil is not null, "reservation time reported");
            Equal(1, input.ConsumeReleases(Button.South), "the lost hold reads as a release");
            driver.Send("resume", new { name = "a" });
            Until(session, () => session.Players["p1"].Connected, "resumed");
            Equal(1, log.Count(x => x == "resumed:p1"), "one resumed event");
            Equal(1, log.Count(x => x == "join:p1"), "no second join for the same seat");
            Settle(session, 0.3);
            Equal(0, input.ConsumePresses(Button.South), "no phantom press after resume");
            Check(!input.IsDown(Button.South), "still neutral");
            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["0"] = 1 } });
            Until(session, () => input.IsDown(Button.South), "real press after resume");
            Equal(1, input.ConsumePresses(Button.South), "real press counts");
        });

        Run("the wait before a reconnect starts short again after a connection that worked", () =>
        {
            using var driver = Start(root, 49058, out var session, out var log, new HostOptions { RetryDelay = TimeSpan.FromMilliseconds(200) });
            using var owned = session;
            Until(session, () => session.IsReady, "ready");
            var clock = System.Diagnostics.Stopwatch.StartNew();
            for (int drop = 1; drop <= 4; drop++)
            {
                driver.Send("dropHost");
                Until(session, () => log.Count(x => x == "ready") == drop + 1, "back after drop " + drop);
            }
            Check(clock.ElapsedMilliseconds < 2600, $"four short waits, not 200 + 400 + 800 + 1600 ms: took {clock.ElapsedMilliseconds} ms");
        });

        Run("losing the host connection releases everything; recovered held state has no phantom press", () =>
        {
            var capture = Path.Combine(Environment.GetEnvironmentVariable("CONTROLLER_PLUS_DOTNET_CAPTURE_DIR") ?? Path.GetTempPath(), "host-frames.jsonl");
            using var driver = Start(root, 49054, out var session, out var log, new HostOptions { RetryDelay = TimeSpan.FromMilliseconds(100) }, capture);
            using var owned = session;
            Join(driver, session, "a", "p1");
            Join(driver, session, "b", "p2");
            driver.Send("input", new { name = "b", buttons = new Dictionary<string, int> { ["5"] = 1 } });
            var input = session.Players["p2"].Input;
            Until(session, () => input.IsDown(Button.RightShoulder), "b held");
            Equal(1, input.ConsumePresses(Button.RightShoulder), "one press before loss");
            driver.Send("dropHost");
            Until(session, () => log.Contains("disconnected"), "disconnected");
            Check(!session.IsReady, "not ready");
            Check(!input.IsDown(Button.RightShoulder), "neutral at once");
            Check(!session.Players["p2"].Connected, "seat offline locally");
            Equal(1, log.Count(x => x == "left:p2"), "left event for p2");
            Until(session, () => session.IsReady && session.Players["p2"].Connected, "reconnected");
            Equal(2, log.Count(x => x == "ready"), "ready twice");
            Check(input.IsDown(Button.RightShoulder), "held state restored from the host's replay");
            Equal(0, input.ConsumePresses(Button.RightShoulder), "restored hold is not a new press");
            Equal(1, log.Count(x => x == "join:p2"), "no extra join");
            driver.Send("input", new { name = "b" });
            Until(session, () => !input.IsDown(Button.RightShoulder), "release after recovery");
            Equal(1, input.ConsumeReleases(Button.RightShoulder) >= 1 ? 1 : 0, "release observed");
            driver.Send("input", new { name = "b", buttons = new Dictionary<string, int> { ["5"] = 1 } });
            Until(session, () => input.IsDown(Button.RightShoulder), "pressed again");
            Equal(1, input.ConsumePresses(Button.RightShoulder), "later real press counts");
        });

        Run("private view, public state, surface patch and feedback reach only the targeted phone", () =>
        {
            using var driver = Start(root, 49055, out var session, out _);
            using var owned = session;
            Join(driver, session, "a", "p1");
            Join(driver, session, "b", "p2");
            Check(session.Features.Contains("surface-patch") && session.Features.Contains("seat-lifecycle"), "features negotiated: " + string.Join(",", session.Features));
            var view = new JsonObject { ["kind"] = "gamepad", ["id"] = "round-1", ["title"] = "Your secret role: wolf" };
            Check(session.SetView("p1", view), "view queued");
            driver.WaitPhone("a", "view", 2);
            Equal("Your secret role: wolf", driver.Phone("a", "view").Last().GetProperty("view").GetProperty("title").GetString(), "p1 view");
            Check(driver.Phone("b", "view").All(v => v.GetProperty("view").GetProperty("title").GetString() != "Your secret role: wolf"), "p2 never sees p1's view");
            Check(session.Cue("p1", "ui.confirm", 0.5f, "req-1"), "cue queued");
            Check(session.Rumble("p1", 0.5f, 0.25f, 120, "req-2"), "rumble queued");
            driver.WaitPhone("a", "feedback", 2);
            var modes = driver.Phone("a", "feedback").Select(f => f.GetProperty("mode").GetString()).ToList();
            Check(modes.Contains("cue") && modes.Contains("rumble"), "modes: " + string.Join(",", modes));
            Equal(0, driver.Phone("b", "feedback").Count, "p2 got no feedback");
            Check(session.Publish(new JsonObject { ["round"] = 3 }), "public state queued");
            var surface = JsonNode.Parse("""{"kind":"surface","id":"s1","surface":{"v":1,"id":"round","root":{"type":"column","children":[{"type":"lcd","id":"score","title":"Score","text":"0"},{"type":"keys","keys":[{"id":"hit","label":"Hit","button":0}]}]}}}""")!;
            Check(session.SetView("p1", surface), "surface view queued");
            Check(session.PatchSurface("p1", JsonNode.Parse("""{"surface":"round","parts":{"score":{"text":"100"}}}""")!), "patch queued");
            driver.WaitPhone("a", "surface-patch");
            Equal("100", driver.Phone("a", "surface-patch").Last().GetProperty("parts").GetProperty("score").GetProperty("text").GetString(), "patched text");
            Equal(0, driver.Phone("b", "surface-patch").Count, "p2 got no patch");
        });

        Run("phone events, feedback results and view results arrive for the right seat", () =>
        {
            using var driver = Start(root, 49056, out var session, out _);
            using var owned = session;
            Join(driver, session, "a", "p1");
            PlayerEventArgs? vote = null; FeedbackResultArgs? result = null; ViewResultArgs? shown = null;
            session.PlayerEvent += e => vote = e;
            session.FeedbackResult += e => result = e;
            session.ViewResult += e => shown = e;
            driver.Send("event", new { name = "a", @event = "vote", payload = new { target = "p2" } });
            Until(session, () => vote != null, "vote");
            Equal("p1", vote!.PlayerId, "vote owner");
            Equal("p2", vote.Payload.GetProperty("target").GetString(), "vote payload");
            driver.Send("event", new { name = "a", @event = "feedback-result", payload = new { id = "req-9", status = "played" } });
            Until(session, () => result != null, "feedback result");
            Equal("req-9", result!.Id, "result id");
            driver.Send("viewResult", new { name = "a", viewId = "round-1", status = "shown" });
            Until(session, () => shown != null, "view result");
            Equal("shown", shown!.Status, "view status");
        });

        Run("Remove ends the seat and the invitation changes", () =>
        {
            using var driver = Start(root, 49057, out var session, out var log);
            using var owned = session;
            Join(driver, session, "a", "p1");
            string before = session.JoinUrl;
            Check(session.Remove("p1"), "remove queued");
            Until(session, () => log.Contains("removed:p1") && log.Contains("invitation"), "removed + invitation");
            Check(!session.Players.ContainsKey("p1"), "seat gone");
            Check(session.JoinUrl != before && session.JoinUrl.StartsWith("http://127.0.0.1:49057/join#"), "new join link");
            Check(log.IndexOf("left:p1") < log.IndexOf("removed:p1"), "left before removed");
        });

        Run("a wrong host token is refused, reported once, and never retried", () =>
        {
            using var driver = new NodeDriver(root, 49058);
            var bad = new HostCredentials(driver.Credentials.Endpoint.ToString(), driver.Credentials.Room, "wrong-token-placeholder");
            using var session = new HostSession(bad, new HostOptions { RetryDelay = TimeSpan.FromMilliseconds(50) });
            var errors = new List<HostError>();
            session.Error += errors.Add;
            session.Start();
            Until(session, () => errors.Count > 0, "error");
            Settle(session, 0.6);
            Equal("unauthorized", errors[0].Code, "code");
            Check(errors[0].Fatal, "fatal");
            Equal(1, errors.Count, "no retry storm");
            Check(!session.IsReady, "never ready");
            Check(!errors[0].Message.Contains("wrong-token-placeholder"), "token not echoed");
            Check(!bad.ToString().Contains("wrong-token-placeholder"), "token hidden in ToString");
        });
    }
}
