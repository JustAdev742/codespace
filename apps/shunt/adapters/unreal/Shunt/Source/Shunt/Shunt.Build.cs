using UnrealBuildTool;

public class Shunt : ModuleRules
{
	public Shunt(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PublicDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "InputCore", "DeveloperSettings", "PhysicsCore", "ProceduralMeshComponent", "ShuntCore" });
		PrivateDependencyModuleNames.AddRange(new string[] { "Chaos", "Landscape", "Projects", "RenderCore", "RHI" });
		RuntimeDependencies.Add("$(PluginDir)/Vehicles/...", StagedFileType.UFS);
	}
}
