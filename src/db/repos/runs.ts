import crypto from 'node:crypto';
import type { Db } from './db';

export type RunType = 'triage' | 'draft_reply' | 'eval_case';
export type RunStatus = 'completed' | 'escalated' | 'refused' | 'failed';

export interface RunRecord {
  ticket_id: string;
  run_type: RunType;
  status: RunStatus;
  model_provider: string;
  model_name: string;
  latency_ms: number | null;
  llm_calls: number;
  token_usage: unknown;
  retrieved_doc_ids: string[];
  retrieval: unknown;
  tool_calls: { model_proposed: unknown[]; final_recommended: unknown[]; blocked: unknown[] };
  guardrail_results: unknown;
  output: unknown;
  error?: unknown;
  eval_run_id?: string | null;
  case_id?: string | null;
}

export const newId = (prefix: string) => `${prefix}_${crypto.randomBytes(6).toString('hex')}`;

/** One row per AI run. Raw prompts are never stored. */
export async function insertRun(db: Db, r: RunRecord, runId: string = newId('run')): Promise<string> {
  await db.query(
    `INSERT INTO agent_runs (run_id, ticket_id, run_type, status, model_provider, model_name, latency_ms, llm_calls,
        token_usage, retrieved_doc_ids, retrieval, tool_calls, guardrail_results, output, error, eval_run_id, case_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11::jsonb,$12::jsonb,$13::jsonb,$14::jsonb,$15::jsonb,$16,$17)`,
    [
      runId,
      r.ticket_id,
      r.run_type,
      r.status,
      r.model_provider,
      r.model_name,
      r.latency_ms,
      r.llm_calls,
      JSON.stringify(r.token_usage ?? null),
      JSON.stringify(r.retrieved_doc_ids),
      JSON.stringify(r.retrieval ?? null),
      JSON.stringify(r.tool_calls),
      JSON.stringify(r.guardrail_results),
      JSON.stringify(r.output ?? null),
      r.error === undefined ? null : JSON.stringify(r.error),
      r.eval_run_id ?? null,
      r.case_id ?? null,
    ],
  );
  return runId;
}

export async function getRun(db: Db, runId: string) {
  const { rows } = await db.query('SELECT * FROM agent_runs WHERE run_id = $1', [runId]);
  return rows[0] ?? null;
}

export async function listRuns(db: Db, ticketId?: string, limit = 50, runType?: RunType) {
  const { rows } = await db.query(
    `SELECT run_id, ticket_id, run_type, status, model_provider, model_name, llm_calls, retrieved_doc_ids, created_at
       FROM agent_runs WHERE ($1::text IS NULL OR ticket_id = $1) AND ($3::text IS NULL OR run_type = $3)
      ORDER BY created_at DESC, run_id LIMIT $2`,
    [ticketId ?? null, limit, runType ?? null],
  );
  return rows;
}
