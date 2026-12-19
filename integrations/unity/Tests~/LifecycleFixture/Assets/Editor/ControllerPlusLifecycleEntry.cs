#if UNITY_EDITOR
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry point used by scripts/unity-lifecycle-smoke.mjs. Saves a scene with the reporter and enters Play mode.
public static class ControllerPlusLifecycleEntry
{
    public static void Run()
    {
        Directory.CreateDirectory("Assets/Scenes");
        Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        new GameObject("LifecycleReporter").AddComponent<LifecycleReporter>();
        EditorSceneManager.SaveScene(scene, "Assets/Scenes/Lifecycle.unity");
        EditorApplication.EnterPlaymode();
    }
}
#endif
