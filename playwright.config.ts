import { defineConfig, devices } from '@playwright/test';

// E2E_API_PORT and E2E_WEB_PORT let several runs share one machine (each gets its own database too).
const API = Number(process.env.E2E_API_PORT || 8788);
const WEB = Number(process.env.E2E_WEB_PORT || 5174);
const INSPECT = API + 1000;
const DB = `.wrangler/e2e-${API}`;

// Browser tests run against a Worker with the AI mocked and its own local database (see e2e/README.md).
export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: 2, // wrangler dev's proxy has crashed under more parallel load
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: { baseURL: `http://localhost:${WEB}/pocket/`, trace: 'retain-on-failure' },
  projects: [
    { name: 'chromium-desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1280, height: 800 } } },
    { name: 'chromium-390', use: { ...devices['Pixel 7'], viewport: { width: 390, height: 844 } } },
    { name: 'webkit-390', use: { ...devices['iPhone 15'], viewport: { width: 390, height: 844 } } },
  ],
  webServer: [
    {
      command: `cd worker && WRANGLER_SEND_METRICS=false npx wrangler d1 migrations apply pocket-test -c wrangler.test.toml --local --persist-to ${DB} && WRANGLER_SEND_METRICS=false npx wrangler dev -c wrangler.test.toml --port ${API} --ip 127.0.0.1 --inspector-port ${INSPECT} --persist-to ${DB} --var AI_MODE:mock --var TEST_NO_LIMITS:1 --var DEV_ROUTES:0 --var ALLOWED_ORIGINS:http://localhost:${WEB}`,
      url: `http://127.0.0.1:${API}/api/health`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
    {
      command: `cd app && VITE_API=http://127.0.0.1:${API} npx vite --port ${WEB} --strictPort --host localhost`,
      url: `http://localhost:${WEB}/pocket/`,
      reuseExistingServer: true,
      timeout: 120_000,
    },
  ],
});
