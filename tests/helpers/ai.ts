import path from 'node:path';
import type { Pool } from 'pg';
import type { AiDeps } from '../../src/ai/deps';
import { projectRoot } from '../../src/config';
import { LlmClient } from '../../src/llm/client';
import { MockProvider } from '../../src/llm/mock/mockProvider';
import type { LlmProvider } from '../../src/llm/types';
import { HybridRetriever } from '../../src/retrieval/retriever';
import { seed } from '../../src/seed/seed';
import { freshMigratedDb } from './db';

export async function seededDb(pool: Pool): Promise<void> {
  await freshMigratedDb(pool);
  await seed(pool, path.join(projectRoot, 'data'));
}

export function makeDeps(pool: Pool, provider: LlmProvider = new MockProvider()): AiDeps {
  return {
    pool,
    retriever: new HybridRetriever(pool),
    llm: new LlmClient(provider, { timeoutMs: 5000, maxRetries: 1, maxOutputTokens: 700, sleep: async () => undefined }),
    secrets: ['agent-test-token', 'manager-test-token'],
    maxCallsPerRun: 6,
  };
}
