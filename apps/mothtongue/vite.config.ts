import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, type Plugin } from 'vite';

const root = import.meta.dirname;
/** Looked up every time, so that a file added while the server is running counts as well. */
const files = (): string[] => [
  ...readdirSync(join(root, 'src/sculpt')).map((f) => join(root, 'src/sculpt', f)),
  ...['sim/noise', 'render/palette', 'render/textures'].map((f) => join(root, `src/${f}.ts`)),
];

/** A name for everything that decides what the sculptures look like, so a browser can keep them until it changes. */
function clay(): Plugin {
  const id = '\0virtual:clay';
  return {
    name: 'clay',
    resolveId: (s) => (s === 'virtual:clay' ? id : null),
    load(s) {
      if (s !== id) return null;
      const h = createHash('sha256');
      for (const f of files()) {
        this.addWatchFile(f);
        h.update(readFileSync(f));
      }
      return `export default ${JSON.stringify(h.digest('hex').slice(0, 16))};`;
    },
  };
}

export default defineConfig({
  // Relative paths, so the built game runs from any folder or static host.
  base: './',
  plugins: [clay()],
  build: { target: 'es2022', chunkSizeWarningLimit: 1500, sourcemap: false },
  worker: { format: 'es' },
});
