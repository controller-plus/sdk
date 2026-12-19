#if UNITY_EDITOR
using UnityEditor;
using UnityEngine;

// Opt-in helper for the Phone Dots sample. It only runs when you pick the menu item and confirm.
public static class PhoneDotsSetup
{
    // 0 = Input Manager (Old), 1 = Input System Package (New), 2 = Both
    private static SerializedProperty Handler(out SerializedObject settings)
    {
        var asset = AssetDatabase.LoadAllAssetsAtPath("ProjectSettings/ProjectSettings.asset");
        settings = asset != null && asset.Length > 0 ? new SerializedObject(asset[0]) : null;
        return settings == null ? null : settings.FindProperty("activeInputHandler");
    }

    [MenuItem("Controller+/Phone Dots/Use Input System (asks first)")]
    public static void UseInputSystem()
    {
        var handler = Handler(out var settings);
        if (handler == null) { Debug.LogWarning("Could not read the Player settings. Set Edit > Project Settings > Player > Other Settings > Active Input Handling yourself."); return; }
        if (handler.intValue != 0) { Debug.Log("Active Input Handling already allows the Input System (" + (handler.intValue == 1 ? "Input System Package (New)" : "Both") + "). Nothing changed."); return; }
        if (!EditorUtility.DisplayDialog("Controller+ Phone Dots",
            "Phone gamepads need Active Input Handling set to Input System Package (New) or Both. This project uses Input Manager (Old).\n\nSet it to Both (keeps the old Input class working) and restart the Editor?",
            "Set to Both and restart", "Leave it")) return;
        handler.intValue = 2;
        settings.ApplyModifiedPropertiesWithoutUndo();
        AssetDatabase.SaveAssets();
        EditorApplication.OpenProject(System.IO.Directory.GetCurrentDirectory()); // reopens this project so the setting takes effect
    }

    [MenuItem("Controller+/Phone Dots/Open the Phone Dots scene")]
    public static void OpenScene()
    {
        string[] guids = AssetDatabase.FindAssets("PhoneDotsScene t:Scene");
        if (guids.Length == 0) { Debug.LogWarning("PhoneDotsScene was not found in Assets. Import the Phone Dots sample from Package Manager."); return; }
        if (UnityEditor.SceneManagement.EditorSceneManager.SaveCurrentModifiedScenesIfUserWantsTo())
            UnityEditor.SceneManagement.EditorSceneManager.OpenScene(AssetDatabase.GUIDToAssetPath(guids[0]));
    }
}
#endif
