import { defineConfig } from 'vite';

export default defineConfig({
  server: { port: 5173, host: true, strictPort: true },
  preview: { port: 4173, strictPort: true },
  oxc: { jsx: { runtime: 'automatic', importSource: 'preact' } },
  build: {
    target: 'es2022',
    outDir: 'dist/client',
    sourcemap: true,
    chunkSizeWarningLimit: 6000,
  },
  worker: { format: 'es' },
});
