// Compiles the packaged plugin against the stand-ins in Unreal.h and runs check.cpp. There is no Unreal here, so this is what can be checked
// without it: that the code compiles, follows the header tool's main rules, and gets axes, units, triangles and pushes right.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { cpus } from "node:os";

const root = resolve(import.meta.dirname, "../../.."), plugin = join(root, "build/unreal/Shunt"), source = join(plugin, "Source"), build = join(root, "build/unreal/check"), made = join(build, "include");
const fail = (text) => { console.error("FAIL " + text); process.exit(1); };
const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
const write = (path, text) => { mkdirSync(dirname(path), { recursive: true }); if (!existsSync(path) || readFileSync(path, "utf8") !== text) writeFileSync(path, text); };

// Where Epic's reference says these are declared.
const engine = `CoreMinimal.h HAL/Platform.h HAL/PlatformTime.h Async/ParallelFor.h Camera/CameraComponent.h Camera/PlayerCameraManager.h Chaos/ChaosEngineInterface.h Chaos/TriangleMeshImplicitObject.h
  Components/BoxComponent.h Components/DirectionalLightComponent.h Components/InstancedStaticMeshComponent.h Components/PrimitiveComponent.h Components/SceneComponent.h Components/SkyAtmosphereComponent.h Components/SkyLightComponent.h
  Components/StaticMeshComponent.h Engine/DataAsset.h Engine/DeveloperSettings.h Engine/Engine.h Engine/EngineBaseTypes.h Engine/Level.h Engine/OverlapResult.h Engine/StaticMesh.h Engine/StaticMeshActor.h Engine/World.h GameFramework/Actor.h
  GameFramework/GameModeBase.h GameFramework/Pawn.h GameFramework/PlayerController.h GameFramework/SpringArmComponent.h InputCoreTypes.h Interfaces/IPluginManager.h LandscapeHeightfieldCollisionComponent.h LandscapeProxy.h
  Materials/MaterialInstanceDynamic.h Misc/FeedbackContext.h Misc/FileHelper.h Misc/Paths.h Modules/ModuleManager.h PhysicalMaterials/PhysicalMaterial.h PhysicsEngine/BodySetup.h ProceduralMeshComponent.h StaticMeshResources.h
  Subsystems/WorldSubsystem.h UObject/ConstructorHelpers.h UObject/Package.h EditorFramework/AssetImportData.h EditorReimportHandler.h Factories/Factory.h`.split(/\s+/);
for (const path of engine) write(join(made, path), path === "HAL/Platform.h" ? "#pragma once\n#define SHUNTCORE_API\n#define THIRD_PARTY_INCLUDES_START\n#define THIRD_PARTY_INCLUDES_END\n" : `#include "${join(import.meta.dirname, "Unreal.h")}"\n`);

