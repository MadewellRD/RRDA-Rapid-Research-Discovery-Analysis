import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/__tests__/**/*.test.ts'],
    // API tests cold-import the whole server module graph on their first
    // request; the shared self-hosted runner can take well over 10 s under load.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
