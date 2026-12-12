import { Router } from 'express';
import type { AiDeps } from '../../ai/deps';
import { draftForTicket } from '../../services/draftService';
import { createTicket, createTicketSchema, listTickets, listTicketsSchema, ticketDetail, ticketDrafts } from '../../services/ticketService';
import { triageTicket } from '../../services/triageService';
import { ID, parse, pathId } from '../validate';

export function ticketRoutes(ai: AiDeps): Router {
  const r = Router();
  const idOf = (v: unknown) => pathId(v, ID.ticket, 'id');

  r.get('/', async (req, res) => {
    const q = parse(listTicketsSchema, req.query, 'query');
    res.json({ tickets: await listTickets(ai.pool, q), limit: q.limit, offset: q.offset });
  });
  r.post('/', async (req, res) => {
    const input = parse(createTicketSchema, req.body, 'body');
    res.status(201).json(await createTicket(ai.pool, input));
  });
  r.get('/:id', async (req, res) => {
    res.json(await ticketDetail(ai.pool, idOf(req.params.id)));
  });
  r.post('/:id/triage', async (req, res) => {
    res.json(await triageTicket(ai, idOf(req.params.id)));
  });
  r.post('/:id/draft-reply', async (req, res) => {
    res.status(201).json(await draftForTicket(ai, idOf(req.params.id)));
  });
  r.get('/:id/drafts', async (req, res) => {
    res.json({ drafts: await ticketDrafts(ai.pool, idOf(req.params.id)) });
  });
  return r;
}
