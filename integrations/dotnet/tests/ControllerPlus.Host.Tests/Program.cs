using ControllerPlus.Tests;

string root = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SDK_ROOT") ?? FindRoot();
Harness.Root = root;
Console.WriteLine("SDK root found: " + File.Exists(Path.Combine(root, "adapters", "node-host.mjs")));
CommandTests.All();
FakeHostTests.All();
RealHostTests.All(root);
SampleTests.All();
Console.WriteLine($"\n{Harness.Passed} passed, {Harness.Failed} failed, {Harness.Skipped.Count} skipped" + (Harness.Failed > 0 ? ": " + string.Join(", ", Harness.Failures) : ""));
return Harness.Failed == 0 ? 0 : 1;

static string FindRoot()
{
    foreach (var start in new[] { Directory.GetCurrentDirectory(), AppContext.BaseDirectory })
    for (var dir = new DirectoryInfo(start); dir != null; dir = dir.Parent)
        if (File.Exists(Path.Combine(dir.FullName, "adapters", "node-host.mjs"))) return dir.FullName;
    throw new InvalidOperationException("Set CONTROLLER_PLUS_SDK_ROOT to the SDK checkout.");
}
