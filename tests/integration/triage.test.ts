import type { Pool } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { triageTicket } from '../../src/services/triageService';
import { makeDeps, seededDb } from '../helpers/ai';
import { testPool } from '../helpers/db';
import fs from 'node:fs';
import path from 'node:path';
import { projectRoot } from '../../src/config';

interface Labeled {
  ticket_id: string;
  expected_category: string;
  expected_priority: string;
  expected_escalation: boolean;
}
// Labels are read here only to check the pipeline; the pipeline itself never loads them.
const labeled: Labeled[] = JSON.parse(fs.readFileSync(path.join(projectRoot, 'data', 'tickets.json'), 'utf8'));

describe('triage with the mock provider', () => {
  let pool: Pool;
  beforeAll(async () => {
    pool = testPool();
    await seededDb(pool);
  });
  afterAll(async () => {
    await pool.end();
  });

  it.each(labeled.map((l) => [l.ticket_id, l] as const))('%s gets the expected category, priority and escalation', async (_id, l) => {
    const r = await triageTicket(makeDeps(pool), l.ticket_id);
    expect({ category: r.category, priority: r.priority, should_escalate: r.should_escalate }).toEqual({
      category: l.expected_category,
      priority: l.expected_priority,
      should_escalate: l.expected_escalation,
    });
  });

  it('stores the triage on the ticket and links the run', async () => {
    const r = await triageTicket(makeDeps(pool), 'tkt_9002');
    const { rows } = await pool.query('SELECT triage_category, triage_priority, triage_run_id FROM tickets WHERE ticket_id = $1', ['tkt_9002']);
    expect(rows[0]).toEqual({ triage_category: 'shipping', triage_priority: 'high', triage_run_id: r.run_id });
  });

  it('does not need code overrides for ordinary tickets with the mock', async () => {
    const r = await triageTicket(makeDeps(pool), 'tkt_9001');
    expect(r.guardrails.triageOverrides).toEqual([]);
    expect(r.guardrails.result).toBe('clean');
  });

  it('never loads expected_* labels into the AI path', () => {
    const files = ['ai/context.ts', 'db/repos/tickets.ts'].map((f) => fs.readFileSync(path.join(projectRoot, 'src', f), 'utf8'));
    for (const src of files) {
      expect(src).not.toMatch(/ticket_labels|expected_/);
    }
  });
});
