import { defineConfig } from 'vitest/config';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';

export default defineConfig(async () => {
  const migrations = await readD1Migrations('./migrations');
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: './wrangler.test.toml' },
        // Pinned here so a developer's .dev.vars (live AI, local origins) never leaks into tests.
        miniflare: { bindings: { TEST_MIGRATIONS: migrations, AI_MODE: 'mock', DEV_ROUTES: '0', ALLOWED_ORIGINS: 'https://lyhjeremy.com,http://localhost:5173', IP_SALT_SEED: 'test' } },
      }),
    ],
    test: { include: ['test/**/*.test.ts'], setupFiles: ['./test/setup.ts'] },
  };
});
