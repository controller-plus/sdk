using System.Net;
using System.Net.WebSockets;
using System.Text;
using ControllerPlus;
using Microsoft.Xna.Framework;
using Microsoft.Xna.Framework.Input;
using static ControllerPlus.Tests.Harness;

namespace ControllerPlus.Tests;

/// <summary>A scripted local WebSocket server. Synthetic: used only for hostile or malformed host traffic a real host never sends.</summary>
internal sealed class FakeHost : IDisposable
{
    private readonly HttpListener listener = new();
    public int Port { get; }
    public int Connections;
    public readonly List<string> Received = new();
    public Func<WebSocket, int, Task>? Script;

    public FakeHost(int port)
    {
        Port = port;
        listener.Prefixes.Add($"http://127.0.0.1:{port}/");
        listener.Start();
        _ = Task.Run(Accept);
    }

    private async Task Accept()
    {
        while (listener.IsListening)
        {
            HttpListenerContext context;
            try { context = await listener.GetContextAsync(); } catch (Exception) { return; }
            _ = Task.Run(async () =>
            {
                var ws = (await context.AcceptWebSocketAsync(null)).WebSocket;
                int n = Interlocked.Increment(ref Connections);
                try
                {
                    var buffer = new byte[16384];
                    var hello = await ws.ReceiveAsync(buffer, CancellationToken.None);
                    lock (Received) Received.Add(Encoding.UTF8.GetString(buffer, 0, hello.Count));
                    await Script!(ws, n);
                }
                catch (Exception) { }
                finally { ws.Abort(); }
            });
        }
    }

    public static Task Send(WebSocket ws, string json) => ws.SendAsync(Encoding.UTF8.GetBytes(json), WebSocketMessageType.Text, true, CancellationToken.None);
    public static string Welcome => "{\"v\":1,\"type\":\"welcome\",\"role\":\"host\",\"room\":\"R\",\"features\":[\"seat-lifecycle\",\"surface-patch\",\"unknown-feature\"]}";
    public static string State(params (string Id, bool Connected)[] players) =>
        "{\"v\":1,\"type\":\"state\",\"room\":{\"id\":\"R\",\"name\":\"G\",\"players\":[" + string.Join(",", players.Select(p => $"{{\"id\":\"{p.Id}\",\"name\":\"N{p.Id}\",\"connected\":{(p.Connected ? "true" : "false")}}}")) + "]},\"game\":{},\"tier\":\"developer\"}";
    public static string Input(string id, int button, bool recovered = false, double axis = 0) =>
        $"{{\"v\":1,\"type\":\"device-input\",\"playerId\":\"{id}\",\"name\":\"N{id}\",\"input\":{{\"axes\":[{axis.ToString(System.Globalization.CultureInfo.InvariantCulture)},0,0,0],\"buttons\":[{string.Join(",", Enumerable.Range(0, 16).Select(i => i == button ? "1" : "0"))}]}}{(recovered ? ",\"recovered\":true" : "")}}}";

    public void Dispose() { listener.Stop(); listener.Close(); }
}

internal static class FakeHostTests
{
    private static HostSession Open(FakeHost host, HostOptions? options = null, List<string>? log = null)
    {
        var session = new HostSession(new HostCredentials($"ws://127.0.0.1:{host.Port}/ws", "R", "placeholder-token"), options ?? new HostOptions { RetryDelay = TimeSpan.FromMilliseconds(50) });
        if (log != null)
        {
            session.Error += e => log.Add("error:" + e.Code + (e.Fatal ? ":fatal" : ""));
            session.Ready += () => log.Add("ready");
            session.Disconnected += () => log.Add("disconnected");
            session.PlayerJoined += p => log.Add("join:" + p.Id);
            session.PlayerLeft += p => log.Add("left:" + p.Id);
            session.PlayerResumed += p => log.Add("resumed:" + p.Id);
        }
        session.Start();
        return session;
    }

