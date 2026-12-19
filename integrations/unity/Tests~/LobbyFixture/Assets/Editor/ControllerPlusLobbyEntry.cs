#if UNITY_EDITOR
using System.IO;
using UnityEditor;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

// Batchmode entry point used by scripts/unity-lobby-smoke.mjs. Saves a scene with the reporter and enters Play mode.
public static class ControllerPlusLobbyEntry
{
    public static void Run()
    {
        Directory.CreateDirectory("Assets/Scenes");
        Scene scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
        new GameObject("LobbyReporter").AddComponent<LobbyReporter>();
        EditorSceneManager.SaveScene(scene, "Assets/Scenes/Lobby.unity");
        EditorApplication.EnterPlaymode();
    }
}
#endif
