import { defineConfig } from 'vitest/config';

export default defineConfig({
  // Nothing in a test is kept for a second visit, so it doesn't matter what the clay is called.
  resolve: { alias: { 'virtual:clay': new URL('./tests/help/clay.ts', import.meta.url).pathname } },
  // One page is played for night after night, and nothing from one of them may turn up in the next. So nothing is
  // cleared away between these either: if anything did leak, this is where it would show. It is also a good deal quicker.
  test: { include: ['tests/**/*.test.ts'], testTimeout: 60000, isolate: false },
});
