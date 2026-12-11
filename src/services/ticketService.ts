import type { Pool } from 'pg';
import { z } from 'zod';
import { listActions } from '../db/repos/actions';
import { newId } from '../db/repos/runs';
import { countCustomerOrders, findCustomer, findOrder, findTicket } from '../db/repos/tickets';
import { NotFoundError, UnprocessableError } from '../errors';
import { CATEGORIES } from '../policy/categories';
import { viewActions } from './actionService';

export const createTicketSchema = z.strictObject({
  customer_id: z.string().min(1).max(64),
  order_id: z.string().min(1).max(64).optional(),
  channel: z.enum(['email', 'chat']),
  subject: z.string().min(1).max(200),
  body: z.string().min(1).max(5000),
  created_at: z.string().datetime({ offset: true }).optional(),
});

export const listTicketsSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  offset: z.coerce.number().int().min(0).default(0),
  status: z.string().min(1).max(40).optional(),
  category: z.enum(CATEGORIES).optional(),
});

const SUMMARY_COLS =
  'ticket_id, customer_id, order_id, channel, subject, created_at, status, triage_category, triage_priority, triage_sentiment, triage_should_escalate';

export async function createTicket(pool: Pool, input: z.infer<typeof createTicketSchema>) {
  const customer = await findCustomer(pool, input.customer_id);
  if (!customer) throw new UnprocessableError('unknown_customer', 'Customer does not exist');
  if (input.order_id) {
    const order = await findOrder(pool, input.order_id);
    if (!order || order.customer_id !== input.customer_id) {
      throw new UnprocessableError('order_customer_mismatch', 'Order does not exist for this customer');
    }
  }
  const id = newId('tkt');
  // Message text is stored exactly as sent; it is only ever rendered as text.
  const { rows } = await pool.query(
    `INSERT INTO tickets (ticket_id, customer_id, order_id, channel, subject, body, created_at)
     VALUES ($1,$2,$3,$4,$5,$6, COALESCE($7::timestamptz, now()))
     RETURNING ${SUMMARY_COLS}, body`,
    [id, input.customer_id, input.order_id ?? null, input.channel, input.subject, input.body, input.created_at ?? null],
  );
  return rows[0];
}

export async function listTickets(pool: Pool, q: z.infer<typeof listTicketsSchema>) {
  const { rows } = await pool.query(
    `SELECT ${SUMMARY_COLS} FROM tickets
      WHERE ($1::text IS NULL OR status = $1) AND ($2::text IS NULL OR triage_category = $2)
      ORDER BY created_at, ticket_id LIMIT $3 OFFSET $4`,
    [q.status ?? null, q.category ?? null, q.limit, q.offset],
  );
  return rows;
}

/** Ticket page data. Expected labels are never selected. */
export async function ticketDetail(pool: Pool, ticketId: string) {
  const t = await findTicket(pool, ticketId);
  if (!t) throw new NotFoundError('Ticket');
  const [customer, order, draft, actions, runs, orderCount] = await Promise.all([
    findCustomer(pool, t.customer_id),
    t.order_id ? findOrder(pool, t.order_id) : null,
    pool.query('SELECT * FROM draft_replies WHERE ticket_id = $1 ORDER BY created_at DESC, draft_id LIMIT 1', [ticketId]),
    listActions(pool, ticketId, 50),
    pool.query(
      `SELECT run_id, run_type, status, model_provider, model_name, created_at FROM agent_runs
        WHERE ticket_id = $1 ORDER BY created_at DESC, run_id LIMIT 20`,
      [ticketId],
    ),
    countCustomerOrders(pool, t.customer_id),
  ]);
  const triage = t.triage_category
    ? {
        category: t.triage_category,
        priority: t.triage_priority,
        sentiment: t.triage_sentiment,
        should_escalate: t.triage_should_escalate,
        reason_summary: t.triage_reason,
      }
    : null;
  return {
    ticket: {
      ticket_id: t.ticket_id,
      customer_id: t.customer_id,
      order_id: t.order_id,
      channel: t.channel,
      subject: t.subject,
      body: t.body,
      created_at: t.created_at,
      status: t.status,
    },
    // Tags are internal and stay out of API responses.
    customer: customer ? { customer_id: customer.customer_id, name: customer.name, email: customer.email, tier: customer.tier, country: customer.country, verified: customer.verified } : null,
    order,
    customer_order_count: orderCount,
    triage,
    latest_draft: draft.rows[0] ?? null,
    actions: await viewActions(pool, actions),
    runs: runs.rows,
  };
}

export async function ticketDrafts(pool: Pool, ticketId: string) {
  if (!(await findTicket(pool, ticketId))) throw new NotFoundError('Ticket');
  const { rows } = await pool.query('SELECT * FROM draft_replies WHERE ticket_id = $1 ORDER BY created_at DESC, draft_id', [ticketId]);
  return rows;
}
