#!/usr/bin/env node
// Puts the web app into a GitHub Pages site, under a sub-path of that site. No workflow runs it: the
// published copy is a Render static site at the root of a host name of its own
// (apps/waystone/docs/WEB.md, "Publish it"). The end-to-end test uses its 404 page when the app is
// built for a sub-path.
//
//   node scripts/pages-site.mjs --site _site --app dist-web --out pages --site-base /codespace/ [--app-dir app]
//
// --site is the Jekyll build of the repository (the site Pages already serves), --app the web
// build (npm run build:web), --out a new folder for the result: the site, with the app in
// <out>/<app-dir>/. It refuses to overwrite anything of the site, and it refuses an app built for
// another path than <site-base><app-dir>/, because the app's pages, worker and manifest name
// their own path.
//
// GitHub Pages answers every address it has no file for with the 404.html at the root of the
// site, never with one in a sub-folder. So the app's own 404.html is not used here; the site's
// 404 page gets a few lines that send an address inside the app (such as /codespace/app/chat,
// opened before the app's service worker is installed) to the app's start page. Every other
// address gets the plain "Page not found" page: the app does not start, and nothing is stored.

import { createHash } from 'node:crypto';
import { cpSync, existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Pages refuses to publish more than this (its documented limit is 1 GB). */
export const PAGES_LIMIT_BYTES = 1024 ** 3;

const PATH = /^\/(?:[A-Za-z0-9._~-]+\/)*$/;

/** A site path with a slash at both ends ('/', '/codespace/'), or an error for anything else. */
export function sitePath(value, what = 'path') {
  const trimmed = String(value ?? '').trim();
  const path = `/${trimmed.replace(/^\/+/, '').replace(/\/+$/, '')}/`.replace(/^\/\/$/, '/');
  if (!PATH.test(path) || path.includes('/./') || path.includes('/../')) throw new Error(`The ${what} "${value}" is not a plain site path such as /codespace/.`);
  return path;
}

/** The path a web build was made for, read from its page: '/codespace/app/', or null. */
export function builtBase(indexHtml) {
  const entry = /<script[^>]+src="([^"]*?)assets\/[^"]+\.js"/.exec(indexHtml);
  return entry && entry[1].startsWith('/') ? entry[1] : null;
}

/** The script for the site's 404 page: an address inside the app goes to the app's start page. */
export function appRedirectScript(appBase) {
  const app = JSON.stringify(sitePath(appBase, 'app path'));
  return `(function () { var app = ${app}; var path = location.pathname; if (path.indexOf(app) === 0 && path !== app && path !== app + "index.html") { document.documentElement.setAttribute("data-opening", ""); location.replace(app); } })();`;
}

/** The value of a Content-Security-Policy script-src source for an inline script. */
export function scriptHash(script) {
  return `'sha256-${createHash('sha256').update(script, 'utf8').digest('base64')}'`;
}

/** The site's 404 page when the site has none of its own. */
export function notFoundPage({ siteBase, appBase }) {
  const site = sitePath(siteBase, 'site path');
  const app = sitePath(appBase, 'app path');
  const script = appRedirectScript(app);
  const policy = `default-src 'none'; script-src ${scriptHash(script)}; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<title>Page not found</title>
<script>${script}</script>
<style>
body { font: 17px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; max-width: 34rem; margin: 0 auto; padding: 4rem 1.25rem; color: #1f2328; background: #fff; }
a { color: #0b57d0; }
.opening, [data-opening] .missing { display: none; }
[data-opening] .opening { display: block; }
@media (prefers-color-scheme: dark) { body { color: #e6e6e6; background: #16181c; } a { color: #8ab4f8; } }
</style>
</head>
<body>
<main class="missing">
<h1>Page not found</h1>
<p>There is nothing at this address.</p>
<ul>
<li><a href="${site}">The site's front page</a></li>
<li><a href="${app}">Waystone, the web app</a></li>
</ul>
</main>
<main class="opening">
<p>Opening <a href="${app}">Waystone</a>…</p>
</main>
</body>
</html>
`;
}

/** The site's own 404 page with the redirect added at the top of its head. */
export function withAppRedirect(html, appBase) {
  const tag = `<script>${appRedirectScript(appBase)}</script>`;
  const head = /<head(?:\s[^>]*)?>/i.exec(html);
  if (head) return `${html.slice(0, head.index + head[0].length)}\n${tag}${html.slice(head.index + head[0].length)}`;
  return `${tag}\n${html}`;
}

