// Puts the Unreal plugin together: the plugin's own files, the physics core as source, the vehicles and the licence.
//   node adapters/unreal/package.mjs            writes build/unreal/Shunt and release/shunt-unreal-<version>.zip
//   node adapters/unreal/package.mjs --check    also compiles it against stand-ins for Unreal's headers and runs it (see check/)
import { cpSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { zip } from "../../tools/zip.mjs";

const root = resolve(import.meta.dirname, "../.."), out = join(root, "build/unreal/Shunt"), source = join(out, "Source");
rmSync(out, { recursive: true, force: true });
cpSync(join(import.meta.dirname, "Shunt"), out, { recursive: true });
cpSync(join(root, "core/include"), join(source, "ThirdParty/shunt/include"), { recursive: true });
cpSync(join(root, "core/src"), join(source, "ThirdParty/shunt/src"), { recursive: true });
cpSync(join(root, "LICENSE"), join(source, "ThirdParty/shunt/LICENSE"));
cpSync(join(root, "LICENSE"), join(out, "LICENSE"));
cpSync(join(root, "vehicles"), join(out, "Vehicles"), { recursive: true });
mkdirSync(join(source, "ShuntCore/Private/Core"), { recursive: true });
for (const file of readdirSync(join(root, "core/src")).filter((f) => f.endsWith(".cpp")))
  writeFileSync(join(source, "ShuntCore/Private/Core", "Shunt_" + file), `// Written by adapters/unreal/package.mjs.
#include "HAL/Platform.h"

#if defined(_MSC_VER) && !defined(__clang__)
#pragma fp_contract(off)
#else
#pragma STDC FP_CONTRACT OFF
#endif
THIRD_PARTY_INCLUDES_START
#include "${file}"
THIRD_PARTY_INCLUDES_END
`);

const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
const files = walk(out).sort().map((path) => ({ name: "Shunt/" + relative(out, path).replaceAll("\\", "/"), data: readFileSync(path) }));
const { VersionName } = JSON.parse(readFileSync(join(out, "Shunt.uplugin"), "utf8")), target = join(root, "release", `shunt-unreal-${VersionName}.zip`), packed = zip(files);
mkdirSync(join(root, "release"), { recursive: true });
writeFileSync(target, packed);
console.log(`${relative(root, target)}: ${files.length} files, ${(packed.length / 1e6).toFixed(2)} MB`);
if (process.argv.includes("--check")) await import("./check/check.mjs");
