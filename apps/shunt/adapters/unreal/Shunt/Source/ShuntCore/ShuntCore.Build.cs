using System.IO;
using UnrealBuildTool;

// The engine-independent physics core, compiled from source so that it runs on every platform Unreal builds for.
// Its files are in Source/ThirdParty/shunt; Private/Core has one small file for each that includes it here.
public class ShuntCore : ModuleRules
{
	public ShuntCore(ReadOnlyTargetRules Target) : base(Target)
	{
		string Core = Path.Combine(ModuleDirectory, "..", "ThirdParty", "shunt");
		PublicSystemIncludePaths.Add(Path.Combine(Core, "include"));
		PrivateIncludePaths.Add(Path.Combine(Core, "src"));
		PCHUsage = PCHUsageMode.NoPCHs;
		bUseUnity = false;
		OptimizeCode = CodeOptimization.Always;
		// The same inputs give the same results on every platform, so no fused multiply-add and no fast maths.
		FPSemantics = FPSemanticsMode.Precise;
		PublicDependencyModuleNames.Add("Core");
	}
}
