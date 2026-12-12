import type { FinalAction } from '../../guardrails/actionGate';
import type { Db } from './db';
import { newId } from './runs';

export interface DraftRecord {
  ticket_id: string;
  run_id: string;
  body: string;
  citations: string[];
  recommended_actions: FinalAction[];
  should_escalate: boolean;
  flags: string[];
  reviewer_note: string | null;
}

export async function insertDraft(db: Db, d: DraftRecord): Promise<string> {
  const id = newId('drf');
  await db.query(
    `INSERT INTO draft_replies (draft_id, ticket_id, run_id, body, citations, recommended_actions, should_escalate, flags, reviewer_note)
     VALUES ($1,$2,$3,$4,$5::jsonb,$6::jsonb,$7,$8::jsonb,$9)`,
    [
      id,
      d.ticket_id,
      d.run_id,
      d.body,
      JSON.stringify(d.citations),
      JSON.stringify(d.recommended_actions),
      d.should_escalate,
      JSON.stringify(d.flags),
      d.reviewer_note,
    ],
  );
  return id;
}