function listFiles(dir, prefix = '') {
  const out = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    const rel = prefix ? `${prefix}/${name}` : name;
    if (statSync(path).isDirectory()) out.push(...listFiles(path, rel));
    else out.push({ path: rel, bytes: statSync(path).size });
  }
  return out;
}

/**
 * Copies the site and the app into `out`. Returns what was written. Throws, writing as little as
 * possible, when something does not fit: no site, an app built for another path, a site that
 * already has a folder where the app goes, or a result larger than Pages publishes.
 */
export function assemble({ site, app, out, siteBase, appDir = 'app' }) {
  const siteRoot = resolve(site);
  const appRoot = resolve(app);
  const outRoot = resolve(out);
  if (!/^[A-Za-z0-9._-]+$/.test(appDir) || appDir.startsWith('.')) throw new Error(`The app folder name "${appDir}" is not a plain folder name.`);
  const base = sitePath(siteBase, 'site path');
  const appBase = `${base}${appDir}/`;

  if (!existsSync(siteRoot) || !statSync(siteRoot).isDirectory()) throw new Error(`There is no site at ${siteRoot}. Build it first (actions/jekyll-build-pages).`);
  for (const file of ['index.html', 'sw.js', 'manifest.webmanifest']) {
    if (!existsSync(join(appRoot, file))) throw new Error(`${appRoot} has no ${file}: it is not a web build of Waystone (npm run build:web).`);
  }
  const built = builtBase(readFileSync(join(appRoot, 'index.html'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(appRoot, 'manifest.webmanifest'), 'utf8'));
  if (built !== appBase || manifest.start_url !== appBase || manifest.scope !== appBase) {
    throw new Error(`The app was built for ${built ?? 'the site root'} (manifest start_url ${manifest.start_url}), but this site would serve it at ${appBase}. Build it with VITE_BASE=${appBase}.`);
  }
  if (existsSync(join(siteRoot, appDir))) throw new Error(`The site already has ${appDir}/ (from the repository); the app would replace it. Choose another --app-dir.`);
  if (existsSync(outRoot) && readdirSync(outRoot).length > 0) throw new Error(`${outRoot} is not empty.`);

  cpSync(siteRoot, outRoot, { recursive: true });
  // Not .vite/ (the build's own manifest, for the end-to-end tests) or any other hidden file.
  cpSync(appRoot, join(outRoot, appDir), { recursive: true, filter: (from) => from === appRoot || !basename(from).startsWith('.') });

  const page404 = join(outRoot, '404.html');
  const siteHad404 = existsSync(page404);
  writeFileSync(page404, siteHad404 ? withAppRedirect(readFileSync(page404, 'utf8'), appBase) : notFoundPage({ siteBase: base, appBase }));

  const files = listFiles(outRoot);
  const bytes = files.reduce((sum, file) => sum + file.bytes, 0);
  if (bytes > PAGES_LIMIT_BYTES) throw new Error(`The site would be ${(bytes / 1048576).toFixed(0)} MB; GitHub Pages publishes at most 1 GB.`);
  const appFiles = files.filter((file) => file.path.startsWith(`${appDir}/`));
  return {
    appBase,
    files: files.length,
    bytes,
    appFiles: appFiles.length,
    appBytes: appFiles.reduce((sum, file) => sum + file.bytes, 0),
    page404: siteHad404 ? "the site's own 404.html, with the redirect into the app added" : 'a new 404.html (the site has none)',
  };
}

function parseArgs(argv) {
  const args = {};
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i];
    if (!flag.startsWith('--') || i + 1 >= argv.length) throw new Error(`Unexpected argument: ${flag}`);
    args[flag.slice(2)] = argv[++i];
  }
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    for (const required of ['site', 'app', 'out', 'site-base']) if (!args[required]) throw new Error(`--${required} is required.`);
    const summary = assemble({ site: args.site, app: args.app, out: args.out, siteBase: args['site-base'], appDir: args['app-dir'] ?? 'app' });
    console.log(`The app is at ${summary.appBase}: ${summary.appFiles} files, ${(summary.appBytes / 1048576).toFixed(1)} MB.`);
    console.log(`The whole site: ${summary.files} files, ${(summary.bytes / 1048576).toFixed(1)} MB. 404 page: ${summary.page404}.`);
  } catch (error) {
    console.error(`pages-site: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
