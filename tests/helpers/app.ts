import type { Express } from 'express';
import type { Pool } from 'pg';
import { buildApp, type AppDeps } from '../../src/app';
import type { LlmProvider } from '../../src/llm/types';
import { makeDeps } from './ai';

export const AGENT = 'agent-test-token';
export const MANAGER = 'manager-test-token';

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export function makeApp(pool: Pool, opts: { provider?: LlmProvider; executor?: AppDeps['executor'] } = {}): Express {
  return buildApp({
    ai: makeDeps(pool, opts.provider),
    tokens: { agent: AGENT, manager: MANAGER },
    executor: opts.executor,
  });
}
