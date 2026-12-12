import type { Express } from 'express';
import type { Pool } from 'pg';
import { buildApp, type AppDeps } from '../../src/app';
import { JobRunner } from '../../src/eval/jobs';
import type { LlmProvider } from '../../src/llm/types';
import { makeDeps } from './ai';

export const AGENT = 'agent-test-token';
export const MANAGER = 'manager-test-token';

export const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });

export function makeApp(pool: Pool, opts: { provider?: LlmProvider; executor?: AppDeps['executor'] } = {}): Express {
  return makeAppWithJobs(pool, opts).app;
}

export function makeAppWithJobs(pool: Pool, opts: { provider?: LlmProvider; executor?: AppDeps['executor'] } = {}) {
  const ai = makeDeps(pool, opts.provider);
  const jobs = new JobRunner(ai, 60);
  const app = buildApp({
    ai,
    jobs,
    tokens: { agent: AGENT, manager: MANAGER },
    executor: opts.executor,
  });
  return { app, jobs };
}
