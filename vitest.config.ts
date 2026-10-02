import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    env: {
      // Each server gets a clean schema push, even when the schema didn't change between them
      PAYLOAD_DROP_DATABASE: 'true',
      PAYLOAD_FORCE_DRIZZLE_PUSH: 'true',
    },
    environment: 'node',
    fileParallelism: false,
    hookTimeout: 120_000,
    include: ['test/**/*.spec.ts'],
    testTimeout: 60_000,
  },
})
