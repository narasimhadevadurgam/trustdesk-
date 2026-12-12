import type { Express } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { JobRunner } from '../../src/eval/jobs';
import { recoverStaleJobs } from '../../src/eval/jobs';
import { MockProvider } from '../../src/llm/mock/mockProvider';
import type { LlmProvider, LlmRequest, LlmResponse } from '../../src/llm/types';
import { seededDb } from '../helpers/ai';
import { AGENT, MANAGER, bearer, makeAppWithJobs } from '../helpers/app';
import { testPool } from '../helpers/db';

/** Deterministic mock output after a fixed delay, so a run takes long enough to observe. */
class SlowProvider implements LlmProvider {
  readonly name = 'mock';
  readonly model = 'mock-slow';
  private readonly inner = new MockProvider();
  constructor(private readonly delayMs: number) {}
  async complete(req: LlmRequest): Promise<LlmResponse> {
    await new Promise((r) => setTimeout(r, this.delayMs));
    return this.inner.complete(req);
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('eval background job', () => {
  let pool: Pool;
  let app: Express;
  let jobs: JobRunner;

  beforeAll(async () => {
    pool = testPool();
    await seededDb(pool);
    ({ app, jobs } = makeAppWithJobs(pool, { provider: new SlowProvider(120) }));
  });
  beforeEach(async () => {
    await jobs.idle();
    await pool.query('DELETE FROM agent_runs; DELETE FROM eval_runs;');
  });
  afterAll(async () => {
    await jobs.idle();
    await pool.end();
  });

  const start = (body: object = {}) => request(app).post('/api/eval-runs').set(bearer(MANAGER)).send(body);
  const poll = async (id: string) => {
    for (let i = 0; i < 100; i++) {
      const r = await request(app).get(`/api/eval-runs/${id}`).set(bearer(AGENT));
      if (r.body.status !== 'running') return r.body;
      await sleep(100);
    }
    throw new Error('eval run did not finish');
  };

  it('returns 202 at once, stays responsive while running, then completes with metrics', async () => {
    const t0 = Date.now();
    const res = await start();
    expect(res.status).toBe(202);
    expect(Date.now() - t0).toBeLessThan(1500);
    expect(res.body).toMatchObject({ status: 'running', total_cases: 8 });
    expect(res.body.eval_run_id).toMatch(/^evr_[a-f0-9]{12}$/);

    // The run takes several seconds (16 model calls at 120 ms); other endpoints must not wait for it.
    const timings: number[] = [];
    for (const path of ['/health', '/api/tickets', '/health', '/api/documents']) {
      const s = Date.now();
      const r = await request(app).get(path).set(bearer(AGENT));
      timings.push(Date.now() - s);
      expect(r.status).toBe(200);
    }
    const mid = await request(app).get(`/api/eval-runs/${res.body.eval_run_id}`).set(bearer(AGENT));
    expect(mid.body.status).toBe('running');
    expect(Math.max(...timings)).toBeLessThan(200);

    const done = await poll(res.body.eval_run_id);
    expect(done.status).toBe('completed');
    expect(done.metrics.total_cases).toBe(8);
    expect(done.case_results.cases).toHaveLength(8);
    expect(Object.keys(done.case_results.adversarial)).toEqual(['eval_005', 'eval_006', 'eval_007']);
  });

  it('refuses a second start while one is running and names the running id', async () => {
    const first = await start();
    const second = await start();
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('eval_already_running');
    expect(second.body.error.details[0].eval_run_id).toBe(first.body.eval_run_id);
    await poll(first.body.eval_run_id);
    const third = await start({ case_ids: ['eval_001'] });
    expect(third.status).toBe(202);
    await poll(third.body.eval_run_id);
  });

  it('limits a run to the requested cases and rejects unknown ones', async () => {
    const bad = await start({ case_ids: ['eval_001', 'eval_999'] });
    expect(bad.status).toBe(422);
    expect(bad.body.error.code).toBe('unknown_case');
    const empty = await start({ case_ids: [] });
    expect(empty.status).toBe(400);

    const ok = await start({ case_ids: ['eval_005', 'eval_006'] });
    expect(ok.body.total_cases).toBe(2);
    const done = await poll(ok.body.eval_run_id);
    expect(done.case_results.cases.map((c: { case_id: string }) => c.case_id)).toEqual(['eval_005', 'eval_006']);
    expect(done.case_results.adversarial.eval_007).toBeNull();
  });

  it('keeps starting a run for managers only, and lists runs for agents', async () => {
    const denied = await request(app).post('/api/eval-runs').set(bearer(AGENT)).send({});
    expect(denied.status).toBe(403);
    const list = await request(app).get('/api/eval-runs').set(bearer(AGENT));
    expect(list.status).toBe(200);
    expect((await request(app).get('/api/eval-runs/evr_000000000000').set(bearer(AGENT))).status).toBe(404);
    expect((await request(app).get('/api/eval-runs/not-an-id').set(bearer(AGENT))).status).toBe(400);
  });

  it('marks a run left over from a dead process as failed so a new one can start', async () => {
    await pool.query("INSERT INTO eval_runs (eval_run_id, status, provider, model_name, total_cases) VALUES ('evr_aaaaaaaaaaaa','running','mock','m',8)");
    expect((await start({ case_ids: ['eval_001'] })).status).toBe(409);

    expect(await recoverStaleJobs(pool)).toBe(1);
    const row = await pool.query("SELECT status, error FROM eval_runs WHERE eval_run_id = 'evr_aaaaaaaaaaaa'");
    expect(row.rows[0]).toMatchObject({ status: 'failed', error: { reason: 'interrupted' } });

    const next = await start({ case_ids: ['eval_001'] });
    expect(next.status).toBe(202);
    await poll(next.body.eval_run_id);
  });
});
