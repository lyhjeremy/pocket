import { defineConfig, devices } from '@playwright/test';

// Browser tests run against a Worker with the AI mocked and its own local database (see e2e/README.md).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: 2, // wrangler dev's proxy has crashed under more parallel load
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: 'http://localhost:5174/pocket/', trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'chromium-390', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
    { name: 'webkit-390', use: { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      command: 'cd worker && WRANGLER_SEND_METRICS=false npx wrangler d1 migrations apply pocket-test -c wrangler.test.toml --local --persist-to .wrangler/e2e && WRANGLER_SEND_METRICS=false npx wrangler dev -c wrangler.test.toml --port 8788 --ip 127.0.0.1 --inspector-port 9330 --persist-to .wrangler/e2e --var AI_MODE:mock --var TEST_NO_LIMITS:1 --var DEV_ROUTES:0 --var ALLOWED_ORIGINS:http://localhost:5174',
      url: 'http://127.0.0.1:8788/api/health',
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: 'cd app && VITE_API=http://127.0.0.1:8788 npx vite --port 5174 --strictPort --host localhost',
      url: 'http://localhost:5174/pocket/',
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
