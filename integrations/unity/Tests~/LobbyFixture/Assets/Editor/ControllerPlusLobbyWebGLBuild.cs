#if UNITY_EDITOR
using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry point used by scripts/unity-lobby-webgl-smoke.mjs: a WebGL player with the lobby demo. Output folder: CONTROLLER_PLUS_WEBGL_OUT.
public static class ControllerPlusLobbyWebGLBuild
{
    public static void Build()
    {
        string output = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_WEBGL_OUT");
        if (string.IsNullOrEmpty(output)) { Debug.LogError("Set CONTROLLER_PLUS_WEBGL_OUT."); EditorApplication.Exit(2); return; }
        Directory.CreateDirectory("Assets/Scenes");
        Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        new GameObject("LobbyDemo").AddComponent<LobbyWebGLDemo>();
        EditorSceneManager.SaveScene(scene, "Assets/Scenes/LobbyWebGL.unity");
        PlayerSettings.productName = "ControllerPlusLobbyWebGL";
        PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
        PlayerSettings.WebGL.decompressionFallback = false;
        PlayerSettings.runInBackground = true;
        PlayerSettings.SetStackTraceLogType(LogType.Log, StackTraceLogType.None);
        string stripping = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_WEBGL_STRIPPING");
        if (!string.IsNullOrEmpty(stripping))
            PlayerSettings.SetManagedStrippingLevel(UnityEditor.Build.NamedBuildTarget.WebGL, (ManagedStrippingLevel)Enum.Parse(typeof(ManagedStrippingLevel), stripping, true));
        Debug.Log("WEBGL MANAGED STRIPPING: " + PlayerSettings.GetManagedStrippingLevel(UnityEditor.Build.NamedBuildTarget.WebGL));
        BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
        {
            scenes = new[] { "Assets/Scenes/LobbyWebGL.unity" }, locationPathName = output,
            target = BuildTarget.WebGL, targetGroup = BuildTargetGroup.WebGL, options = BuildOptions.None,
        });
        Debug.Log("WEBGL BUILD RESULT: " + report.summary.result + ", errors " + report.summary.totalErrors + ", warnings " + report.summary.totalWarnings);
        EditorApplication.Exit(report.summary.result == BuildResult.Succeeded ? 0 : 1);
    }
}
#endif
