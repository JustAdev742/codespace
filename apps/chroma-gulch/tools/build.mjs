// Bundles the browser client into dist/client. `--watch` rebuilds on change; `--dev` skips minification.
//
// A production build names the script and stylesheet after their contents (app-3K7XQ2NA.js), as
// esbuild already does for the fonts, and writes index.html to match. The server can then tell
// browsers to keep those files for good, and nobody is left running last week's client against
// this week's server: index.html is never cached, and it names the files that go with it.
import { build, context } from 'esbuild';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const out = path.join(root, 'dist/client');
const watch = process.argv.includes('--watch');
const dev = watch || process.argv.includes('--dev');

await rm(out, { recursive: true, force: true });
await mkdir(out, { recursive: true });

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
  entryNames: watch ? '[name]' : '[name]-[hash]',
  metafile: !watch,
  define: { __DEV__: String(dev) },
  logLevel: 'info',
};
const shell = path.join(root, 'src/client/index.html');
if (watch) {
  await cp(shell, path.join(out, 'index.html'));
  const ctx = await context(options);
  await ctx.watch();
  console.log('watching client...');
} else {
  const t0 = performance.now();
  const { metafile } = await build(options);
  const files = Object.keys(metafile.outputs).map((f) => path.relative(out, path.resolve(root, f)).split(path.sep).join('/'));
  const one = (re) => { const hit = files.filter((f) => re.test(f)); if (hit.length !== 1) throw new Error(`expected one output matching ${re}, found ${hit.length}`); return hit[0]; };
  // the three faces the title screen is set in, fetched alongside the stylesheet instead of after it
  const fonts = [/^assets\/rye-latin-400-normal-\w+\.woff2$/, /^assets\/zilla-slab-latin-400-normal-\w+\.woff2$/, /^assets\/zilla-slab-latin-600-normal-\w+\.woff2$/].map(one);
  let html = await readFile(shell, 'utf8');
  const swap = (from, to) => { if (!html.includes(from)) throw new Error(`index.html has no ${from}`); html = html.replace(from, to); };
  swap('<link rel="stylesheet" href="app.css">', `${fonts.map((f) => `<link rel="preload" as="font" type="font/woff2" href="${f}" crossorigin>`).join('\n  ')}\n  <link rel="stylesheet" href="${one(/^app-\w+\.css$/)}">`);
  swap('src="app.js"', `src="${one(/^app-\w+\.js$/)}"`);
  await writeFile(path.join(out, 'index.html'), html);
  console.log(`client built in ${(performance.now() - t0).toFixed(0)} ms -> ${path.relative(root, out)}`);
}
