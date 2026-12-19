using System;
using UnityEngine;
using UnityEngine.Scripting;

namespace ControllerPlus
{
    /// <summary>
    /// The WebGL bridge's private target. The browser can only call a Unity object by name (SendMessage), and a game's own GameObject
    /// has a name that may be shared and that the game may change. Each connection therefore gets its own hidden object with a unique,
    /// never-changing name; it forwards to the one <see cref="ControllerPlusInput"/> that created it and is destroyed when that connection closes.
    /// It is a root object kept across scene loads and is not parented to, renamed or otherwise changed from the game's objects.
    /// </summary>
    [Preserve]
    internal sealed class ControllerPlusWebGLReceiver : MonoBehaviour
    {
        private ControllerPlusInput owner;

        internal static GameObject Create(ControllerPlusInput owner)
        {
            var go = new GameObject("ControllerPlus.WebGL." + Guid.NewGuid().ToString("N")) { hideFlags = HideFlags.HideInHierarchy };
            go.AddComponent<ControllerPlusWebGLReceiver>().owner = owner;
            DontDestroyOnLoad(go);
            return go;
        }

        // Called by name from ControllerPlus.jslib. Preserve keeps these under IL2CPP managed stripping, since no C# code calls them.
        [Preserve] public void WebGLMessage(string message) { if (owner != null) owner.WebGLMessage(message); }
        [Preserve] public void WebGLClosed(string value) { if (owner != null) owner.WebGLClosed(value); }
        private void OnDestroy() { owner = null; }
    }
}
