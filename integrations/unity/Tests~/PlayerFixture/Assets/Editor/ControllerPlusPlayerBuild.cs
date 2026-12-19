#if UNITY_EDITOR
using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.PackageManager.UI;
using UnityEngine;

// Batchmode entry points for scripts/unity-player-acceptance.mjs. Not shipped to developers.
// ImportSamples: imports both samples of plus.controller.input through Package Manager's own sample API.
// Build: builds the imported Phone Dots scene as a standalone player (CONTROLLER_PLUS_PLAYER_TARGET = mac | win | linux).
public static class ControllerPlusPlayerBuild
{
    private const string Package = "plus.controller.input";

    public static void ImportSamples()
    {
        var samples = Sample.FindByPackage(Package, null).ToList();
        Debug.Log("[player-build] samples found: " + string.Join(", ", samples.Select(s => s.displayName)));
        foreach (var sample in samples)
            Debug.Log("[player-build] import " + sample.displayName + " -> " + (sample.Import(Sample.ImportOptions.OverridePreviousImports) ? "ok" : "failed"));
        AssetDatabase.Refresh();
        if (samples.Count != 2) EditorApplication.Exit(3);
    }

    // The Editor defaults to the host architecture (arm64 on Apple silicon). Ask for x64 through the module's own setting, by
    // reflection because that assembly exists only when the Windows module is installed. Fails the build if it cannot be set.
    private static void RequireX64()
    {
        foreach (var assembly in AppDomain.CurrentDomain.GetAssemblies())
        {
            var type = assembly.GetType("UnityEditor.WindowsStandalone.UserBuildSettings");
            var property = type?.GetProperty("architecture");
            if (property == null) continue;
            property.SetValue(null, Enum.Parse(property.PropertyType, "x64"));
            Debug.Log("[player-build] Windows architecture set to " + property.GetValue(null));
            return;
        }
        Debug.LogError("[player-build] the Windows architecture setting was not found"); EditorApplication.Exit(2);
    }

    public static void Build()
    {
        string target = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_PLAYER_TARGET");
        string output = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_PLAYER_OUT");
        string scene = Directory.GetFiles("Assets/Samples", "PhoneDotsScene.unity", SearchOption.AllDirectories).FirstOrDefault();
        if (string.IsNullOrEmpty(output) || scene == null) { Debug.LogError("[player-build] need CONTROLLER_PLUS_PLAYER_OUT and the imported Phone Dots scene"); EditorApplication.Exit(2); return; }
        BuildTarget buildTarget; BuildTargetGroup group = BuildTargetGroup.Standalone;
        switch (target)
        {
            case "mac": buildTarget = BuildTarget.StandaloneOSX; break;
            case "win": buildTarget = BuildTarget.StandaloneWindows64; break;
            case "linux": buildTarget = BuildTarget.StandaloneLinux64; break;
            default: Debug.LogError("[player-build] unknown target " + target); EditorApplication.Exit(2); return;
        }
        // Local cleartext only in this disposable project: the QA relay is http on 127.0.0.1.
        PlayerSettings.insecureHttpOption = InsecureHttpOption.AlwaysAllowed;
        PlayerSettings.defaultScreenWidth = 960; PlayerSettings.defaultScreenHeight = 540;
        PlayerSettings.fullScreenMode = FullScreenMode.Windowed;
        PlayerSettings.runInBackground = true;
        PlayerSettings.productName = "ControllerPlusPlayerQA";
        PlayerSettings.SetScriptingBackend(NamedBuildTarget.Standalone, ScriptingImplementation.Mono2x);
        if (target == "win") RequireX64();
        var options = new BuildPlayerOptions { scenes = new[] { scene }, locationPathName = output, target = buildTarget, targetGroup = group, options = BuildOptions.None };
        var report = BuildPipeline.BuildPlayer(options);
        Debug.Log("[player-build] " + target + " result " + report.summary.result + ", errors " + report.summary.totalErrors + ", size " + report.summary.totalSize + ", output " + report.summary.outputPath);
        EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
    }
}
#endif
