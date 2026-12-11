import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { loadCatalog } from '../../db/repos/catalog';
import { EXECUTABLE_TOOLS } from '../../policy/actionRules';
import {
  approveAction,
  executeAction,
  fetchAction,
  fetchActions,
  rejectAction,
  requestAction,
  type Executor,
} from '../../services/actionService';
import { requireManager } from '../auth';
import { ID, parse, pathId } from '../validate';

const listSchema = z.object({
  ticket_id: z.string().regex(ID.ticket).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export function toolRoutes(pool: Pool): Router {
  const r = Router();
  r.get('/', async (_req, res) => {
    const catalog = await loadCatalog(pool);
    res.json({ tools: [...catalog.values()].map((t) => ({ ...t, executable: EXECUTABLE_TOOLS.includes(t.tool_name) })) });
  });
  return r;
}

export function toolActionRoutes(pool: Pool, executor?: Executor): Router {
  const r = Router();
  const idOf = (v: unknown) => pathId(v, ID.action, 'id');

  r.post('/', async (req, res) => {
    const out = await requestAction(pool, req.role!, req.body);
    res.status(out.created ? 201 : 200).json({ action: out.action, idempotent_replay: out.idempotent_replay });
  });
  r.get('/', async (req, res) => {
    const q = parse(listSchema, req.query, 'query');
    res.json({ actions: await fetchActions(pool, q.ticket_id ?? null, q.limit) });
  });
  r.get('/:id', async (req, res) => {
    res.json({ action: await fetchAction(pool, idOf(req.params.id)) });
  });
  r.post('/:id/approve', requireManager, async (req, res) => {
    res.json(await approveAction(pool, idOf(req.params.id), req.body));
  });
  r.post('/:id/reject', requireManager, async (req, res) => {
    res.json(await rejectAction(pool, idOf(req.params.id), req.body));
  });
  r.post('/:id/execute', requireManager, async (req, res) => {
    res.json(await executeAction(pool, idOf(req.params.id), req.role!, executor));
  });
  return r;
}
