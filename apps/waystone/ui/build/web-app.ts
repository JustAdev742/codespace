// The web build's extras (vite build --mode web):
//
// - the files it serves itself: llama.cpp's two WebAssembly builds, the two builds with the
//   expert pager (engine/web, for models read from storage), the phone catalog, the icons and the
//   web app manifest;
// - the tags that make it installable on an iPhone (Safari: Share, Add to Home Screen) and the
//   Content-Security-Policy that keeps it off plain-http hosts other than this device;
// - the service worker, generated after the bundle is written, with the SHA-256 of every file it
//   will store, so each version of the app is stored whole or not at all;
// - 404.html, a copy of the page: static hosts such as Render and GitHub Pages answer an address
//   they have no file for (such as /chat/abc, opened before the service worker is installed) with
//   that file, and the app opens.
//
// None of this is in the desktop build: the desktop server serves the interface itself.

import { createHash } from 'node:crypto';
import { copyFileSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { brotliDecompressSync } from 'node:zlib';
import { join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'vite';
import { toWebCatalog, type CatalogModel } from '../src/local/catalog.ts';
import type { PrecacheEntry, SwManifest } from '../src/web/sw-core.ts';

const fromUi = (path: string) => fileURLToPath(new URL(`../${path}`, import.meta.url));

/**
 * Where the page may connect: its own site, Hugging Face (and its download servers), and, for the
 * services a user adds themselves (src/local/remote.ts), any https address or a server on this
 * device. The app sends nothing to a service until the user chooses it for a conversation; the
 * policy cannot name hosts the user has not typed yet.
 */
export const CONNECT_POLICY = "connect-src 'self' https: http://localhost:* http://127.0.0.1:*";

/** "/codespace/app" or "codespace/app/" → "/codespace/app/"; empty → "/". */
export function sitePath(base: string | undefined): string {
  const trimmed = (base ?? '/').trim().replace(/^\.?\/*/, '').replace(/\/*$/, '');
  return trimmed ? `/${trimmed}/` : '/';
}

export interface Colours {
  light: { bg: string; surface: string };
  dark: { bg: string; surface: string };
}

/** The ground and pane colours of both themes, read from the design tokens (one source of truth). */
export function tokenColours(css: string): Colours {
  const all = (name: string) => [...css.matchAll(new RegExp(`--${name}:\\s*(#[0-9a-fA-F]{6})\\b`, 'g'))].map((m) => m[1]!.toLowerCase());
  const bg = all('bg');
  const surface = all('surface');
  if (bg.length < 2 || surface.length < 2) throw new Error('tokens.css: expected --bg and --surface for both themes');
  return { light: { bg: bg[0]!, surface: surface[0]! }, dark: { bg: bg[1]!, surface: surface[1]! } };
}

export function webManifest(base: string, colours: Colours): Record<string, unknown> {
  return {
    id: base,
    name: 'Waystone',
    short_name: 'Waystone',
    description: 'A local-first AI assistant. Open language models run on this device, in the browser: no account, no cloud, no telemetry.',
    lang: 'en',
    dir: 'ltr',
    start_url: base,
    scope: base,
    display: 'standalone',
    orientation: 'any',
    background_color: colours.light.bg,
    theme_color: colours.light.surface,
    categories: ['productivity', 'utilities'],
    icons: [
      { src: `${base}icons/icon-192.png`, sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: `${base}icons/icon-maskable-192.png`, sizes: '192x192', type: 'image/png', purpose: 'maskable' },
      { src: `${base}icons/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

/** Where the build serves the expert-pager engine, relative to the base. */
export const PAGER_WASM = { main: 'wllama/wllama-pager.wasm', compat: 'wllama/wllama-pager-compat.wasm' } as const;

const ICONS = ['apple-touch-icon.png', 'icon-192.png', 'icon-512.png', 'icon-maskable-192.png', 'icon-maskable-512.png'];

/** Files the web build serves itself, by path under the base. */
function webFiles(base: string, colours: Colours): Record<string, () => Buffer | string> {
  const files: Record<string, () => Buffer | string> = {
    'wllama/wllama.wasm': () => readFileSync(fromUi('node_modules/@wllama/wllama/esm/wasm/wllama.wasm')),
    // The build Safari needs; without this file wllama would fetch it from a CDN.
    'wllama/wllama-compat.wasm': () => readFileSync(fromUi('node_modules/@wllama/wllama-compat/wasm/wllama.wasm')),
    // The same two builds with the expert pager and the layer streamer (engine/build-web-engine.sh), stored compressed in
    // the repository. Only a model that reads its weights from storage (catalog `engine: 'pager'`) loads them.
    [PAGER_WASM.main]: () => brotliDecompressSync(readFileSync(fromUi('../engine/web/wllama-pager.wasm.br'))),
    [PAGER_WASM.compat]: () => brotliDecompressSync(readFileSync(fromUi('../engine/web/wllama-pager-compat.wasm.br'))),
    'catalog.json': () => {
      const raw = JSON.parse(readFileSync(fromUi('../models/catalog.json'), 'utf8')) as { version?: number; updated?: string; models: CatalogModel[] };
      return `${JSON.stringify(toWebCatalog(raw), null, 2)}\n`;
    },
    'manifest.webmanifest': () => `${JSON.stringify(webManifest(base, colours), null, 2)}\n`,
  };
  for (const icon of ICONS) files[`icons/${icon}`] = () => readFileSync(fromUi(`web/icons/${icon}`));
  return files;
}

const TYPES: Record<string, string> = {
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.png': 'image/png',
};

/** Every file of a build directory, relative and with forward slashes. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (at: string) => {
    for (const name of readdirSync(at)) {
      const path = join(at, name);
      if (statSync(path).isDirectory()) walk(path);
      else out.push(relative(dir, path).split(sep).join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** Raster images. A CDN may re-encode them: Render's CDN (Cloudflare Polish) recompresses PNG
 *  files after their first requests, so the bytes a device gets need not be the build's. */
const REENCODED = /\.(?:png|jpe?g|gif|webp|avif)$/i;

/** What the service worker stores: everything the app needs, nothing it does not. Images are
 *  network-first, like the catalog: checked against a hash, one re-encoded icon would keep
 *  every device from installing the version. */
export function precacheManifest(files: { path: string; sha256: string; bytes: number }[], buildLabel: string, csp: string): SwManifest {
  const keep = files.filter((file) => !file.path.startsWith('.vite/') && file.path !== 'sw.js' && file.path !== '404.html' && !file.path.endsWith('.map'));
  const byPath = new Map(keep.map((file) => [file.path, file]));
  const main = byPath.get('wllama/wllama.wasm');
  const compat = byPath.get('wllama/wllama-compat.wasm');
  if (!main || !compat) throw new Error('The web build has no llama.cpp WebAssembly files.');
  // Fetched (and checked) only when a model needs it, then kept: most devices never load it.
  const pagerMain = byPath.get(PAGER_WASM.main);
  const pagerCompat = byPath.get(PAGER_WASM.compat);
  const pager = pagerMain && pagerCompat ? { main: pagerMain, compat: pagerCompat } : undefined;
  if (!byPath.has('index.html')) throw new Error('The web build has no index.html.');
  const networkFirst = ['catalog.json', ...keep.filter((file) => REENCODED.test(file.path)).map((file) => file.path)].filter((path) => byPath.has(path));
  const shell: PrecacheEntry[] = keep.filter((file) => file !== main && file !== compat && file !== pagerMain && file !== pagerCompat && !networkFirst.includes(file.path));
  const version = createHash('sha256')
    .update(JSON.stringify({ build: buildLabel, files: keep.map((file) => [file.path, file.sha256]) }))
    .digest('hex')
    .slice(0, 16);
  return { version, build: buildLabel, shell, wasm: { main, compat }, ...(pager ? { pager } : {}), networkFirst, csp };
}

export interface WebAppOptions {
  /** The path the app is served under, e.g. "/codespace/app/". */
  base: string;
  /** Shown in Settings and stored in the service worker, e.g. "0.4.0 (a1b2c3d)". */
  buildLabel: string;
}

export function waystoneWebApp(options: WebAppOptions): Plugin {
  const base = sitePath(options.base);
  const colours = tokenColours(readFileSync(fromUi('src/styles/tokens.css'), 'utf8'));
  const files = webFiles(base, colours);
  let outDir = fromUi('dist-web');
  return {
    name: 'waystone:web-app',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0]!;
        const path = (url.startsWith(base) ? url.slice(base.length) : url).replace(/^\/+/, '');
        const file = files[path];
        if (!file) return next();
        res.setHeader('Content-Type', TYPES[path.slice(path.lastIndexOf('.'))] ?? 'application/octet-stream');
        res.end(file());
      });
    },
    generateBundle() {
      for (const [fileName, read] of Object.entries(files)) this.emitFile({ type: 'asset', fileName, source: read() });
    },
    transformIndexHtml: {
      order: 'post',
      handler(html) {
        // The page's colour around the app (status bar, toolbars): the top bar's own colour.
        const themed = html
          .replace(/(<meta name="theme-color" media="\(prefers-color-scheme: light\)" content=")[^"]*"/, `$1${colours.light.surface}"`)
          .replace(/(<meta name="theme-color" media="\(prefers-color-scheme: dark\)" content=")[^"]*"/, `$1${colours.dark.surface}"`)
          .replace(/<noscript>[\s\S]*?<\/noscript>/, "<noscript>Waystone needs JavaScript. It runs language models in this browser; nothing you type leaves this device.</noscript>");
        return {
          html: themed,
          tags: [
            { tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: CONNECT_POLICY }, injectTo: 'head-prepend' },
            { tag: 'meta', attrs: { name: 'description', content: 'Waystone: a local-first AI assistant. Language models run on this device, in the browser.' }, injectTo: 'head' },
            { tag: 'link', attrs: { rel: 'manifest', href: `${base}manifest.webmanifest` }, injectTo: 'head' },
            { tag: 'link', attrs: { rel: 'apple-touch-icon', sizes: '180x180', href: `${base}icons/apple-touch-icon.png` }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'application-name', content: 'Waystone' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'apple-mobile-web-app-title', content: 'Waystone' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'apple-mobile-web-app-capable', content: 'yes' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'mobile-web-app-capable', content: 'yes' }, injectTo: 'head' },
            // Dark text on the system's bar: readable over both themes. The page starts below it.
            { tag: 'meta', attrs: { name: 'apple-mobile-web-app-status-bar-style', content: 'default' }, injectTo: 'head' },
            { tag: 'meta', attrs: { name: 'format-detection', content: 'telephone=no' }, injectTo: 'head' },
          ],
        };
      },
    },
    writeBundle: {
      sequential: true,
      order: 'post',
      async handler() {
        // Asset addresses in the page are absolute (they start with the base), so the copy works
        // wherever the host serves it.
        copyFileSync(join(outDir, 'index.html'), join(outDir, '404.html'));
        const listed = listFiles(outDir).map((path) => {
          const bytes = readFileSync(join(outDir, path));
          return { path, sha256: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length };
        });
        const manifest = precacheManifest(listed, options.buildLabel, CONNECT_POLICY);
        await build({
          configFile: false,
          root: fromUi('.'),
          publicDir: false,
          logLevel: 'warn',
          mode: 'production',
          define: { __WAYSTONE_SW__: JSON.stringify(manifest) },
          build: {
            outDir,
            emptyOutDir: false,
            copyPublicDir: false,
            // Left readable: anyone can see what the worker does.
            minify: false,
            sourcemap: false,
            target: 'es2022',
            reportCompressedSize: false,
            lib: { entry: fromUi('src/web/sw.ts'), formats: ['iife'], name: 'WaystoneServiceWorker', fileName: () => 'sw.js' },
          },
        });
        const stored = [...manifest.shell, manifest.wasm.main].reduce((sum, file) => sum + file.bytes, 0);
        this.info?.(`sw.js: version ${manifest.version}, ${manifest.shell.length} shell files; ${(stored / 1048576).toFixed(1)} MB stored on a device with the main build`);
      },
    },
  };
}
