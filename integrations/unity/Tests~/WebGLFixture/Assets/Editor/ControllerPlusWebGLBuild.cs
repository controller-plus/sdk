#if UNITY_EDITOR
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry point used by scripts/unity-webgl-smoke.mjs. Builds a WebGL player from the Phone Dots
// sample plus a small connector and reporter, with Unity's default settings (no stripping changes).
// The output folder comes from CONTROLLER_PLUS_WEBGL_OUT. Nothing here ships in a game.
public static class ControllerPlusWebGLBuild
{
    public static void Build()
    {
        string output = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_WEBGL_OUT");
        if (string.IsNullOrEmpty(output)) { Debug.LogError("Set CONTROLLER_PLUS_WEBGL_OUT."); EditorApplication.Exit(2); return; }
        Directory.CreateDirectory("Assets/Scenes");
        Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var dots = new GameObject("PhoneDots");
        dots.AddComponent<PhoneDots>(); // RequireComponent adds ControllerPlusInput
        dots.AddComponent<WebGLSmokeConnect>();
        new GameObject("SmokeReporter").AddComponent<WebGLSmokeReporter>();
        EditorSceneManager.SaveScene(scene, "Assets/Scenes/WebGLSmoke.unity");
        PlayerSettings.productName = "ControllerPlusWebGLSmoke";
        // A plain static file server can serve the build: no Brotli/Gzip files.
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        PlayerSettings.WebGL.decompressionFallback = false;
        PlayerSettings.runInBackground = true;
        // CONTROLLER_PLUS_WEBGL_STRIPPING = minimal | low | medium | high. Unset keeps Unity's default.
        string stripping = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_WEBGL_STRIPPING");
        if (!string.IsNullOrEmpty(stripping))
            PlayerSettings.SetManagedStrippingLevel(UnityEditor.Build.NamedBuildTarget.WebGL, (ManagedStrippingLevel)Enum.Parse(typeof(ManagedStrippingLevel), stripping, true));
        Debug.Log("WEBGL MANAGED STRIPPING: " + PlayerSettings.GetManagedStrippingLevel(UnityEditor.Build.NamedBuildTarget.WebGL));
        PlayerSettings.SetStackTraceLogType(LogType.Log, StackTraceLogType.None);
        BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
        {
            scenes = new[] { "Assets/Scenes/WebGLSmoke.unity" }, locationPathName = output,
            target = BuildTarget.WebGL, targetGroup = BuildTargetGroup.WebGL, options = BuildOptions.None,
        });
        Debug.Log("WEBGL BUILD RESULT: " + report.summary.result + ", errors " + report.summary.totalErrors + ", warnings " + report.summary.totalWarnings);
        EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
    }
}
#endif
