import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import type { JobRunner } from '../../eval/jobs';
import { NotFoundError } from '../../errors';
import { requireManager } from '../auth';
import { ID, parse, pathId } from '../validate';

const startSchema = z.strictObject({ case_ids: z.array(z.string().min(1).max(64)).min(1).max(50).optional() });

export function evalRunRoutes(pool: Pool, jobs: JobRunner): Router {
  const r = Router();

  r.post('/', requireManager, async (req, res) => {
    const { case_ids } = parse(startSchema, req.body ?? {}, 'body');
    res.status(202).json(await jobs.start(case_ids));
  });

  r.get('/', async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT eval_run_id, status, provider, model_name, started_at, completed_at, total_cases,
              metrics->'cases_passed' AS cases_passed
         FROM eval_runs ORDER BY started_at DESC, eval_run_id LIMIT 50`,
    );
    res.json({ eval_runs: rows });
  });

  r.get('/:id', async (req, res) => {
    const id = pathId(req.params.id, ID.evalRun, 'id');
    const { rows } = await pool.query('SELECT * FROM eval_runs WHERE eval_run_id = $1', [id]);
    if (!rows[0]) throw new NotFoundError('Eval run');
    res.json(rows[0]);
  });
  return r;
}
