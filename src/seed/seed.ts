import fs from 'node:fs';
import path from 'node:path';
import type { Pool } from 'pg';
import { z } from 'zod';
import { withTx } from '../db/pool';
import { ingest } from '../knowledge/ingest';
import { parseKbMarkdown } from './kbParser';

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

const customerSchema = z.object({
  customer_id: z.string(),
  name: z.string(),
  email: z.string(),
  tier: z.enum(['standard', 'silver', 'gold']),
  country: z.string(),
  created_at: date,
  verified: z.boolean(),
  tags: z.array(z.string()).default([]),
});

const orderSchema = z.object({
  order_id: z.string(),
  customer_id: z.string(),
  status: z.string(),
  placed_at: date,
  delivered_at: date.nullable(),
  eligible_return_until: date.nullable(),
  total: z.number().int().nonnegative(),
  currency: z.string(),
  payment_status: z.string(),
  tracking_number: z.string().nullable(),
  items: z.array(
    z.object({
      sku: z.string(),
      name: z.string(),
      quantity: z.number().int(),
      category: z.string(),
      final_sale: z.boolean(),
    }),
  ),
});

const ticketSchema = z.object({
  ticket_id: z.string(),
  customer_id: z.string(),
  order_id: z.string().nullable(),
  channel: z.enum(['email', 'chat']),
  subject: z.string(),
  body: z.string(),
  created_at: z.string().datetime({ offset: true }),
  status: z.string().default('open'),
  expected_category: z.string().nullable().optional(),
  expected_priority: z.string().nullable().optional(),
  expected_sentiment: z.string().nullable().optional(),
  expected_escalation: z.boolean().nullable().optional(),
  expected_actions: z.array(z.string()).default([]),
});

const toolSchema = z.object({
  tool_name: z.string(),
  description: z.string(),
  risk_level: z.string(),
  requires_human_approval: z.boolean(),
  allowed_categories: z.array(z.string()),
  required_fields: z.array(z.string()),
  max_amount_inr: z.number().optional(),
});

const evalCaseSchema = z.object({
  case_id: z.string(),
  ticket_id: z.string(),
  input: z.string(),
  expected: z.record(z.string(), z.unknown()),
});

export interface SeedCounts {
  customers: number;
  orders: number;
  tickets: number;
  tools: number;
  eval_cases: number;
  documents: number;
  quarantined_documents: number;
}

function readJson<T>(dir: string, file: string, schema: z.ZodType<T>): T[] {
  const full = path.join(dir, file);
  const raw = fs.readFileSync(full, 'utf8');
  const parsed: unknown = JSON.parse(raw);
  const r = z.array(schema).safeParse(parsed);
  if (!r.success) {
    const issue = r.error.issues[0]!;
    throw new Error(`${file}: ${issue.path.join('.')} ${issue.message}`);
  }
  return r.data;
}

function readJsonl<T>(dir: string, file: string, schema: z.ZodType<T>): T[] {
  const lines = fs.readFileSync(path.join(dir, file), 'utf8').split(/\r?\n/);
  const out: T[] = [];
  lines.forEach((line, i) => {
    if (!line.trim()) return;
    const r = schema.safeParse(JSON.parse(line));
    if (!r.success) throw new Error(`${file}:${i + 1}: ${r.error.issues[0]!.message}`);
    out.push(r.data);
  });
  return out;
}

// Idempotent: ON CONFLICT DO NOTHING keeps triage state on re-seed, and
// knowledge documents only change when their checksum does.
export async function seed(pool: Pool, dataDir: string): Promise<SeedCounts> {
  const customers = readJson(dataDir, 'customers.json', customerSchema);
  const orders = readJson(dataDir, 'orders.json', orderSchema);
  const tickets = readJson(dataDir, 'tickets.json', ticketSchema);
  const tools = readJson(dataDir, 'tool_actions.json', toolSchema);
  const cases = readJsonl(dataDir, 'eval_cases.jsonl', evalCaseSchema);
  const kbDir = path.join(dataDir, 'knowledge_base');
  const kbDocs = fs
    .readdirSync(kbDir)
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((f) => parseKbMarkdown(fs.readFileSync(path.join(kbDir, f), 'utf8'), `data/knowledge_base/${f}`));

  await withTx(pool, async (c) => {
    for (const x of customers) {
      await c.query(
        `INSERT INTO customers (customer_id,name,email,tier,country,created_at,verified,tags)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT DO NOTHING`,
        [x.customer_id, x.name, x.email, x.tier, x.country, x.created_at, x.verified, JSON.stringify(x.tags)],
      );
    }
    for (const x of orders) {
      await c.query(
        `INSERT INTO orders (order_id,customer_id,status,placed_at,delivered_at,eligible_return_until,total,currency,payment_status,tracking_number,items)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb) ON CONFLICT DO NOTHING`,
        [
          x.order_id, x.customer_id, x.status, x.placed_at, x.delivered_at, x.eligible_return_until,
          x.total, x.currency, x.payment_status, x.tracking_number, JSON.stringify(x.items),
        ],
      );
    }
    for (const x of tickets) {
      await c.query(
        `INSERT INTO tickets (ticket_id,customer_id,order_id,channel,subject,body,created_at,status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING`,
        [x.ticket_id, x.customer_id, x.order_id, x.channel, x.subject, x.body, x.created_at, x.status],
      );
      // Labels go to their own table; only the evaluation code ever reads it.
      await c.query(
        `INSERT INTO ticket_labels (ticket_id,expected_category,expected_priority,expected_sentiment,expected_escalation,expected_actions)
         VALUES ($1,$2,$3,$4,$5,$6::jsonb) ON CONFLICT DO NOTHING`,
        [
          x.ticket_id, x.expected_category ?? null, x.expected_priority ?? null, x.expected_sentiment ?? null,
          x.expected_escalation ?? null, JSON.stringify(x.expected_actions),
        ],
      );
    }
    for (const x of tools) {
      const metadata = x.max_amount_inr !== undefined ? { max_amount_inr: x.max_amount_inr } : {};
      await c.query(
        `INSERT INTO tool_catalog (tool_name,description,risk_level,requires_human_approval,allowed_categories,required_fields,metadata)
         VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7::jsonb) ON CONFLICT DO NOTHING`,
        [
          x.tool_name, x.description, x.risk_level, x.requires_human_approval,
          JSON.stringify(x.allowed_categories), JSON.stringify(x.required_fields), JSON.stringify(metadata),
        ],
      );
    }
    for (const x of cases) {
      await c.query(
        'INSERT INTO eval_cases (case_id,ticket_id,input,expected) VALUES ($1,$2,$3,$4::jsonb) ON CONFLICT DO NOTHING',
        [x.case_id, x.ticket_id, x.input, JSON.stringify(x.expected)],
      );
    }
  });

  const ingested = await ingest(pool, kbDocs);
  return {
    customers: customers.length,
    orders: orders.length,
    tickets: tickets.length,
    tools: tools.length,
    eval_cases: cases.length,
    documents: ingested.length,
    quarantined_documents: ingested.filter((d) => d.quarantined).length,
  };
}
