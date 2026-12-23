// Bundles the wrapper and copies the WebAssembly module and sample vehicles next to it.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), wasm = join(here, '../build/web');
mkdirSync(join(here, 'dist'), { recursive: true });
for (const f of ['shunt.mjs', 'shunt.wasm']) copyFileSync(join(wasm, f), join(here, 'dist', f));
for (const f of ['shunt-mt.mjs', 'shunt-mt.wasm']) if (existsSync(join(here, '../build/web-mt', f))) copyFileSync(join(here, '../build/web-mt', f), join(here, 'dist', f));
cpSync(join(here, '../vehicles'), join(here, 'vehicles'), { recursive: true });
cpSync(join(here, '../schema'), join(here, 'schema'), { recursive: true });
await build({ entryPoints: [join(here, 'src/index.ts')], outfile: join(here, 'dist/index.js'), bundle: true, format: 'esm', target: 'es2022', external: ['./shunt.mjs', './shunt-mt.mjs'], sourcemap: true });
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript')), 'tsc.js');
execFileSync(process.execPath, [tsc, '-p', here], { stdio: 'inherit' });
