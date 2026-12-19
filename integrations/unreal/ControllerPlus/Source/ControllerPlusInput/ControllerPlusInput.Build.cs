using UnrealBuildTool;
using System.IO;
public class ControllerPlusInput : ModuleRules
{
    public ControllerPlusInput(ReadOnlyTargetRules Target) : base(Target)
    {
        PrivateIncludePaths.Add(Path.Combine(ModuleDirectory, "Implementation"));
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "InputDevice", "InputCore", "ApplicationCore" });
        PrivateDependencyModuleNames.AddRange(new[] { "Json", "WebSockets" });
    }
}
