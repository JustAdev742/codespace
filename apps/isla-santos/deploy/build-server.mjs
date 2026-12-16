#!/usr/bin/env node
/**
 * Bundle the game server for deployment (run from anywhere: `node deploy/build-server.mjs`).
 *
 *   dist/server/main.mjs      the server (src/server/main.ts)
 *   dist/server/db-cli.mjs    database admin CLI (src/server/db/cli.ts)
 *   dist/server/migrations/   SQL migrations (migrate.ts reads them next to the bundle)
 *
 * Every npm package the server uses is bundled in, so the bundle runs from an empty directory
 * with nothing but Node 22 (the runtime image copies dist/server and nothing else).
 * Source maps are emitted and enabled at runtime (node --enable-source-maps) so production
 * stack traces point at the TypeScript sources.
 */
import { build } from 'esbuild';
import { cpSync, mkdirSync, readdirSync, rmSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'dist', 'server');

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const t0 = performance.now();
await build({
  entryPoints: { main: join(root, 'src/server/main.ts'), 'db-cli': join(root, 'src/server/db/cli.ts') },
  outdir: out,
  outExtension: { '.js': '.mjs' },
  bundle: true,
  // no code splitting: migrate.ts locates the SQL files relative to its own module URL, so
  // it must end up in a file directly inside dist/server (each entry carries its own copy)
  platform: 'node',
  format: 'esm',
  target: 'node22',
  // npm packages are bundled too, so the runtime image needs no node_modules at all.
  // pg-native is pg's optional native driver (never loaded unless asked for).
  external: ['pg-native'],
  // CommonJS packages (pg, ioredis, pino) call require() for Node built-ins
  banner: { js: "import { createRequire as __islaCreateRequire } from 'node:module'; const require = __islaCreateRequire(import.meta.url);" },
  sourcemap: true,
  tsconfig: join(root, 'tsconfig.server.json'),
  logLevel: 'warning',
});
cpSync(join(root, 'src/server/db/migrations'), join(out, 'migrations'), { recursive: true });

const files = [];
const walk = (dir) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else files.push([p.slice(out.length + 1), statSync(p).size]);
  }
};
walk(out);
for (const [f, size] of files.sort()) console.log(`  ${f.padEnd(48)} ${(size / 1024).toFixed(1).padStart(8)} KiB`);
console.log(`[build-server] dist/server built in ${Math.round(performance.now() - t0)} ms`);
