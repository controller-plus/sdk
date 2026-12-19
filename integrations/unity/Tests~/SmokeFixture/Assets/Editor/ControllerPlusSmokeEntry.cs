#if UNITY_EDITOR
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry point used by scripts/unity-smoke.mjs. Builds a scene with the Phone Dots sample
// and the smoke reporter, saves it, and enters Play mode. Nothing here ships in a game.
public static class ControllerPlusSmokeEntry
{
    public static void Run()
    {
        Directory.CreateDirectory("Assets/Scenes");
        Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        var dots = new GameObject("PhoneDots");
        dots.AddComponent<PhoneDots>(); // RequireComponent adds ControllerPlusInput
        new GameObject("SmokeReporter").AddComponent<SmokeReporter>();
        EditorSceneManager.SaveScene(scene, "Assets/Scenes/Smoke.unity");
        EditorApplication.EnterPlaymode();
    }
}
#endif
