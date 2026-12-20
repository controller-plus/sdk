#if UNITY_EDITOR
using UnityEditor;
using UnityEditor.Build.Reporting;
using UnityEngine;
using System;
using System.IO;

public static class PuckDuelBuild
{
    // Only the standalone sample build command uses this method. Editor Play uses the scene directly.
    public static void BuildMac()
    {
        var scenes = Directory.GetFiles("Assets","PuckDuel.unity",SearchOption.AllDirectories);
        if(scenes.Length!=1) throw new InvalidOperationException("Import one copy of Puck Duel into Assets first.");
        string path = Environment.GetEnvironmentVariable("PUCK_DUEL_BUILD");
        if(string.IsNullOrWhiteSpace(path))throw new InvalidOperationException("Set PUCK_DUEL_BUILD to a new .app path.");
        if (Directory.Exists(path) || File.Exists(path)) throw new IOException("Choose a new, empty build location.");
        var previous=PlayerSettings.fullScreenMode;
        var oldWidth=PlayerSettings.defaultScreenWidth; var oldHeight=PlayerSettings.defaultScreenHeight;
        try {
            PlayerSettings.fullScreenMode=FullScreenMode.Windowed;
            PlayerSettings.defaultScreenWidth=1200;PlayerSettings.defaultScreenHeight=700;
            var report=BuildPipeline.BuildPlayer(scenes,path,BuildTarget.StandaloneOSX,BuildOptions.None);
            if(report.summary.result!=BuildResult.Succeeded) throw new Exception("Puck Duel build failed.");
        } finally {
            PlayerSettings.fullScreenMode=previous;
            PlayerSettings.defaultScreenWidth=oldWidth;PlayerSettings.defaultScreenHeight=oldHeight;
        }
    }
}
#endif
