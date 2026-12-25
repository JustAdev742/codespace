import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Nothing in a test is kept for a second visit, so it doesn't matter what the clay is called.
  resolve: { alias: { 'virtual:clay': new URL('./tests/help/clay.ts', import.meta.url).pathname } },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000 },
});
