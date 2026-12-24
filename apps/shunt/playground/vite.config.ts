import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // The physics package loads its .wasm next to itself, so it must not be pre-bundled.
  optimizeDeps: { exclude: ['shunt-physics'] },
  worker: { format: 'es' },
  // Isolated pages get a finer clock, which the cost display of the side-by-side view needs.
  server: { fs: { allow: ['..'] }, headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  preview: { headers: { 'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp' } },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, rollupOptions: { input: { main: 'index.html' } } },
});
