// Bundles the browser client into dist/client. `--watch` rebuilds on change; `--dev` skips minification.
//
// A production build names the script and stylesheet after their contents (app-3K7XQ2NA.js), as
// esbuild already does for the fonts, and writes index.html to match. The server can then tell
// browsers to keep those files for good, and nobody is left running last week's client against
// this week's server: index.html is never cached, and it names the files that go with it.
import { build, context } from 'esbuild';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { brotliCompressSync, gzipSync, constants as zlib } from 'node:zlib';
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

// Everything else that reaches the browser was written for this game. These are not: the 3D
// library inside the script and the two typefaces. Their licences ask that their text go
// wherever they go, and every player is sent them, so the text is sent alongside and the title
// screen links to it. A package that starts appearing in the bundle and is not on this list
// stops the build rather than ship without its licence.
const LICENSES = 'licenses.txt';
const SHIPPED = [
  { pkg: 'three', what: 'three.js, the 3D library, inside the game\'s script' },
  { pkg: '@fontsource/rye', what: 'Rye, the display typeface' },
  { pkg: '@fontsource/zilla-slab', what: 'Zilla Slab, the text typeface' },
];
async function licences(metafile) {
  const used = new Set();
  for (const file of Object.keys(metafile.inputs)) {
    const m = /node_modules\/((?:@[^/]+\/)?[^/]+)\//.exec(file);
    if (m) used.add(m[1]);
  }
  const listed = new Set(SHIPPED.map((s) => s.pkg));
  const unlisted = [...used].filter((p) => !listed.has(p));
  if (unlisted.length) throw new Error(`the client now ships ${unlisted.join(', ')}: add ${unlisted.length > 1 ? 'them' : 'it'} to SHIPPED in tools/build.mjs so that the licence goes with ${unlisted.length > 1 ? 'them' : 'it'}`);
  const parts = ['Chroma Gulch sends these works by others to your browser along with the game. Everything',
    'else in it - the pictures, the sounds, the music and the code - was made for the game itself.', ''];
  for (const s of SHIPPED) {
    const dir = path.join(root, 'node_modules', s.pkg);
    const { version } = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    const text = (await readFile(path.join(dir, 'LICENSE'), 'utf8')).trim();
    parts.push('='.repeat(78), `${s.what}: ${s.pkg} ${version}`, '='.repeat(78), '', text, '');
  }
  return parts.join('\n');
}
// The server sends text compressed. Compressing it here, once and at the slowest, smallest
// settings, spares the server doing it at every start: a few seconds of processor for the script
// alone, which a small host would otherwise spend while its first visitor waits.
const TEXT = /\.(?:html|js|css|json|svg|txt|webmanifest)$/;
async function precompress(dir) {
  let n = 0;
  for (const d of await readdir(dir, { withFileTypes: true })) {
    const file = path.join(dir, d.name);
    if (d.isDirectory()) { n += await precompress(file); continue; }
    if (!TEXT.test(d.name)) continue;
    const raw = await readFile(file);
    await writeFile(`${file}.br`, brotliCompressSync(raw, { params: { [zlib.BROTLI_PARAM_QUALITY]: 11, [zlib.BROTLI_PARAM_SIZE_HINT]: raw.length } }));
    await writeFile(`${file}.gz`, gzipSync(raw, { level: 9 }));
    n++;
  }
  return n;
}
const favicon = path.join(root, 'src/client/favicon.svg');
// the icons a phone puts on its home screen, and the manifest that names them (tools/icons.mjs)
async function homeScreen() {
  await cp(path.join(root, 'src/client/site.webmanifest'), path.join(out, 'site.webmanifest'));
  await cp(path.join(root, 'src/client/icons'), path.join(out, 'icons'), { recursive: true });
}
if (watch) {
  await cp(shell, path.join(out, 'index.html'));
  await cp(favicon, path.join(out, 'favicon.svg'));
  await homeScreen();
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
  await writeFile(path.join(out, LICENSES), await licences(metafile));
  await cp(favicon, path.join(out, 'favicon.svg'));
  await homeScreen();
  const packed = await precompress(out);
  console.log(`client built in ${(performance.now() - t0).toFixed(0)} ms -> ${path.relative(root, out)} (${packed} files also compressed)`);
}
