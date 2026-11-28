using UnrealBuildTool;

public class Friday : ModuleRules
{
    public Friday(ReadOnlyTargetRules Target) : base(Target)
    {
        PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
        PublicDependencyModuleNames.AddRange(new[] { "Core", "CoreUObject", "Engine", "HTTP", "Json", "JsonUtilities", "DeveloperSettings", "ImageWrapper", "RenderCore", "RHI" });
    }
}
