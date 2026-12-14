import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['shared/test/**/*.test.ts', 'app/src/**/*.test.ts', 'scripts/**/*.test.ts'], testTimeout: 60000 } });
