#!/usr/bin/env node
/**
 * Builds the single-player game as a folder that can be hosted anywhere, including hosts that
 * do not serve .glb files from the page's folder (a Claude artifact is one).
 *
 *   node tools/build-demo.mjs [--assets <map.json> | --test-assets]
 *
 * Output:
 *   dist/demo/         the page: index.html, scripts, fonts, textures. Relative addresses only.
 *   dist/demo-models/  the .glb models, flat, plus models.json (file name → path the game asks for).
 *
 * Without --assets the models are copied back under dist/demo/models, so the folder is complete
 * for an ordinary static host. With --assets, the models stay out and index.html gets
 * `window.__ISLA_ASSETS__` from the map (game path → address where that model is stored); see
 * src/client/core/assetUrl.ts. tools/demo-assets.json is the map for the published artifact.
 * --test-assets makes up such a map (every model at /_blob/test-<file name>) and writes it to
 * dist/demo-models/test-assets.json: tools/check-demo.mjs serves the models there to play the
 * build the way that host would run it, without anything having been uploaded.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const out = path.join(root, 'dist/demo'), models = path.join(root, 'dist/demo-models');
const at = process.argv.indexOf('--assets');
const testAssets = process.argv.includes('--test-assets');
let mapFile = at >= 0 ? process.argv[at + 1] : null;

execFileSync('npx', ['vite', 'build', '--base=./', '--outDir', out, '--emptyOutDir'], { cwd: root, stdio: 'inherit' });
for (const f of fs.readdirSync(path.join(out, 'assets'))) if (f.endsWith('.map')) fs.rmSync(path.join(out, 'assets', f));

// Models: out of the page folder, flat names.
fs.rmSync(models, { recursive: true, force: true });
fs.mkdirSync(models, { recursive: true });
const names = {};
(function walk(dir) {
  for (const f of fs.readdirSync(dir)) {
    const p = path.join(dir, f);
    if (fs.statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.glb')) {
      if (names[f]) throw new Error(`two models named ${f}`);
      names[f] = path.relative(out, p).split(path.sep).join('/');
      fs.copyFileSync(p, path.join(models, f));
    }
  }
})(path.join(out, 'models'));
fs.writeFileSync(path.join(models, 'models.json'), JSON.stringify(names, null, 2));
if (testAssets) {
  mapFile = path.join(models, 'test-assets.json');
  fs.writeFileSync(mapFile, JSON.stringify(Object.fromEntries(Object.entries(names).map(([file, game]) => [game, `/_blob/test-${file}`])), null, 2));
}

let html = fs.readFileSync(path.join(out, 'index.html'), 'utf8');
const title = '<title>Isla Santos</title>';
if (!html.includes(title)) throw new Error('index.html: title not found');
const search = 'Isla Santos is a single-player demo of an open-world 3D game that runs in the browser. You walk, run, swim, drive three cars and fire six weapons across a large island city with textured buildings you can see into, a skyline that reaches the horizon, a sky that runs through day and night with clouds, a HUD, a map and sound. It plays with a keyboard and mouse, a gamepad, or fingers on a phone or tablet (on-screen controls; a phone held upright shows the game turned sideways). Third-person open-world sandbox, city driving game.';
let head = `${title}\n    <meta name="claude:search" content="${search}" />`;
// Start options the address cannot carry on such a host: a demo (no mode switching, which
// re-boots the page with a query string), armed, starting on Saltillo Avenue downtown (a wide,
// level street between towers and shops) with three cars parked at the kerb.
head += `\n    <script>window.__ISLA_PARAMS__ = "demo=1&weapons=all&spawn=156.2,-252.3,1.571&vehicle=solano_vela,vantor_ridgeback,marlow_stallion_gt";</script>`;
if (mapFile) {
  const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'));
  const missing = Object.values(names).filter((p) => !map[p]);
  if (missing.length) throw new Error(`no address in ${mapFile} for: ${missing.join(', ')}`);
  head += `\n    <script>window.__ISLA_ASSETS__ = ${JSON.stringify(map).replace(/</g, '\\u003c')};</script>`;
  // Only the .glb files leave the page folder: other files under models/ (the people kit's
  // kit.json and textures) are served from it like any texture.
  for (const p of Object.values(names)) fs.rmSync(path.join(out, p));
  (function prune(dir) {
    for (const f of fs.readdirSync(dir)) if (fs.statSync(path.join(dir, f)).isDirectory()) prune(path.join(dir, f));
    if (fs.readdirSync(dir).length === 0) fs.rmdirSync(dir);
  })(path.join(out, 'models'));
}
fs.writeFileSync(path.join(out, 'index.html'), html.replace(title, head));

const size = (dir) => fs.readdirSync(dir, { recursive: true }).reduce((s, f) => { const st = fs.statSync(path.join(dir, f)); return s + (st.isFile() ? st.size : 0); }, 0);
console.log(`demo: ${(size(out) / 1048576).toFixed(1)} MiB in ${out}; ${Object.keys(names).length} models, ${(size(models) / 1048576).toFixed(1)} MiB in ${models}${mapFile ? ' (kept out of the page folder)' : ''}`);
