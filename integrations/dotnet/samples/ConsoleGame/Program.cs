using System.Text.Json.Nodes;
using ControllerPlus;

// A small game loop with no engine: phones move a marker, South jumps, East fires.
//   CONTROLLER_PLUS_SESSION_FILE=/path/to/session.json dotnet run --project samples/ConsoleGame [--seconds 30]
// The file holds ControllerHost.credentials(). The host token is read from it and never printed.
string? file = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SESSION_FILE");
if (string.IsNullOrEmpty(file) || !File.Exists(file))
{
    Console.Error.WriteLine("Set CONTROLLER_PLUS_SESSION_FILE to the JSON file your ControllerHost wrote (credentials()).");
    return 2;
}
int seconds = args.Length == 2 && args[0] == "--seconds" ? int.Parse(args[1]) : 0;

using var session = new HostSession(HostCredentials.FromJson(File.ReadAllText(file)));
var actions = new ActionMap().Bind("jump", Button.South).Bind("fire", Button.East, Button.RightTrigger);
var positions = new Dictionary<string, System.Numerics.Vector2>();
void Gamepad(string id, string text) => session.SetView(id, new JsonObject { ["kind"] = "gamepad", ["title"] = "Console arena", ["hint"] = text });

session.Ready += () =>
{
    Console.WriteLine("ready: scan this code with the phone camera or the Controller+ app");
    Console.WriteLine(QrCode.Encode(session.JoinUrl).ToText());
    foreach (var p in session.Players.Values.Where(p => p.Connected)) Gamepad(p.Id, "Welcome back");
};
session.Disconnected += () => Console.WriteLine("host connection lost; every phone reads neutral until it returns");
session.PlayerJoined += p => { positions[p.Id] = default; Console.WriteLine($"join {p.Id} {p.Name}"); Gamepad(p.Id, "Stick moves, A jumps, B fires"); };
session.PlayerLeft += p => Console.WriteLine($"left {p.Id}");
// A game that was restarted hears this first of a phone that was away, without PlayerJoined.
session.PlayerResumed += p => { positions.TryAdd(p.Id, default); Console.WriteLine($"resumed {p.Id}"); Gamepad(p.Id, "Welcome back"); };
session.PlayerRemoved += p => { positions.Remove(p.Id); Console.WriteLine($"removed {p.Id}"); };
session.InvitationChanged += url => Console.WriteLine("invitation changed; show the new QR:\n" + QrCode.Encode(url).ToText());
session.Error += e => Console.WriteLine($"error {e.Code}{(e.Fatal ? " (fatal)" : "")}: {e.Message}");
session.PlayerEvent += e => Console.WriteLine($"event {e.PlayerId} {e.Event}");

using var quit = new CancellationTokenSource(seconds > 0 ? TimeSpan.FromSeconds(seconds) : Timeout.InfiniteTimeSpan);
Console.CancelKeyPress += (_, e) => { e.Cancel = true; quit.Cancel(); };
session.Start();

const float dt = 1f / 60f;
while (!quit.IsCancellationRequested)
{
    session.Poll(); // all game-facing reads happen on this thread
    foreach (var player in session.Players.Values)
    {
        if (!player.Connected) continue;
        positions[player.Id] += player.Input.Movement(0.15f) * 200f * dt;
        for (int i = actions.ConsumePresses(player.Input, "jump"); i > 0; i--) Console.WriteLine($"{player.Id} jump");
        for (int i = actions.ConsumePresses(player.Input, "fire"); i > 0; i--)
        {
            Console.WriteLine($"{player.Id} fire");
            session.Rumble(player.Id, 0.4f, 0.2f, 100, requestId: "fire-" + player.Id);
        }
    }
    quit.Token.WaitHandle.WaitOne(TimeSpan.FromSeconds(dt));
}
Console.WriteLine("closing");
return 0;
