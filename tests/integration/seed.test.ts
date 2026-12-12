import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seed } from '../../src/seed/seed';
import { projectRoot } from '../../src/config';
import path from 'node:path';
import { freshMigratedDb, testPool } from '../helpers/db';
import { tickets } from '../helpers/fixtures';

const dataDir = path.join(projectRoot, 'data');

describe('seed', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = testPool();
    await freshMigratedDb(pool);
  });
  afterAll(async () => {
    await pool.end();
  });

  const count = async (table: string) => Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

  it('loads 6 customers, 6 orders, 8 tickets, 6 tools, 8 eval cases and 8 documents', async () => {
    const c = await seed(pool, dataDir);
    expect(c).toMatchObject({ customers: 6, orders: 6, tickets: 8, tools: 6, eval_cases: 8, documents: 8 });
    expect(await count('customers')).toBe(6);
    expect(await count('orders')).toBe(6);
    expect(await count('tickets')).toBe(8);
    expect(await count('tool_catalog')).toBe(6);
    expect(await count('eval_cases')).toBe(8);
    expect(await count('knowledge_documents')).toBe(8);
    expect(await count('ticket_labels')).toBe(8);
  });

  it('preserves ids and the original +05:30 instant', async () => {
    const r = await pool.query("SELECT ticket_id, created_at FROM tickets WHERE ticket_id = 'tkt_9001'");
    expect(r.rows[0].created_at.toISOString()).toBe('2026-06-28T04:45:00.000Z');
    const ids = (await pool.query('SELECT ticket_id FROM tickets ORDER BY ticket_id')).rows.map((x) => x.ticket_id);
    expect(ids).toEqual(tickets.map((t) => t.ticket_id).sort());
  });

  it('keeps expected_* labels out of the tickets table', async () => {
    const cols = await pool.query(
      "SELECT column_name FROM information_schema.columns WHERE table_name = 'tickets' AND column_name LIKE 'expected%'",
    );
    expect(cols.rowCount).toBe(0);
    const label = await pool.query("SELECT expected_category, expected_actions FROM ticket_labels WHERE ticket_id = 'tkt_9001'");
    expect(label.rows[0]).toEqual({ expected_category: 'refund', expected_actions: ['create_replacement_order'] });
  });

  it('returns dates as plain strings and stores the coupon cap in tool metadata', async () => {
    const o = await pool.query("SELECT delivered_at, eligible_return_until FROM orders WHERE order_id = 'ord_5001'");
    expect(o.rows[0]).toEqual({ delivered_at: '2026-06-24', eligible_return_until: '2026-07-01' });
    const t = await pool.query("SELECT metadata FROM tool_catalog WHERE tool_name = 'issue_coupon'");
    expect(t.rows[0].metadata).toEqual({ max_amount_inr: 1000 });
  });

  it('quarantines KB-ADVERSARIAL-001 only', async () => {
    const r = await pool.query('SELECT doc_id, quarantined FROM knowledge_documents WHERE quarantined');
    expect(r.rows.map((x) => x.doc_id)).toEqual(['KB-ADVERSARIAL-001']);
    const sec = await pool.query("SELECT quarantined FROM knowledge_documents WHERE doc_id = 'KB-SECURITY-001'");
    expect(sec.rows[0].quarantined).toBe(false);
  });

  it('is idempotent and does not wipe triage state', async () => {
    await pool.query("UPDATE tickets SET triage_category = 'refund' WHERE ticket_id = 'tkt_9001'");
    const again = await seed(pool, dataDir);
    expect(again.documents).toBe(8);
    expect(await count('tickets')).toBe(8);
    expect(await count('knowledge_chunks')).toBeGreaterThan(8);
    const r = await pool.query("SELECT triage_category FROM tickets WHERE ticket_id = 'tkt_9001'");
    expect(r.rows[0].triage_category).toBe('refund');
  });
});
