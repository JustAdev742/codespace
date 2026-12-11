// Bundle the match server into one file: dist/server/main.js runs with plain
// `node`, no TypeScript tooling and no node_modules needed. The Postgres driver
// is bundled too; HEIST_SERVER_OUT writes the bundle somewhere else (tests).
import { build } from "esbuild";

await build({
  entryPoints: ["src/server/main.ts"],
  outfile: process.env.HEIST_SERVER_OUT ?? "dist/server/main.js",
  bundle: true,
  platform: "node",
  format: "esm",
  target: "node20",
  sourcemap: true,
  // optional native speed-ups that ws and pg load only if present
  external: ["bufferutil", "utf-8-validate", "pg-native"],
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
  logLevel: "info",
});
