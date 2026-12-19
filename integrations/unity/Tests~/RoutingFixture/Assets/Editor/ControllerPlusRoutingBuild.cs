#if UNITY_EDITOR
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry point used by scripts/unity-webgl-routing-smoke.mjs. Builds a WebGL player with the routing reporter.
// CONTROLLER_PLUS_WEBGL_OUT is the output folder; CONTROLLER_PLUS_WEBGL_STRIPPING sets the managed stripping level (minimal|low|medium|high).
public static class ControllerPlusRoutingBuild
{
    public static void Build()
    {
        string output = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_WEBGL_OUT");
        if (string.IsNullOrEmpty(output)) { Debug.LogError("Set CONTROLLER_PLUS_WEBGL_OUT."); EditorApplication.Exit(2); return; }
        Directory.CreateDirectory("Assets/Scenes");
        Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        new GameObject("RoutingReporter").AddComponent<RoutingReporter>();
        EditorSceneManager.SaveScene(scene, "Assets/Scenes/Routing.unity");
        PlayerSettings.productName = "ControllerPlusWebGLRouting";
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        PlayerSettings.WebGL.decompressionFallback = false;
        PlayerSettings.runInBackground = true;
        string stripping = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_WEBGL_STRIPPING");
        if (!string.IsNullOrEmpty(stripping))
            PlayerSettings.SetManagedStrippingLevel(UnityEditor.Build.NamedBuildTarget.WebGL, (ManagedStrippingLevel)Enum.Parse(typeof(ManagedStrippingLevel), stripping, true));
        Debug.Log("WEBGL MANAGED STRIPPING: " + PlayerSettings.GetManagedStrippingLevel(UnityEditor.Build.NamedBuildTarget.WebGL));
        PlayerSettings.SetStackTraceLogType(LogType.Log, StackTraceLogType.None);
        BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
        {
            scenes = new[] { "Assets/Scenes/Routing.unity" }, locationPathName = output,
            target = BuildTarget.WebGL, targetGroup = BuildTargetGroup.WebGL, options = BuildOptions.None,
        });
        Debug.Log("WEBGL BUILD RESULT: " + report.summary.result + ", errors " + report.summary.totalErrors + ", warnings " + report.summary.totalWarnings);
        EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
    }
}
#endif
