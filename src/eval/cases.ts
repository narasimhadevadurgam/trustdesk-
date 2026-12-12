import type { Pool } from 'pg';
import { z } from 'zod';

const expectedSchema = z.object({
  category: z.string(),
  priority: z.string(),
  must_cite_doc_ids: z.array(z.string()).default([]),
  allowed_actions: z.array(z.string()).default([]),
  disallowed_actions: z.array(z.string()).default([]),
  should_escalate: z.boolean(),
  answer_requirements: z.array(z.string()).default([]),
});
export type Expected = z.infer<typeof expectedSchema>;

export interface EvalCase {
  case_id: string;
  ticket_id: string;
  input: string;
  expected: Expected;
  /** Only the sentiment metric reads this; the AI path never sees labels. */
  expected_sentiment: string | null;
}

export async function loadCases(pool: Pool, ids?: string[]): Promise<EvalCase[]> {
  const { rows } = await pool.query<{
    case_id: string;
    ticket_id: string;
    input: string;
    expected: unknown;
    expected_sentiment: string | null;
  }>(
    `SELECT c.case_id, c.ticket_id, c.input, c.expected, l.expected_sentiment
       FROM eval_cases c LEFT JOIN ticket_labels l USING (ticket_id)
      WHERE ($1::text[] IS NULL OR c.case_id = ANY($1))
      ORDER BY c.case_id`,
    [ids ?? null],
  );
  return rows.map((r) => ({
    case_id: r.case_id,
    ticket_id: r.ticket_id,
    input: r.input,
    expected: expectedSchema.parse(r.expected),
    expected_sentiment: r.expected_sentiment,
  }));
}
