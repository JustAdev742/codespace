import { defineConfig } from 'vite';
export default defineConfig({
  base: './',
  // The physics package loads its .wasm next to itself, so it must not be pre-bundled.
  optimizeDeps: { exclude: ['shunt-physics'] },
  server: { fs: { allow: ['..'] } },
  build: { target: 'es2022', chunkSizeWarningLimit: 2000, rollupOptions: { input: { main: 'index.html' } } },
});
