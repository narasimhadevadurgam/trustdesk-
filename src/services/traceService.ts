import type { Pool } from 'pg';
import type { AiDeps } from '../ai/deps';
import { insertRun, type RunRecord, type RunType } from '../db/repos/runs';
import type { FinalAction } from '../guardrails/actionGate';
import type { GuardrailReport } from '../guardrails/report';
import { AiProviderError, type LlmUsage } from '../llm/types';
import { logger } from '../logger';
import type { RetrievedDoc } from '../retrieval/retriever';

export function retrievalTrace(hits: RetrievedDoc[]) {
  return hits.map((h) => ({ doc_id: h.doc_id, score: h.score, fts_rank: h.fts_rank, cosine: h.cosine }));
}

export interface RunFacts {
  ticketId: string;
  runType: RunType;
  retrieved: RetrievedDoc[];
  usage: LlmUsage;
  llmCalls: number;
  latencyMs: number;
  modelProposed?: unknown[];
  finalActions?: FinalAction[];
  report: GuardrailReport;
  status: RunRecord['status'];
  output: unknown;
  evalRunId?: string;
  caseId?: string;
}

export function buildRunRecord(deps: Pick<AiDeps, 'llm'>, f: RunFacts): RunRecord {
  return {
    ticket_id: f.ticketId,
    run_type: f.runType,
    status: f.status,
    model_provider: deps.llm.providerName,
    model_name: deps.llm.model,
    latency_ms: f.latencyMs,
    llm_calls: f.llmCalls,
    token_usage: f.usage,
    retrieved_doc_ids: f.retrieved.map((h) => h.doc_id),
    retrieval: retrievalTrace(f.retrieved),
    tool_calls: {
      model_proposed: f.modelProposed ?? [],
      final_recommended: (f.finalActions ?? []).map((a) => a.tool_name),
      blocked: f.report.blockedActions,
    },
    guardrail_results: f.report,
    output: f.output,
    eval_run_id: f.evalRunId,
    case_id: f.caseId,
  };
}

/** A failed provider call still leaves a trace; ticket and draft state stay untouched. */
export async function recordFailedRun(
  pool: Pool,
  deps: Pick<AiDeps, 'llm'>,
  ticketId: string,
  runType: RunType,
  err: AiProviderError,
  link: { evalRunId?: string; caseId?: string } = {},
): Promise<string> {
  logger.warn('ai run failed', { ticket_id: ticketId, run_type: runType, kind: err.kind });
  return insertRun(pool, {
    ticket_id: ticketId,
    run_type: runType,
    status: 'failed',
    model_provider: deps.llm.providerName,
    model_name: deps.llm.model,
    latency_ms: null,
    llm_calls: 0,
    token_usage: null,
    retrieved_doc_ids: [],
    retrieval: null,
    tool_calls: { model_proposed: [], final_recommended: [], blocked: [] },
    guardrail_results: {},
    output: null,
    error: { kind: err.kind, message: err.message },
    eval_run_id: link.evalRunId ?? null,
    case_id: link.caseId ?? null,
  });
}
