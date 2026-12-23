// Makes the playground run without a C++ compiler: if js/dist has not been built, takes it out of the package in release/.
import { existsSync, readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
if (!existsSync(join(root, 'js/dist/shunt.wasm'))) {
  const file = readdirSync(join(root, 'release')).filter((f) => /^shunt-physics-.*\.tgz$/.test(f)).sort().pop();
  if (!file) throw new Error('No package in release/. Build it with ./dev.sh pack, which needs Emscripten.');
  // Relative paths, because some tar programs take the colon of a Windows drive for the name of a host.
  const r = spawnSync('tar', ['-xzf', `../release/${file}`, '--strip-components=1', 'package/dist', 'package/vehicles', 'package/schema'], { cwd: join(root, 'js'), stdio: 'inherit' });
  if (r.status !== 0) throw new Error(`Could not unpack release/${file}: tar ended with ${r.error?.message ?? r.status}`);
  console.log(`js/dist: unpacked from release/${file}`);
}
