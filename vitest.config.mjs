import {defineConfig} from 'vitest/config';

export default defineConfig({
  test: {
    include: ['plugins/**/*.test.js', 'start/**/*.test.js', 'scripts/**/*.test.js'],
    environment: 'node',
  },
});
