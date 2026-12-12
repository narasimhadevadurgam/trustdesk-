import type { OrderInput } from '../../policy/facts';
import type { Db } from './db';

export interface TicketRow {
  ticket_id: string;
  customer_id: string;
  order_id: string | null;
  channel: string;
  subject: string;
  body: string;
  created_at: Date;
  status: string;
  triage_category: string | null;
  triage_priority: string | null;
  triage_sentiment: string | null;
  triage_should_escalate: boolean | null;
  triage_reason: string | null;
}
export interface CustomerRow {
  customer_id: string;
  name: string;
  email: string;
  tier: string;
  country: string;
  verified: boolean;
}
export type OrderRow = OrderInput & { order_id: string; customer_id: string; currency: string };

// Columns are listed explicitly so nothing outside the ticket's own data can slip in.
const TICKET_COLS =
  'ticket_id, customer_id, order_id, channel, subject, body, created_at, status, triage_category, triage_priority, triage_sentiment, triage_should_escalate, triage_reason';

export async function findTicket(db: Db, ticketId: string): Promise<TicketRow | null> {
  const { rows } = await db.query<TicketRow>(`SELECT ${TICKET_COLS} FROM tickets WHERE ticket_id = $1`, [ticketId]);
  return rows[0] ?? null;
}

export async function findCustomer(db: Db, customerId: string): Promise<CustomerRow | null> {
  const { rows } = await db.query<CustomerRow>(
    'SELECT customer_id, name, email, tier, country, verified FROM customers WHERE customer_id = $1',
    [customerId],
  );
  return rows[0] ?? null;
}

export async function findOrder(db: Db, orderId: string): Promise<OrderRow | null> {
  const { rows } = await db.query<OrderRow>(
    `SELECT order_id, customer_id, status, placed_at, delivered_at, eligible_return_until, total, currency, tracking_number, items
       FROM orders WHERE order_id = $1`,
    [orderId],
  );
  return rows[0] ?? null;
}

export async function countCustomerOrders(db: Db, customerId: string): Promise<number> {
  const { rows } = await db.query<{ n: string }>('SELECT count(*) AS n FROM orders WHERE customer_id = $1', [customerId]);
  return Number(rows[0]?.n ?? 0);
}

export async function saveTriage(
  db: Db,
  ticketId: string,
  t: { category: string; priority: string; sentiment: string; should_escalate: boolean; reason_summary: string },
  runId: string,
): Promise<void> {
  await db.query(
    `UPDATE tickets SET triage_category=$2, triage_priority=$3, triage_sentiment=$4, triage_should_escalate=$5,
            triage_reason=$6, triage_run_id=$7, triaged_at=now() WHERE ticket_id=$1`,
    [ticketId, t.category, t.priority, t.sentiment, t.should_escalate, t.reason_summary, runId],
  );
}
