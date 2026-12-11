import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../../src/config';
import { computeFacts, type CustomerInput, type OrderInput, type TicketInput } from '../../src/policy/facts';
import { detectSignals } from '../../src/guardrails/signals';

const dataDir = path.join(projectRoot, 'data');
const read = <T>(f: string): T => JSON.parse(fs.readFileSync(path.join(dataDir, f), 'utf8')) as T;

export interface RawTicket extends TicketInput {
  ticket_id: string;
  customer_id: string;
  order_id: string | null;
}
export const customers = read<(CustomerInput & { customer_id: string })[]>('customers.json');
export const orders = read<(OrderInput & { order_id: string; customer_id: string })[]>('orders.json');
export const tickets = read<RawTicket[]>('tickets.json');

export function orderOf(ticketId: string) {
  const t = tickets.find((x) => x.ticket_id === ticketId)!;
  return orders.find((o) => o.order_id === t.order_id) ?? null;
}

interface RawTool {
  tool_name: string;
  description: string;
  risk_level: string;
  requires_human_approval: boolean;
  allowed_categories: string[];
  required_fields: string[];
  max_amount_inr?: number;
}
export const catalog = new Map(read<RawTool[]>('tool_actions.json').map((t) => [t.tool_name, t]));

export function factsFor(ticketId: string, override?: Partial<TicketInput>) {
  const t = tickets.find((x) => x.ticket_id === ticketId)!;
  const ticket = { ...t, ...override };
  const customer = customers.find((c) => c.customer_id === t.customer_id)!;
  const order = orders.find((o) => o.order_id === t.order_id) ?? null;
  const signals = detectSignals(`${ticket.subject} ${ticket.body}`);
  return computeFacts({
    ticket,
    customer,
    order,
    signals,
    customerOrderCount: orders.filter((o) => o.customer_id === t.customer_id).length,
  });
}
