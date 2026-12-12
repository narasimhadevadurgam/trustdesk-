import type { Pool } from 'pg';
import type { AiDeps } from '../ai/deps';
import { UnprocessableError } from '../errors';
import { logger } from '../logger';
import { loadCases } from './cases';
import { createEvalRun, executeEvalRun } from './runner';

/** Starts evaluations in the background. State lives in eval_runs, so any request can poll it. */
export class JobRunner {
  private readonly active = new Set<Promise<unknown>>();

  constructor(
    private readonly deps: AiDeps,
    private readonly maxCalls: number,
  ) {}

  /** Validates the cases, records the run and returns at once; the work continues after the response. */
  async start(caseIds?: string[]): Promise<{ eval_run_id: string; status: 'running'; total_cases: number }> {
    const cases = await loadCases(this.deps.pool, caseIds);
    if (caseIds) {
      const known = new Set(cases.map((c) => c.case_id));
      const unknown = [...new Set(caseIds)].filter((id) => !known.has(id));
      if (unknown.length) throw new UnprocessableError('unknown_case', `Unknown case ids: ${unknown.join(', ')}`);
    }
    const id = await createEvalRun(this.deps.pool, this.deps.llm.providerName, this.deps.llm.model, cases.length);
    // Awaits inside are database or network I/O, so the event loop keeps serving other requests.
    const job = executeEvalRun(this.deps, id, cases, this.maxCalls)
      .catch((err) => logger.error('eval job failed', { eval_run_id: id, error: err instanceof Error ? err.name : 'unknown' }))
      .finally(() => this.active.delete(job));
    this.active.add(job);
    return { eval_run_id: id, status: 'running', total_cases: cases.length };
  }

  /** Resolves when every started job has finished. Tests use it before closing the pool. */
  async idle(): Promise<void> {
    await Promise.allSettled([...this.active]);
  }
}

/** A run left 'running' by a process that died can never finish; mark it so a new one can start. */
export async function recoverStaleJobs(pool: Pool): Promise<number> {
  const { rowCount } = await pool.query(
    `UPDATE eval_runs SET status = 'failed', completed_at = now(), error = '{"reason":"interrupted"}'::jsonb
      WHERE status = 'running'`,
  );
  return rowCount ?? 0;
}
