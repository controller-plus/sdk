using System.Collections.Concurrent;
using System.Diagnostics;
using System.Text.Json;
using System.Text.Json.Nodes;
using ControllerPlus;

namespace ControllerPlus.Tests;

/// <summary>A tiny test runner: tests are synchronous so Poll always runs on the main thread.</summary>
internal static class Harness
{
    public static string Root = "";
    public static readonly List<string> Skipped = new();
    public static int Passed, Failed;
    public static readonly List<string> Failures = new();

    public static void Run(string name, Action test)
    {
        var watch = Stopwatch.StartNew();
        try { test(); Passed++; Console.WriteLine($"PASS {name} ({watch.ElapsedMilliseconds} ms)"); }
        catch (Exception e)
        {
            Failed++;
            Failures.Add(name);
            Console.WriteLine($"FAIL {name}: {e.GetType().Name}: {e.Message}");
        }
    }

    public static void Check(bool condition, string what) { if (!condition) throw new Exception("Check failed: " + what); }
    public static void Equal<T>(T expected, T actual, string what) { if (!EqualityComparer<T>.Default.Equals(expected, actual)) throw new Exception($"{what}: expected {expected}, got {actual}"); }
    public static void Throws<TException>(Action action, string what) where TException : Exception
    {
        try { action(); } catch (TException) { return; }
        throw new Exception("Expected an exception: " + what);
    }

    /// <summary>Poll until the condition holds or time runs out.</summary>
    public static void Until(HostSession session, Func<bool> condition, string what, double seconds = 8)
    {
        var end = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < end)
        {
            session.Poll();
            if (condition()) return;
            Thread.Sleep(5);
        }
        throw new Exception("Timed out waiting for: " + what);
    }

    /// <summary>Poll for a fixed time (for "nothing else happens" checks).</summary>
    public static void Settle(HostSession session, double seconds)
    {
        var end = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < end) { session.Poll(); Thread.Sleep(5); }
    }
}

/// <summary>A real Node ControllerHost and simulated phones (the SDK's Session client), driven over stdin/stdout.</summary>
internal sealed class NodeDriver : IDisposable
{
    private readonly Process process;
    private readonly BlockingCollection<JsonElement> lines = new();
    private readonly List<JsonElement> phoneFrames = new();
    private readonly object gate = new();
    private int nextId;
    public HostCredentials Credentials { get; }
    public string CredentialsJson { get; }

    public NodeDriver(string repoRoot, int port, string? captureFile = null)
    {
        var info = new ProcessStartInfo("node") { RedirectStandardInput = true, RedirectStandardOutput = true, UseShellExecute = false };
        info.ArgumentList.Add(Path.Combine(repoRoot, "integrations", "dotnet", "tests", "node", "driver.mjs"));
        info.Environment["CONTROLLER_PLUS_DOTNET_TEST_PORT"] = port.ToString();
        if (captureFile != null) info.Environment["CONTROLLER_PLUS_CAPTURE_FILE"] = captureFile;
        process = Process.Start(info)!;
        var reader = new Thread(() =>
        {
            string? line;
            while ((line = process.StandardOutput.ReadLine()) != null)
            {
                var doc = JsonDocument.Parse(line).RootElement.Clone();
                if (doc.TryGetProperty("phone", out _)) lock (gate) phoneFrames.Add(doc); else lines.Add(doc);
            }
            lines.CompleteAdding();
        }) { IsBackground = true };
        reader.Start();
        var first = Next();
        Check(first.TryGetProperty("ready", out _), "driver ready");
        CredentialsJson = first.GetProperty("credentials").GetRawText();
        Credentials = HostCredentials.FromJson(CredentialsJson);
    }

    private static void Check(bool c, string w) => Harness.Check(c, w);

    private JsonElement Next()
    {
        if (!lines.TryTake(out var item, TimeSpan.FromSeconds(10))) throw new Exception("The Node driver did not answer.");
        return item;
    }

    public JsonElement Send(string cmd, object? args = null)
    {
        int id = ++nextId;
        var node = JsonSerializer.SerializeToNode(args ?? new { })!.AsObject();
        node["id"] = id;
        node["cmd"] = cmd;
        process.StandardInput.WriteLine(node.ToJsonString());
        process.StandardInput.Flush();
        while (true)
        {
            var reply = Next();
            if (reply.TryGetProperty("ack", out var ack) && ack.GetInt32() == id)
            {
                if (reply.TryGetProperty("error", out var err)) throw new Exception("Driver error: " + err.GetString());
                return reply;
            }
        }
    }

    /// <summary>Frames the simulated phones received (type: welcome, view, feedback, ...).</summary>
    public List<JsonElement> Phone(string name, string type)
    {
        lock (gate)
            return phoneFrames.Where(f => f.GetProperty("phone").GetString() == name && f.GetProperty("type").GetString() == type).Select(f => f.GetProperty("frame")).ToList();
    }

    public void WaitPhone(string name, string type, int count = 1, double seconds = 5)
    {
        var end = DateTime.UtcNow.AddSeconds(seconds);
        while (DateTime.UtcNow < end) { if (Phone(name, type).Count >= count) return; Thread.Sleep(10); }
        throw new Exception($"Phone {name} never received {count} x {type}.");
    }

    public void Dispose()
    {
        try { if (!process.HasExited) { process.StandardInput.WriteLine("{\"id\":9999,\"cmd\":\"quit\"}"); process.StandardInput.Flush(); } } catch (IOException) { }
        if (!process.WaitForExit(5000)) { process.Kill(); process.WaitForExit(); }
        process.Dispose();
    }
}
