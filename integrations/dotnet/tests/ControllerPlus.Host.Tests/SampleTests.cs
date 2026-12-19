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
            string sessionFile = Path.Combine(Path.GetTempPath(), "cp-dotnet-session-" + Environment.ProcessId + ".json");
            File.WriteAllText(sessionFile, driver.CredentialsJson);
            if (!OperatingSystem.IsWindows()) File.SetUnixFileMode(sessionFile, UnixFileMode.UserRead | UnixFileMode.UserWrite);
            var lines = new List<string>();
            var info = new ProcessStartInfo(Environment.GetEnvironmentVariable("DOTNET_HOST_PATH") ?? "dotnet") { RedirectStandardOutput = true, UseShellExecute = false };
            info.ArgumentList.Add("exec"); info.ArgumentList.Add(dll); info.ArgumentList.Add("--seconds"); info.ArgumentList.Add("25");
            info.Environment["CONTROLLER_PLUS_SESSION_FILE"] = sessionFile;
            using var sample = Process.Start(info)!;
            var reader = new Thread(() => { string? l; while ((l = sample.StandardOutput.ReadLine()) != null) lock (lines) lines.Add(l); }) { IsBackground = true };
            reader.Start();
            try
            {
                bool Saw(string text) { lock (lines) return lines.Any(l => l.StartsWith(text)); }
                void Wait(string text) { var end = DateTime.UtcNow.AddSeconds(10); while (!Saw(text)) { if (DateTime.UtcNow > end) throw new Exception("The sample never printed: " + text + "\n" + string.Join("\n", lines)); Thread.Sleep(20); } }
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
            }
            finally
            {
                if (!sample.HasExited) { sample.Kill(); sample.WaitForExit(); }
                File.Delete(sessionFile);
            }
        });
    }
}
