import { defineConfig } from 'vitest/config';

// One real Postgres is shared by every suite, so files must run one at a time.
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    fileParallelism: false,
    pool: 'forks',
    poolOptions: { forks: { singleFork: true } },
    testTimeout: 20000,
    hookTimeout: 30000,
    globalSetup: ['tests/helpers/globalSetup.ts'],
    env: {
      NODE_ENV: 'test',
      LLM_PROVIDER: 'mock',
      AGENT_TOKEN: 'agent-test-token',
      MANAGER_TOKEN: 'manager-test-token',
      LOG_LEVEL: 'error',
    },
  },
});
