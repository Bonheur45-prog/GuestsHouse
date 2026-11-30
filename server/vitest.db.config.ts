import { defineConfig } from 'vitest/config';

/**
 * Tests against a real PostgreSQL. TEST_DATABASE_URL must point at a server where the
 * user may create databases (a local Postgres, or the Postgres service in CI). Each run
 * makes its own throwaway database and a separate login without special rights, so
 * row-level security is really tested. It never touches the database in DATABASE_URL.
 */
export default defineConfig({
  test: {
    include: ['test/db/**/*.test.ts'],
    environment: 'node',
    globalSetup: ['test/db/globalSetup.ts'],
    setupFiles: ['test/db/setupEnv.ts'],
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
