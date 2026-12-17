import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, host: true, strictPort: true },
  preview: { port: 4173, strictPort: true },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    // Safari 16.0-16.3 (the iPhone 14 shipped with 16.0) parse ES2022 but not class static
    // blocks, which three.js uses; naming it lowers them.
    target: ['es2022', 'safari16'],
    outDir: 'dist/client',
    sourcemap: true,
    chunkSizeWarningLimit: 6000,
  },
  worker: { format: 'es' },
});
