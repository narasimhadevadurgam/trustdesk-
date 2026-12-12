import type { Pool } from 'pg';
import type { AiDeps } from './ai/deps';
import type { Config } from './config';
import { createLlmClient } from './llm/factory';
import type { LlmProvider } from './llm/types';
import { HybridRetriever } from './retrieval/retriever';

/** Wires the AI pipeline dependencies once; the server, the eval CLI and tests share it. */
export function createAiDeps(cfg: Config, pool: Pool, provider?: LlmProvider): AiDeps {
  return {
    pool,
    retriever: new HybridRetriever(pool),
    llm: createLlmClient(cfg, provider),
    secrets: [cfg.OPENROUTER_API_KEY, cfg.AGENT_TOKEN, cfg.MANAGER_TOKEN].filter((s) => s.length > 0),
    maxCallsPerRun: cfg.LLM_MAX_CALLS_PER_RUN,
  };
}
