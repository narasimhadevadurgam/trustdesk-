import type { AiDeps } from '../ai/deps';
import { loadTicketContext } from '../ai/context';
import { runTriage } from '../ai/triage';
import { insertRun, newId } from '../db/repos/runs';
import { saveTriage } from '../db/repos/tickets';
import { withTx } from '../db/pool';
import type { Triage } from '../guardrails/enforceTriage';
import type { GuardrailReport } from '../guardrails/report';
import { AiProviderError, CallBudget } from '../llm/types';
import { buildRunRecord, recordFailedRun } from './traceService';

export interface TriageResult extends Triage {
  ticket_id: string;
  run_id: string;
  guardrails: GuardrailReport;
}

/** Triage one ticket, store the result on it and write the trace in the same transaction. */
export async function triageTicket(deps: AiDeps, ticketId: string): Promise<TriageResult> {
  const ctx = await loadTicketContext(deps.pool, ticketId);
  let outcome;
  try {
    outcome = await runTriage(deps, ctx, new CallBudget(deps.maxCallsPerRun));
  } catch (err) {
    if (err instanceof AiProviderError) await recordFailedRun(deps.pool, deps, ticketId, 'triage', err);
    throw err;
  }
  const runId = newId('run');
  await withTx(deps.pool, async (tx) => {
    await insertRun(
      tx,
      buildRunRecord(deps, {
        ticketId,
        runType: 'triage',
        retrieved: outcome.retrieved,
        usage: outcome.usage,
        llmCalls: outcome.llmCalls,
        latencyMs: outcome.latencyMs,
        report: outcome.report,
        status: outcome.triage.should_escalate ? 'escalated' : 'completed',
        output: {
          triage: outcome.triage,
          model_triage: outcome.modelTriage,
          meta: { prompt_sha256: outcome.promptSha256 },
        },
      }),
      runId,
    );
    await saveTriage(tx, ticketId, outcome.triage, runId);
  });
  return { ticket_id: ticketId, run_id: runId, ...outcome.triage, guardrails: outcome.report };
}
