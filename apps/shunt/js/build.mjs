// Bundles the wrapper and copies the WebAssembly module and sample vehicles next to it.
import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { cpSync, copyFileSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
const here = dirname(fileURLToPath(import.meta.url)), wasm = join(here, '../build/web');
cpSync(join(here, '../vehicles'), join(here, 'vehicles'), { recursive: true });
cpSync(join(here, '../schema'), join(here, 'schema'), { recursive: true });
rmSync(join(here, 'dist'), { recursive: true, force: true }); mkdirSync(join(here, 'dist'));
for (const f of ['shunt.mjs', 'shunt.wasm']) copyFileSync(join(wasm, f), join(here, 'dist', f));
for (const f of ['shunt-mt.mjs', 'shunt-mt.wasm']) copyFileSync(join(here, '../build/web-mt', f), join(here, 'dist', f));
await build({ entryPoints: ['index', 'worker', 'worker-entry', 'three', 'babylon', 'input'].map(f => join(here, 'src', f + '.ts')), outdir: join(here, 'dist'), bundle: true, splitting: true, format: 'esm', target: 'es2022', external: ['./shunt.mjs', './shunt-mt.mjs', 'three', '@babylonjs/core'], sourcemap: true });
const tsc = join(dirname(createRequire(import.meta.url).resolve('typescript')), 'tsc.js');
execFileSync(process.execPath, [tsc, '-p', here], { stdio: 'inherit' });