// What Unreal's header tool would write, as far as the code needs it, and the rules it would complain about.
const files = walk(source).filter((f) => /\/Shunt(Editor)?\//.test(f)), enums = [];
const property = /^(const )?(T(Array|Map|ObjectPtr|SubclassOf|EnumAsByte)<.*>|F[A-Z]\w+|E[A-Z]\w+|float|double|int32|uint8|bool|[UA][A-Z]\w+\*)&?$/;
for (const file of files.filter((f) => f.endsWith(".h"))) {
  const text = readFileSync(file, "utf8"), lines = text.split("\n"), name = basename(file, ".h"), includes = lines.filter((l) => l.startsWith("#include"));
  if (!/^(UCLASS|USTRUCT|UENUM)/m.test(text)) continue;
  if (!includes.at(-1).includes(`"${name}.generated.h"`)) fail(`${name}.h: ${name}.generated.h has to be the last include`);
  let out = "", type = null;
  lines.forEach((line, i) => {
    const declared = line.match(/^(class|struct) (?:SHUNT_API )?([UAF]\w+)(?: : public (\w+))?/);
    if (declared) type = declared;
    if (/^\s*GENERATED_BODY\(\)/.test(line)) {
      const [, kind, self, parent] = type;
      out += `#undef GENERATED_BODY_${i + 1}\n#define GENERATED_BODY_${i + 1} ` + (kind === "class" ? `public: typedef ${parent} Super; typedef ${self} ThisClass; static UClass* StaticClass() { static UClass C{ "${self}", [] { return static_cast<UObject*>(new ${self}()); } }; return &C; } private:` : "") + "\n";
    }
    const member = line.match(/^\s*UPROPERTY\(.*?\)\s+((?:[\w:]+(?:<.*>)?)[*&]?) (\w+)( = .*)?;$/);
    if (/^\s*UPROPERTY\(/.test(line)) { if (!member) fail(`${name}.h:${i + 1}: cannot read this property: ${line.trim()}`); else if (!property.test(member[1])) fail(`${name}.h:${i + 1}: ${member[1]} cannot be a property`); }
    if (/^\s*UFUNCTION\(/.test(line) && !/UFUNCTION\(.*Category = /.test(line)) fail(`${name}.h:${i + 1}: a function without a category`);
  });
  for (const [, title, values] of text.matchAll(/enum class (\w+) : uint8\s*\{([^}]*)\}/g)) enums.push({ title, values: values.split(",").map((v) => v.trim()).filter(Boolean) });
  write(join(made, `${name}.generated.h`), out);
}
write(join(build, "enums.cpp"), `#include "ShuntTypes.h"\n` + enums.map((e) => `template <> const UEnum* StaticEnum<${e.title}>() { static const UEnum* E = [] { auto* N = new UEnum(); N->Names = { ${e.values.map((v) => `"${v}"`).join(", ")} }; return N; }(); return E; }`).join("\n") + "\n");

// The core is compiled the way the build tool would do it, each file through its wrapper.
const compiler = process.env.CXX || "clang++", flags = ["-std=c++20", "-O1", "-g1", "-msse4.1", "-ffp-contract=off", "-Wall", "-Wextra", "-Wshadow", "-fno-exceptions", "-Wno-unused-parameter", "-Wno-unknown-pragmas", "-Wno-misleading-indentation",
  "-I" + made, ...["Shunt/Public", "Shunt/Private", "ShuntEditor/Private", "ThirdParty/shunt/src"].map((d) => "-I" + join(source, d)), "-isystem", join(source, "ThirdParty/shunt/include")];
const units = [...walk(source).filter((f) => f.endsWith(".cpp") && !f.includes("ThirdParty")), join(build, "enums.cpp"), join(import.meta.dirname, "check.cpp")];
const newest = Math.max(...[...walk(made), join(import.meta.dirname, "Unreal.h")].map((f) => statSync(f).mtimeMs)), objects = join(build, "objects");
mkdirSync(objects, { recursive: true });
const jobs = units.map((unit) => ({ unit, object: join(objects, basename(unit) + ".o") }));
let failed = false;
await Promise.all(Array.from({ length: cpus().length }, async () => {
  for (let job; (job = jobs.pop()); ) {
    const ofCore = basename(job.unit).startsWith("Shunt_"), depends = ofCore ? Math.max(...walk(join(root, "core")).map((f) => statSync(f).mtimeMs)) : newest;
    if (existsSync(job.object) && statSync(job.object).mtimeMs > Math.max(depends, ofCore ? 0 : statSync(job.unit).mtimeMs)) continue;
    const code = await new Promise((done) => spawn(compiler, [...flags, ...(ofCore ? ["-w", "-O2", "-fno-rtti"] : []), "-c", job.unit, "-o", job.object], { stdio: "inherit" }).on("close", done));
    failed ||= code !== 0;
  }
}));
if (failed) fail("the plugin does not compile");
execFileSync(compiler, [...readdirSync(objects).map((f) => join(objects, f)), "-o", join(build, "check")], { stdio: "inherit" });
execFileSync(join(build, "check"), [plugin], { stdio: "inherit" });
