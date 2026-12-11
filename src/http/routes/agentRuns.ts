import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { getRun, listRuns } from '../../db/repos/runs';
import { NotFoundError } from '../../errors';
import { ID, parse, pathId } from '../validate';

const listSchema = z.object({
  ticket_id: z.string().regex(ID.ticket).optional(),
  run_type: z.enum(['triage', 'draft_reply', 'eval_case']).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function agentRunRoutes(pool: Pool): Router {
  const r = Router();
  r.get('/', async (req, res) => {
    const q = parse(listSchema, req.query, 'query');
    res.json({ runs: await listRuns(pool, q.ticket_id, q.limit, q.run_type) });
  });
  r.get('/:id', async (req, res) => {
    const run = await getRun(pool, pathId(req.params.id, ID.run, 'id'));
    if (!run) throw new NotFoundError('Agent run');
    res.json(run);
  });
  return r;
}