    public static void All()
    {
        Run("hello carries the room, host role and only features we implement; token only in the hello", () =>
        {
            using var host = new FakeHost(49050) { Script = async (ws, _) => { await FakeHost.Send(ws, FakeHost.Welcome); await FakeHost.Send(ws, FakeHost.State()); await Task.Delay(500); } };
            var log = new List<string>();
            using var session = Open(host, log: log);
            Until(session, () => session.IsReady, "ready");
            var hello = host.Received[0];
            Check(hello.Contains("\"role\":\"host\"") && hello.Contains("\"room\":\"R\"") && hello.Contains("placeholder-token"), "hello fields: " + hello.Replace("placeholder-token", "<token>"));
            Check(session.Features.SetEquals(new[] { "seat-lifecycle", "surface-patch" }), "unknown feature not accepted");
        });

        Run("MonoGame and FNA: a phone that was away when the game started gets a gamepad when it comes back", () =>
        {
            using var host = new FakeHost(49050) { Script = async (ws, _) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, FakeHost.State(("p1", false), ("p2", true)));
                await FakeHost.Send(ws, FakeHost.State(("p1", true), ("p2", true)));
                await FakeHost.Send(ws, FakeHost.Input("p1", 0));
                await FakeHost.Send(ws, FakeHost.State(("p1", false), ("p2", true)));
                await FakeHost.Send(ws, FakeHost.State(("p1", true), ("p2", true)));
                await FakeHost.Send(ws, FakeHost.Input("p1", 0));
                await Task.Delay(1500);
            } };
            using var session = new HostSession(new HostCredentials("ws://127.0.0.1:49050/ws", "R", "placeholder-token"), new HostOptions { RetryDelay = TimeSpan.FromMilliseconds(50) });
            var slots = new Xna.PhoneGamePadSlots(session);
            int back = 0;
            session.PlayerResumed += _ => back++;
            session.Start();
            Until(session, () => back == 2 && session.Players["p1"].Input.IsDown(Button.South), "the phone came back twice");
            Equal("p2", slots.PlayerId(PlayerIndex.One), "the phone that was there has the first slot");
            Equal("p1", slots.PlayerId(PlayerIndex.Two), "the other one has the next, also after a second return");
            Equal(null, slots.PlayerId(PlayerIndex.Three), "one slot for each phone");
            var pad = slots.GetState(PlayerIndex.Two);
            Check(pad.IsConnected && pad.Buttons.A == ButtonState.Pressed, "its button arrives");
        });

        Run("a frame before the welcome ends the connection as a fatal protocol error", () =>
        {
            using var host = new FakeHost(49051) { Script = async (ws, _) => { await FakeHost.Send(ws, FakeHost.State()); await Task.Delay(300); } };
            var log = new List<string>();
            using var session = Open(host, log: log);
            Until(session, () => log.Any(x => x.StartsWith("error:protocol_error")), "protocol error");
            Settle(session, 0.4);
            Equal(1, host.Connections, "no reconnect after a protocol error");
            Check(!session.IsReady, "never ready");
        });

        Run("an oversize frame is refused (limit 262,144 bytes) without being buffered unbounded", () =>
        {
            using var host = new FakeHost(49052) { Script = async (ws, _) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, "{\"v\":1,\"type\":\"state\",\"pad\":\"" + new string('x', 300000) + "\"}");
                await Task.Delay(300);
            } };
            var log = new List<string>();
            using var session = Open(host, log: log);
            Until(session, () => log.Any(x => x.StartsWith("error:protocol_error")), "protocol error");
            Check(!session.IsReady, "not ready");
        });

        Run("input outside the protocol range is ignored and reported; valid input still works", () =>
        {
            using var host = new FakeHost(49053) { Script = async (ws, _) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, FakeHost.State(("p1", true)));
                await FakeHost.Send(ws, FakeHost.Input("p1", 0, axis: 7));
                await FakeHost.Send(ws, FakeHost.Input("p1", 1));
                await Task.Delay(1500);
            } };
            var log = new List<string>();
            using var session = Open(host, log: log);
            Until(session, () => session.IsReady && session.Players.ContainsKey("p1") && session.Players["p1"].Input.IsDown(Button.East), "valid input");
            Check(log.Contains("error:invalid_input"), "reported");
            Check(!session.Players["p1"].Input.IsDown(Button.South), "bad frame ignored");
        });

        Run("a game that loads a level keeps its phones, and presses older than a second are not counted", () =>
        {
            using var host = new FakeHost(49054) { Script = async (ws, _) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, FakeHost.State(("p1", true)));
                for (int i = 0; i < 2000; i++) await FakeHost.Send(ws, FakeHost.Input("p1", i % 2));
                await Task.Delay(1500);
                await FakeHost.Send(ws, FakeHost.State(("p1", true), ("p2", true)));
                await FakeHost.Send(ws, FakeHost.Input("p1", 5));
                await Task.Delay(2000);
            } };
            var log = new List<string>();
            using var session = Open(host, log: log);
            Thread.Sleep(1800); // the game loads: no Poll
            Until(session, () => session.Players.ContainsKey("p2") && session.Players["p1"].Input.IsDown(Button.RightShoulder), "the newest state after the load");
            Check(!log.Contains("disconnected") && !log.Contains("left:p1") && !log.Contains("error:queue_overflow") && host.Connections == 1, "the phone stayed: " + string.Join(" ", log));
            var pad = session.Players["p1"].Input;
            Check(!pad.IsDown(Button.South) && !pad.IsDown(Button.East), "nothing old is held");
            Equal(0, pad.ConsumePresses(Button.South) + pad.ConsumePresses(Button.East), "presses from the loading screen");
            Equal(1, pad.ConsumePresses(Button.RightShoulder), "the press after the load");
        });

        Run("over 4 MB of waiting frames reconnects instead of growing", () =>
        {
            string large = "{\"v\":1,\"type\":\"later\",\"pad\":\"" + new string('x', 200000) + "\"}";
            using var host = new FakeHost(49059) { Script = async (ws, n) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, FakeHost.State(("p1", true)));
                if (n == 1) { await FakeHost.Send(ws, FakeHost.Input("p1", 0)); for (int i = 0; i < 30; i++) await FakeHost.Send(ws, large); }
                await Task.Delay(2000);
            } };
            var log = new List<string>();
            using var session = Open(host, log: log);
            Thread.Sleep(1200); // the game "hitches": no Poll
            Until(session, () => log.Contains("error:queue_overflow") && log.Count(x => x == "ready") >= 1 && host.Connections >= 2, "overflow then reconnect", 10);
            Until(session, () => session.IsReady && session.Players["p1"].Connected, "ready again");
            Check(!session.Players["p1"].Input.IsDown(Button.South) && !session.Players["p1"].Input.IsDown(Button.East), "no stale input after overflow");
        });

        Run("a held button that stops refreshing is released after StaleAfter", () =>
        {
            using var host = new FakeHost(49055) { Script = async (ws, _) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, FakeHost.State(("p1", true)));
                await FakeHost.Send(ws, FakeHost.Input("p1", 0));
                await Task.Delay(3000);
            } };
            using var session = Open(host, new HostOptions { StaleAfter = TimeSpan.FromMilliseconds(400) });
            Until(session, () => session.Players.TryGetValue("p1", out var p) && p.Input.IsDown(Button.South), "down");
            var input = session.Players["p1"].Input;
            Until(session, () => !input.IsDown(Button.South), "stale release", 3);
            Equal(1, input.ConsumeReleases(Button.South), "release counted");
        });

        Run("recovered:true restores a held button without a press; replay before the roster too", () =>
        {
            using var host = new FakeHost(49056) { Script = async (ws, _) =>
            {
                await FakeHost.Send(ws, FakeHost.Welcome);
                await FakeHost.Send(ws, FakeHost.Input("p1", 0)); // replayed hold, before any roster
                await FakeHost.Send(ws, FakeHost.State(("p1", true), ("p2", true)));
                await FakeHost.Send(ws, FakeHost.Input("p2", 1, recovered: true));
                await Task.Delay(1500);
            } };
            using var session = Open(host);
            Until(session, () => session.IsReady && session.Players.Count == 2 && session.Players["p2"].Input.IsDown(Button.East), "both held");
            Check(session.Players["p1"].Input.IsDown(Button.South), "replayed hold restored");
            Equal(0, session.Players["p1"].Input.ConsumePresses(Button.South), "no phantom press from the replay");
            Equal(0, session.Players["p2"].Input.ConsumePresses(Button.East), "no phantom press from recovered");
        });

        Run("Poll refuses a second thread; commands are refused while not ready", () =>
        {
            using var host = new FakeHost(49057) { Script = async (ws, _) => { await Task.Delay(1000); } };
            using var session = Open(host);
            session.Poll();
            Exception? caught = null;
            var t = new Thread(() => { try { session.Poll(); } catch (Exception e) { caught = e; } });
            t.Start(); t.Join();
            Check(caught is InvalidOperationException, "other thread rejected");
            Check(!session.Cue("p1", "ui.confirm"), "cue refused before ready");
        });
    }
}
