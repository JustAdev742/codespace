import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  build: {
    target: 'es2023',
    chunkSizeWarningLimit: 4096,
    rolldownOptions: {
      output: {
        manualChunks(id: string) {
          if (id.includes('node_modules/three')) return 'three';
          if (id.includes('rapier3d')) return 'rapier';
          return undefined;
        },
      },
    },
  },
  server: { port: 5178, strictPort: true },
  test: { include: ['tests/**/*.test.ts'], environment: 'node', testTimeout: 30000 },
});
