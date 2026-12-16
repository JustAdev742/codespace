import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

/**
 * Integration tests: real server (HTTP + WebSocket + tick loop) in-process, real PostgreSQL
 * and Redis (tools/dev-services.sh up), several headless WebSocket clients per test.
 *
 *   npx vitest run --config tests/integration/vitest.config.ts
 *
 * Each file starts its own server on its own port (8795+) with its own database schema and
 * Redis key prefix, so files run in parallel.
 */
export default defineConfig({
  root: fileURLToPath(new URL('../..', import.meta.url)),
  test: {
    include: ['tests/integration/**/*.test.ts'],
    environment: 'node',
    testTimeout: 30_000,
    hookTimeout: 60_000,
    pool: 'forks',
  },
});
