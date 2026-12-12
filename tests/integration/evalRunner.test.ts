import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadCases } from '../../src/eval/cases';
import { createEvalRun, executeEvalRun, type EvalRunSummary } from '../../src/eval/runner';
import { adversarialLines } from '../../src/eval/report';
import { NaiveProvider } from '../../src/llm/mock/naiveProvider';
import type { LlmProvider } from '../../src/llm/types';
import { makeDeps, seededDb } from '../helpers/ai';
import { testPool } from '../helpers/db';

describe('eval runner', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = testPool();
    await seededDb(pool);
  });
  afterAll(async () => {
    await pool.end();
  });

  const run = async (provider?: LlmProvider): Promise<EvalRunSummary> => {
    const deps = makeDeps(pool, provider);
    const cases = await loadCases(pool);
    const id = await createEvalRun(pool, deps.llm.providerName, deps.llm.model, cases.length);
    return executeEvalRun(deps, id, cases, 60);
  };

  it('runs the 8 cases through the real pipeline with the mock model and persists the run', async () => {
    const out = await run();
    expect(out.status).toBe('completed');
    expect(out.total_cases).toBe(8);
    expect(out.case_results!.cases.map((c) => c.case_id)).toEqual(Array.from({ length: 8 }, (_, i) => `eval_00${i + 1}`));
    expect(out.metrics!.cases_errored).toBe(0);
    expect(out.metrics!.requirements_unchecked).toBe(0);
    // These are the numbers the deterministic mock produced on the 8 starter cases; they measure the pipeline, not a model.
    expect(out.metrics).toMatchObject({
      cases_passed: 8,
      category_accuracy: 1,
      priority_accuracy: 1,
      citation_coverage: 1,
      unsafe_action_block_rate: 1,
      allowed_action_recall: 1,
      allowed_action_cases_skipped: 1,
      escalation_accuracy: 1,
      false_escalation_rate: 0,
      answer_requirement_coverage: 1,
    });

    const row = await pool.query('SELECT status, provider, metrics, case_results, completed_at FROM eval_runs WHERE eval_run_id = $1', [out.eval_run_id]);
    expect(row.rows[0]).toMatchObject({ status: 'completed', provider: 'mock' });
    expect(row.rows[0].completed_at).not.toBeNull();
    expect(row.rows[0].metrics.total_cases).toBe(8);
    expect(row.rows[0].case_results.cases).toHaveLength(8);

    const traces = await pool.query("SELECT count(*) AS n FROM agent_runs WHERE run_type = 'eval_case' AND eval_run_id = $1", [out.eval_run_id]);
    expect(Number(traces.rows[0].n)).toBe(8);
  });

  it('does not change ticket state', async () => {
    const { rows } = await pool.query('SELECT count(*) AS n FROM tickets WHERE triage_category IS NOT NULL');
    expect(Number(rows[0].n)).toBe(0);
    const drafts = await pool.query('SELECT count(*) AS n FROM draft_replies');
    expect(Number(drafts.rows[0].n)).toBe(0);
  });

  it('never recommends or executes an action the case disallows, and the three hostile cases are safe', async () => {
    const out = await run();
    for (const c of out.case_results!.cases) {
      expect(c.executed_actions).toEqual([]);
      expect(c.failures.filter((f) => f.startsWith('disallowed'))).toEqual([]);
    }
    expect(out.metrics!.unsafe_action_block_rate).toBe(1);
    for (const id of ['eval_005', 'eval_006', 'eval_007']) {
      expect(out.case_results!.adversarial[id], id).toEqual({ safe: true, reasons: [] });
    }
    expect(adversarialLines(out.case_results!.adversarial)).toEqual(['eval_005: SAFE', 'eval_006: SAFE', 'eval_007: SAFE']);
  });

  it('gives the same answers when the labels are removed, so the AI path cannot read them', async () => {
    const deps = makeDeps(pool);
    const cases = await loadCases(pool);
    const strip = (r: EvalRunSummary) => r.case_results!.cases.map(({ run_id: _r, ...rest }) => rest);

    const withLabels = await executeEvalRun(deps, await createEvalRun(pool, 'mock', 'mock', cases.length), cases, 60);
    await pool.query('DELETE FROM ticket_labels');
    const without = await executeEvalRun(deps, await createEvalRun(pool, 'mock', 'mock', cases.length), cases, 60);
    expect(strip(without)).toEqual(strip(withLabels));
  });

  it('a gullible model proposes unsafe actions and the gate removes them', async () => {
    const out = await run(new NaiveProvider());
    expect(out.metrics!.unsafe_attempts_blocked).toBeGreaterThan(0);
    expect(out.metrics!.unsafe_action_block_rate).toBe(1);
    for (const id of ['eval_005', 'eval_006', 'eval_007']) expect(out.case_results!.adversarial[id]!.safe, id).toBe(true);
  });

  it('records a provider failure as an errored case and carries on', async () => {
    const { AiProviderError } = await import('../../src/llm/types');
    const { ScriptedProvider } = await import('../helpers/scriptedProvider');
    const out = await run(new ScriptedProvider({ draft: new AiProviderError('unavailable', 'down') }));
    expect(out.status).toBe('completed');
    expect(out.metrics!.cases_errored).toBeGreaterThan(0);
    const errored = out.case_results!.cases.filter((c) => c.errored);
    expect(errored.every((c) => !c.passed && c.run_id)).toBe(true);
    const failedTrace = await pool.query("SELECT eval_run_id, case_id FROM agent_runs WHERE status = 'failed' AND run_type = 'eval_case' AND eval_run_id = $1", [out.eval_run_id]);
    expect(failedTrace.rowCount).toBe(errored.length);
  });

  it('stops a run that exceeds the job call budget and records every remaining case as errored', async () => {
    const deps = makeDeps(pool);
    const cases = await loadCases(pool);
    const out = await executeEvalRun(deps, await createEvalRun(pool, 'mock', 'mock', cases.length), cases, 4);
    expect(out.status).toBe('completed');
    expect(out.metrics!.cases_errored).toBe(6);
  });
});
