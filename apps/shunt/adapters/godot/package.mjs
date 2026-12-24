// Puts the Godot add-on together: the libraries that have been built, the vehicles, the licence and the demo project.
//   node adapters/godot/package.mjs            writes build/godot and release/shunt-godot-<version>.zip
//   node adapters/godot/package.mjs --check    also runs test/check.gd in Godot (the editor's path comes from GODOT)
// Build the libraries first: cd adapters/godot && GODOT_CPP=<path to godot-cpp> scons target=template_debug (and template_release)
import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { zip } from "../../tools/zip.mjs";

const root = resolve(import.meta.dirname, "../.."), here = import.meta.dirname, out = join(root, "build/godot"), addon = join(out, "addons/shunt");
const { version } = JSON.parse(readFileSync(join(root, "js/package.json"), "utf8"));
for (const old of ["demo", "test", "addons/shunt/vehicles"]) rmSync(join(out, old), { recursive: true, force: true });
mkdirSync(addon, { recursive: true });
cpSync(join(here, "demo"), out, { recursive: true });
cpSync(join(here, "addon"), addon, { recursive: true });
cpSync(join(root, "vehicles"), join(addon, "vehicles"), { recursive: true });
cpSync(join(root, "LICENSE"), join(addon, "LICENSE"));
if (existsSync(join(addon, "bin"))) for (const f of readdirSync(join(addon, "bin"))) if (!/\.(so|dll|dylib)$/.test(f)) rmSync(join(addon, "bin", f));

const walk = (dir) => readdirSync(dir).flatMap((name) => { const path = join(dir, name); return statSync(path).isDirectory() ? walk(path) : [path]; });
const files = [join(out, "project.godot"), ...walk(join(out, "addons")), ...walk(join(out, "demo"))].filter((p) => !p.endsWith(".uid")).sort().map((path) => ({ name: "shunt-godot/" + relative(out, path).replaceAll("\\", "/"), data: readFileSync(path) }));
const libraries = files.filter((f) => f.name.includes("/bin/")).map((f) => f.name.split("libshunt.")[1]);
if (!libraries.length) { console.error("No libraries in build/godot/addons/shunt/bin. Build them with scons first: see the top of this file."); process.exit(1); }
const target = join(root, "release", `shunt-godot-${version}.zip`), packed = zip(files);
mkdirSync(join(root, "release"), { recursive: true });
writeFileSync(target, packed);
console.log(`${relative(root, target)}: ${files.length} files, ${(packed.length / 1e6).toFixed(2)} MB, for ${libraries.join(", ")}`);

if (process.argv.includes("--check")) {
  const godot = process.env.GODOT ?? "godot";
  cpSync(join(here, "test"), join(out, "test"), { recursive: true });
  const run = (...args) => spawnSync(godot, ["--headless", "--path", out, ...args], { encoding: "utf8", timeout: 300000 });
  const first = run("--import");
  if (first.error) { console.error(`Cannot run ${godot}: set GODOT to the path of a Godot 4.3 or later editor.`); process.exit(1); }
  const checks = run("--fixed-fps", "60", "--script", "res://test/check.gd"), text = checks.stdout + checks.stderr;
  console.log(text.split("\n").filter((l) => /^(ok|FAIL|Godot|SCRIPT ERROR|.*Parse Error)/.test(l)).join("\n"));
  process.exit(checks.status);
}
