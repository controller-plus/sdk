using System;
using System.IO;
using System.Linq;
using UnityEditor;
using UnityEditor.PackageManager.UI;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry points for scripts/unity-install-check.mjs. Not shipped to developers.
public static class ControllerPlusInstallEntry
{
    private const string Package = "plus.controller.input";
    private static void Log(string line) { Debug.Log("[install-check] " + line); }

    // Imports every sample of the package through Package Manager's own API, as the Samples "Import" button does.
    public static void ImportSamples()
    {
        var samples = Sample.FindByPackage(Package, null).ToList();
        Log("samples found: " + string.Join(", ", samples.Select(s => s.displayName)));
        foreach (var sample in samples) Log("import " + sample.displayName + " -> " + (sample.Import(Sample.ImportOptions.OverridePreviousImports) ? "ok" : "failed") + " at " + sample.importPath);
        AssetDatabase.Refresh();
        if (samples.Count == 0) EditorApplication.Exit(3);
    }

    // Authors Samples~/PhoneDots/PhoneDotsScene.unity from the imported sample (only used when regenerating that file).
    public static void BuildPhoneDotsScene()
    {
        string output = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SCENE_OUT");
        if (string.IsNullOrEmpty(output)) { Debug.LogError("Set CONTROLLER_PLUS_SCENE_OUT"); EditorApplication.Exit(2); return; }
        var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var camera = new GameObject("Main Camera") { tag = "MainCamera" };
        var cam = camera.AddComponent<Camera>();
        cam.clearFlags = CameraClearFlags.SolidColor;
        cam.backgroundColor = new Color(0.08f, 0.09f, 0.12f);
        camera.AddComponent<AudioListener>();
        camera.transform.position = new Vector3(0, 0, -10);
        var go = new GameObject("PhoneDots");
        go.AddComponent<ControllerPlus.ControllerPlusInput>();
        var dots = Type.GetType("PhoneDots, Assembly-CSharp");
        if (dots == null) { Debug.LogError("Import the Phone Dots sample first"); EditorApplication.Exit(2); return; }
        go.AddComponent(dots); // by name: this file compiles before the sample is imported
        Directory.CreateDirectory(Path.GetDirectoryName(output));
        EditorSceneManager.SaveScene(scene, output);
        Log("scene saved " + output);
    }

    // Opens the imported sample scene (without saving it) and enters Play mode. InstallReporter starts itself.
    public static void PlayImportedScene()
    {
        string path = Environment.GetEnvironmentVariable("CONTROLLER_PLUS_SCENE");
        if (string.IsNullOrEmpty(path) || !File.Exists(path)) { Debug.LogError("[install-check] scene missing: " + path); EditorApplication.Exit(2); return; }
        EditorSceneManager.OpenScene(path, OpenSceneMode.Single);
        Log("opened " + path);
        EditorApplication.EnterPlaymode();
    }

    // Plays the docs recipe: PhoneSeats and SeatsExample on one new GameObject in an unsaved scene.
    public static void PlayRecipe()
    {
        var scene = EditorSceneManager.NewScene(NewSceneSetup.DefaultGameObjects, NewSceneMode.Single);
        var go = new GameObject("Seats");
        var seats = Type.GetType("PhoneSeats, Assembly-CSharp");
        var example = Type.GetType("SeatsExample, Assembly-CSharp");
        if (seats == null || example == null) { Debug.LogError("[install-check] import the Add phones to an existing game sample first"); EditorApplication.Exit(2); return; }
        go.AddComponent(seats);
        var component = go.AddComponent(example);
        example.GetField("relayOrigin", System.Reflection.BindingFlags.NonPublic | System.Reflection.BindingFlags.Instance).SetValue(component, Environment.GetEnvironmentVariable("CONTROLLER_PLUS_RELAY_ORIGIN") ?? "");
        Log("recipe scene ready");
        EditorApplication.EnterPlaymode();
    }
}
