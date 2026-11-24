import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    env: {
      NODE_ENV: 'test',
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? 'postgres://postgres@localhost:5433/pesaflex_test?host=/tmp',
      CORS_ORIGINS: 'http://localhost:5173',
      DARAJA_MODE: 'simulate',
      DARAJA_SIM_DELAY_MS: '0',
      DARAJA_CALLBACK_TOKEN: 'test-callback-token-0123456789abcdef',
    },
    fileParallelism: false,
    testTimeout: 30_000,
    coverage: { provider: 'v8', include: ['src/**/*.ts'], exclude: ['src/db/seed.ts', 'src/index.ts'], reporter: ['text', 'json-summary'] },
    hookTimeout: 60_000,
  },
});
