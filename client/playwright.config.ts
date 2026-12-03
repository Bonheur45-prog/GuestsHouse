import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests: every role's first screen and the main journeys, on a phone (390px) and a
 * computer (1440px). They need the API and the demo company; `npm run e2e` starts both apps.
 * E2E_DATABASE_URL points at a database that has been migrated and seeded with the demo.
 */
const chrome = process.env.E2E_CHROME ? { launchOptions: { executablePath: process.env.E2E_CHROME } } : {};

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure', ...chrome },
  projects: [
    { name: 'phone', use: { ...devices['Desktop Chrome'], viewport: { width: 390, height: 844 }, ...chrome } },
    { name: 'computer', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 }, ...chrome } },
  ],
  webServer: [
    {
      command: 'npx tsx src/index.ts',
      cwd: '../server',
      url: 'http://localhost:4000/api/health',
      reuseExistingServer: !process.env.CI,
      env: {
        // A test server: no login limits (the tests log in many times) and emails kept in memory.
        NODE_ENV: 'test',
        PORT: '4000',
        DATABASE_URL: process.env.E2E_DATABASE_URL ?? '',
        JWT_SECRET: process.env.E2E_JWT_SECRET ?? 'e2e-only-secret-that-is-long-enough-to-pass-checks',
        CLIENT_ORIGINS: 'http://localhost:5173',
        COOKIE_SECURE: 'false',
        STORAGE_DIR: '/tmp/gh-e2e-storage',
        LOG_LEVEL: 'warn',
      },
    },
    {
      command: 'npx vite --port 5173 --strictPort --host localhost',
      url: 'http://localhost:5173',
      reuseExistingServer: !process.env.CI,
      env: { VITE_API_URL: 'http://localhost:4000' },
    },
  ],
});
