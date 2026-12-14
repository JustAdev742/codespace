// Bundles the browser client into dist/client. `--watch` rebuilds on change; `--dev` skips minification.
import { build, context } from 'esbuild';
import { cp, mkdir, rm } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/client');
const watch = process.argv.includes('--watch');
const dev = watch || process.argv.includes('--dev');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });
await cp(path.join(root, 'src/client/index.html'), path.join(out, 'index.html'));

const options = {
  entryPoints: { app: path.join(root, 'src/client/src/main.js') },
  bundle: true,
  format: 'esm',
  target: ['es2022'],
  outdir: out,
  minify: !dev,
  sourcemap: dev ? 'inline' : false,
  loader: { '.woff2': 'file', '.woff': 'file', '.glsl': 'text' },
  assetNames: 'assets/[name]-[hash]',
  define: { __DEV__: String(dev) },
  logLevel: 'info',
};
if (watch) {
  const ctx = await context(options);
  await ctx.watch();
  console.log('watching client...');
} else {
  const t0 = performance.now();
  await build(options);
  console.log(`client built in ${(performance.now() - t0).toFixed(0)} ms -> ${path.relative(root, out)}`);
}
