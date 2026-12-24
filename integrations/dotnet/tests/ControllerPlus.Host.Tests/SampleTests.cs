using System.Diagnostics;
using ControllerPlus;
using static ControllerPlus.Tests.Harness;

namespace ControllerPlus.Tests;

/// <summary>Runs the console sample as a separate process against the real Node host and simulated phones.</summary>
internal static class SampleTests
{
    public static void All()
    {
        string? dll = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SAMPLE_DLL");
        if (string.IsNullOrEmpty(dll) || !File.Exists(dll))
        {
            Skipped.Add("console sample end-to-end (set CONTROLLER_PLUS_SAMPLE_DLL to the built ConsoleGame.dll)");
            Console.WriteLine("SKIP console sample end-to-end: CONTROLLER_PLUS_SAMPLE_DLL not set");
            return;
        }
        Run("console sample: actions route to the right phone, QR printed, leave and resume reported", () =>
        {
            using var driver = new NodeDriver(Root, 49059);
            using var sample = new Sample(dll, driver.CredentialsJson, 25);
            var lines = sample.Lines;
            void Wait(string text) => sample.Wait(text);
            Wait("ready");
            var qrEnd = DateTime.UtcNow.AddSeconds(5);
            while (DateTime.UtcNow < qrEnd) { lock (lines) if (lines.Count(l => l.Contains('█') || l.Contains('▀') || l.Contains('▄')) > 15) break; Thread.Sleep(20); }
            lock (lines) Check(lines.Count(l => l.Contains('█') || l.Contains('▀') || l.Contains('▄')) > 15, "QR printed");
            lock (lines) Check(!lines.Any(l => l.Contains("token=") || l.Contains(driver.Credentials.Room + "&")), "no join link or token in the output");
            driver.Send("phone", new { name = "a", displayName = "Ada" });
            driver.Send("phone", new { name = "b", displayName = "Bo" });
            Wait("join p1"); Wait("join p2");
            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["0"] = 1 } });
            driver.Send("input", new { name = "a" });
            Wait("p1 jump");
            driver.Send("input", new { name = "b", buttons = new Dictionary<string, int> { ["7"] = 1 } }); // right trigger is also "fire"
            driver.Send("input", new { name = "b" });
            Wait("p2 fire");
            driver.WaitPhone("b", "feedback");
            Equal(0, driver.Phone("a", "feedback").Count, "a got no rumble for b's action");
            lock (lines) { Equal(1, lines.Count(l => l == "p1 jump"), "one jump"); Check(!lines.Contains("p1 fire") && !lines.Contains("p2 jump"), "actions not mixed"); }
            driver.Send("lose", new { name = "a" });
            Wait("left p1");
            driver.Send("resume", new { name = "a" });
            Wait("resumed p1");
            Thread.Sleep(300);
            lock (lines) Equal(1, lines.Count(l => l == "p1 jump"), "no jump replayed after resume");
        });

        Run("console sample: a phone that was away when the game started plays when it comes back", () =>
        {
            using var driver = new NodeDriver(Root, 49059);
            driver.Send("phone", new { name = "a", displayName = "Ada" });
            driver.WaitPhone("a", "welcome");
            driver.Send("lose", new { name = "a" });
            using var sample = new Sample(dll, driver.CredentialsJson, 20);
            sample.Wait("ready");
            driver.Send("resume", new { name = "a" });
            sample.Wait("resumed p1");
            driver.Send("input", new { name = "a", buttons = new Dictionary<string, int> { ["0"] = 1 } });
            driver.Send("input", new { name = "a" });
            sample.Wait("p1 jump");
        });
    }

    /// <summary>The sample in its own process, and what it printed.</summary>
    private sealed class Sample : IDisposable
    {
        private readonly Process process;
        private readonly string sessionFile = Path.Combine(Path.GetTempPath(), "cp-dotnet-session-" + Environment.ProcessId + ".json");
        public readonly List<string> Lines = new();

        public Sample(string dll, string credentials, int seconds)
        {
            File.WriteAllText(sessionFile, credentials);
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(sessionFile, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            var info = new ProcessStartInfo(Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet") { RedirectStandardOutput = true, UseShellExecute = false };
            foreach (var argument in new[] { "exec", dll, "--seconds", seconds.ToString() }) info.ArgumentList.Add(argument);
            info.Environment["CONTROLLER_PLUS_SESSION_FILE"] = sessionFile;
            process = Process.Start(info)!;
            new Thread(() => { string? l; while ((l = process.StandardOutput.ReadLine()) != null) lock (Lines) Lines.Add(l); }) { IsBackground = true }.Start();
        }

        public void Wait(string text)
        {
            var end = DateTime.UtcNow.AddSeconds(10);
            while (true)
            {
                lock (Lines)
                {
                    if (Lines.Any(l => l.StartsWith(text))) return;
                    if (DateTime.UtcNow > end) throw new Exception("The sample never printed: " + text + "\n" + string.Join("\n", Lines));
                }
                Thread.Sleep(20);
            }
        }

        public void Dispose()
        {
            if (!process.HasExited) { process.Kill(); process.WaitForExit(); }
            process.Dispose();
            File.Delete(sessionFile);
        }
    }
}
