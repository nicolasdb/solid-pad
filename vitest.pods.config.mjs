import {defineConfig} from 'vitest/config';

// Against a throwaway Community Solid Server with a cast (test/pods/): slower than `npm test`,
// needs no network, nothing left behind. Not run in `npm test`.
export default defineConfig({
  test: {
    include: ['test/pods/**/*.test.mjs'],
    environment: 'node',
    globalSetup: ['test/pods/global-setup.mjs'],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
