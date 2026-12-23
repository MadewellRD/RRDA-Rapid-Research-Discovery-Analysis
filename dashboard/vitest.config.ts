import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    globals: false,
    // jsdom form tests type character by character; the shared self-hosted
    // runner can run them well past the 5 s default under load.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
