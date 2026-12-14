// Bundles the model viewer into dist/viewer (never touches dist/client).
import { build } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const out = path.join(root, 'dist/viewer');
await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(here, 'index.html'), path.join(out, 'index.html'));
const t0 = performance.now();
await build({
  entryPoints: { viewer: path.join(here, 'viewer.js') },
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  outdir: out,
  sourcemap: 'inline',
  loader: { '.woff2': 'file', '.woff': 'file' },
  assetNames: 'assets/[name]-[hash]',
  define: { __DEV__: 'true' },
  logLevel: 'warning',
});
console.log(`viewer built in ${(performance.now() - t0).toFixed(0)} ms -> ${path.relative(root, out)}`);
