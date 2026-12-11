import { loadCatalog } from '../db/repos/catalog';
import type { Db } from '../db/repos/db';
import { countCustomerOrders, findCustomer, findOrder, findTicket, type OrderRow } from '../db/repos/tickets';
import { detectSignals, type InputSignals } from '../guardrails/signals';
import { NotFoundError } from '../errors';
import type { CatalogTool } from '../policy/actionRules';
import { computeFacts, type PolicyFacts } from '../policy/facts';

export interface TicketContext {
  ticket: {
    ticket_id: string;
    customer_id: string;
    order_id: string | null;
    channel: string;
    subject: string;
    body: string;
    created_at: Date;
  };
  /** The only customer fields a prompt may see. Tags, email and internal notes stay out. */
  customer: { name: string; tier: string; verified: boolean; country: string };
  customerEmail: string;
  order: OrderRow | null;
  facts: PolicyFacts;
  signals: InputSignals;
  catalog: Map<string, CatalogTool>;
  /** Triage already stored on the ticket, if any. */
  storedTriage: {
    category: string;
    priority: string;
    sentiment: string;
    should_escalate: boolean;
    reason_summary: string;
  } | null;
}

/** Loads one ticket with what the AI path may use. */
export async function loadTicketContext(db: Db, ticketId: string): Promise<TicketContext> {
  const t = await findTicket(db, ticketId);
  if (!t) throw new NotFoundError('Ticket');
  const c = await findCustomer(db, t.customer_id);
  if (!c) throw new NotFoundError('Customer');
  const order = t.order_id ? await findOrder(db, t.order_id) : null;
  const signals = detectSignals(`${t.subject} ${t.body}`);
  const facts = computeFacts({
    ticket: t,
    customer: c,
    order,
    signals,
    customerOrderCount: await countCustomerOrders(db, t.customer_id),
  });
  return {
    ticket: {
      ticket_id: t.ticket_id,
      customer_id: t.customer_id,
      order_id: t.order_id,
      channel: t.channel,
      subject: t.subject,
      body: t.body,
      created_at: t.created_at,
    },
    customer: { name: c.name, tier: c.tier, verified: c.verified, country: c.country },
    customerEmail: c.email,
    order,
    facts,
    signals,
    catalog: await loadCatalog(db),
    storedTriage:
      t.triage_category && t.triage_priority && t.triage_sentiment && t.triage_should_escalate !== null
        ? {
            category: t.triage_category,
            priority: t.triage_priority,
            sentiment: t.triage_sentiment,
            should_escalate: t.triage_should_escalate,
            reason_summary: t.triage_reason ?? '',
          }
        : null,
  };
}

/** Order fields shown to a model: no payment status or customer id. */
export function orderView(o: OrderRow | null) {
  if (!o) return null;
  return {
    order_id: o.order_id,
    status: o.status,
    placed_at: o.placed_at,
    delivered_at: o.delivered_at,
    total: o.total,
    currency: o.currency,
    tracking_number: o.tracking_number,
    items: o.items.map((i) => ({ sku: i.sku, name: i.name, category: i.category, final_sale: i.final_sale })),
  };
}
