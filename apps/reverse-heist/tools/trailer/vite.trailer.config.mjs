// A second dev server for rendering the trailer: same app, no hot reload, so editing code
// while a long capture runs cannot reload the page under it.
import { fileURLToPath } from "node:url";
import { defineConfig, mergeConfig } from "vite";
import base from "../../vite.config";

export default mergeConfig(
  base,
  defineConfig({
    root: fileURLToPath(new URL("../..", import.meta.url)),
    server: { port: 5174, strictPort: true, hmr: false },
  }),
);
