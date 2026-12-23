using UnrealBuildTool;

public class ShuntEditor : ModuleRules
{
	public ShuntEditor(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;
		PrivateDependencyModuleNames.AddRange(new string[] { "Core", "CoreUObject", "Engine", "UnrealEd", "Shunt", "ShuntCore" });
	}
}
