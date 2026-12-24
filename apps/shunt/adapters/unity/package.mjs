// Puts the Unity package together: scripts, the physics library for each system it has been built for, the vehicles and the licence, with the .meta files
// that Unity wants beside every file of a package.
//   node adapters/unity/package.mjs            writes build/unity/com.shunt.physics and release/com.shunt.physics-<version>.tgz
//   node adapters/unity/package.mjs --check    also compiles the scripts against Unity's reference assemblies and runs them in a stand-in (needs .NET 8)
// Builds the library for this system, and for Windows as well where mingw-w64 is installed.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { basename, extname, join, relative, resolve } from "node:path";

const root = resolve(import.meta.dirname, "../.."), here = import.meta.dirname, build = join(root, "build/unity"), out = join(build, "com.shunt.physics");
const run = (command, args, cwd = root) => { const r = spawnSync(command, args, { cwd, encoding: "utf8" }); if (r.status !== 0) { console.error(`${command} ${args.join(" ")}\n${r.stdout ?? ""}${r.stderr ?? r.error}`); process.exit(1); } return r.stdout; };
const has = (command) => spawnSync(command, ["--version"]).status === 0;

const targets = [{ dir: process.platform === "darwin" ? "macOS" : process.platform === "win32" ? "x86_64" : process.arch === "arm64" ? "arm64" : "x86_64", args: [] }];
if (process.platform === "linux" && has("x86_64-w64-mingw32-g++-posix")) targets.push({ dir: "x86_64", args: [`-DCMAKE_TOOLCHAIN_FILE=${join(root, "tools/mingw.cmake")}`], name: "windows" });
rmSync(out, { recursive: true, force: true });
cpSync(join(here, "com.shunt.physics"), out, { recursive: true });
cpSync(join(root, "vehicles"), join(out, "Runtime/Resources/Shunt"), { recursive: true });
cpSync(join(root, "LICENSE"), join(out, "LICENSE.md"));
const libraries = [];
for (const { dir, args, name } of targets) {
  const at = join(root, "build", "shared" + (name ? "-" + name : ""));
  run("cmake", ["-S", root, "-B", at, "-G", "Ninja", "-DSHUNT_SHARED=ON", "-DSHUNT_TESTS=OFF", ...args]);
  run("cmake", ["--build", at, "--target", "shunt"]);
  const file = readdirSync(at).find((f) => /^(lib)?shunt\.(so|dll|dylib)$/.test(f));
  mkdirSync(join(out, "Runtime/Plugins", dir), { recursive: true });
  cpSync(join(at, file), join(out, "Runtime/Plugins", dir, file === "libshunt.dll" ? "shunt.dll" : file));
  libraries.push(`${dir}/${file}`);
}

// ---- .meta files: the same path always gets the same id, so that scenes keep their references when the package is updated.
const plugin = (file) => {
  const [os, platform] = { ".dll": ["Windows", "Win64"], ".so": ["Linux", "Linux64"], ".dylib": ["OSX", "OSXUniversal"] }[extname(file)], cpu = file.includes("arm64") ? "ARM64" : os === "OSX" ? "AnyCPU" : "x86_64";
  return `PluginImporter:
  externalObjects: {}
  serializedVersion: 2
  iconMap: {}
  executionOrder: {}
  defineConstraints: []
  isPreloaded: 0
  isOverridable: 0
  isExplicitlyReferenced: 0
  validateReferences: 1
  platformData:
  - first:
      : Any
    second:
      enabled: 0
      settings:
${["Linux64", "OSXUniversal", "Win", "Win64"].map((p) => `        Exclude ${p}: ${p === platform ? 0 : 1}\n`).join("")}        Exclude Editor: 0
  - first:
      Editor: Editor
    second:
      enabled: 1
      settings:
        CPU: ${cpu}
        DefaultValueInitialized: true
        OS: ${os}
  - first:
      Standalone: ${platform}
    second:
      enabled: 1
      settings:
        CPU: ${cpu}
`;
};
const plain = (importer) => `${importer}:\n  externalObjects: {}\n`;
const importer = (path) => {
  if (statSync(path).isDirectory()) return "folderAsset: yes\n" + plain("DefaultImporter");
  if (/\.(so|dll|dylib)$/.test(path)) return plugin(path);
  if (path.endsWith(".cs")) return "MonoImporter:\n  externalObjects: {}\n  serializedVersion: 2\n  defaultReferences: []\n  executionOrder: 0\n  icon: {instanceID: 0}\n";
  if (path.endsWith(".asmdef")) return plain("AssemblyDefinitionImporter");
  if (basename(path) === "package.json") return plain("PackageManifestImporter");
  return plain("TextScriptImporter");
};
const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? [path, ...walk(path)] : [path]; });
for (const path of walk(out).filter((p) => !p.endsWith(".meta"))) {
  const guid = createHash("md5").update("com.shunt.physics/" + relative(out, path).replaceAll("\\", "/")).digest("hex");
  writeFileSync(path + ".meta", `fileFormatVersion: 2\nguid: ${guid}\n${importer(path)}  userData: \n  assetBundleName: \n  assetBundleVariant: \n`);
}
mkdirSync(join(root, "release"), { recursive: true });
for (const old of readdirSync(join(root, "release")).filter((f) => f.startsWith("com.shunt.physics"))) rmSync(join(root, "release", old));
const packed = run("npm", ["pack", out, "--pack-destination", join(root, "release"), "--silent"]).trim();
console.log(`release/${packed}: ${(statSync(join(root, "release", packed)).size / 1e6).toFixed(2)} MB, with ${libraries.join(" and ")}`);

if (process.argv.includes("--check")) {
  if (!has("dotnet")) { console.error("The checks need the .NET 8 SDK (dotnet)."); process.exit(1); }
  const check = join(here, "check");
  run("dotnet", ["build", "-v", "q", "--nologo", "Reference.csproj"], check);
  console.log("compiles against UnityEngine 2021.3");
  run("dotnet", ["build", "-v", "q", "--nologo", "Check.csproj"], check);
  const library = join(out, "Runtime/Plugins", targets[0].dir), program = join(build, "Check/bin/Check.dll"), resources = join(out, "Runtime/Resources");
  for (const f of readdirSync(library).filter((f) => /\.(so|dll|dylib)$/.test(f))) cpSync(join(library, f), join(build, "Check/bin", f));
  if (has("cc")) {      // the C structs as this machine lays them out
    const sizes = join(build, "sizes");
    run("cc", ["-I", join(root, "core/include"), join(check, "sizes.c"), "-o", sizes]);
    const c = run(sizes, []).trim(), cs = run("dotnet", [program, resources, "sizes"]).trim();
    if (c !== cs) { console.error(`structs differ: C ${c}, C# ${cs}`); process.exit(1); }
    console.log("the structs of Native.cs have the sizes of shunt.h");
  }
  const r = spawnSync("dotnet", [program, resources], { encoding: "utf8" });
  console.log((r.stdout + r.stderr).trim());
  process.exit(r.status ?? 1);
}
