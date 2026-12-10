import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    projects: [
      // No database or network needed. Runs everywhere: `npm test`.
      { test: { name: 'unit', include: ['tests/*.test.js'], globalSetup: ['tests/global-setup.js'] } },
      // Needs a real Postgres: `TEST_DATABASE_URL=... npm run test:integration`. Each test creates its own database.
      { test: { name: 'integration', include: ['tests/integration/*.test.js'], globalSetup: ['tests/global-setup.js'], testTimeout: 30_000, hookTimeout: 60_000 } },
    ],
    coverage: {
      include: ['src/**/*.js'],
      // Entry points run as child processes in tests (see tests/server.test.js, tests/migrate.test.js),
      // which in-process coverage cannot see.
      exclude: ['src/server.js', 'src/migrate.js', 'src/db/**'],
      reporter: ['text', 'html'],
      thresholds: { lines: 100, functions: 100, branches: 100, statements: 100 },
    },
  },
});
