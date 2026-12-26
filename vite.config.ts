import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: process.env.GITHUB_PAGES === 'true' ? '/puzzlo/' : '/',
  test: {
    environment: 'node',
    restoreMocks: true,
  },
});
