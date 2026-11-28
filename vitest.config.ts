import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    // Fixture bundles are deliberately hostile content; never let a test
    // runner plugin transform or execute them.
    exclude: ['node_modules/**', 'dist/**', 'test/fixtures/**'],
    environment: 'node',
    testTimeout: 20_000,
  },
});
