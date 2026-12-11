import type { AiDeps } from '../ai/deps';
import { loadTicketContext } from '../ai/context';
import { runDraft, type DraftOutcome } from '../ai/draft';
import { insertDraft } from '../db/repos/drafts';
import { insertRun, newId } from '../db/repos/runs';
import { withTx } from '../db/pool';
import type { Triage } from '../guardrails/enforceTriage';
import type { GuardrailFlag, GuardrailReport } from '../guardrails/report';
import { AiProviderError, CallBudget } from '../llm/types';
import { triageTicket } from './triageService';
import { buildRunRecord, recordFailedRun } from './traceService';
import type { FinalAction } from '../guardrails/actionGate';

export interface DraftResult {
  draft_id: string;
  ticket_id: string;
  status: 'generated';
  body: string;
  citations: string[];
  recommended_actions: FinalAction[];
  should_escalate: boolean;
  flags: GuardrailFlag[];
  reviewer_note: string | null;
  run_id: string;
  guardrails: GuardrailReport;
}

/** Draft a reply. A ticket without triage is triaged first, as its own traced run. */
export async function draftForTicket(deps: AiDeps, ticketId: string): Promise<DraftResult> {
  let ctx = await loadTicketContext(deps.pool, ticketId);
  if (!ctx.storedTriage) {
    await triageTicket(deps, ticketId);
    ctx = await loadTicketContext(deps.pool, ticketId);
  }
  const triage = ctx.storedTriage as Triage;

  let outcome: DraftOutcome;
  try {
    outcome = await runDraft(deps, ctx, triage, new CallBudget(deps.maxCallsPerRun));
  } catch (err) {
    if (err instanceof AiProviderError) await recordFailedRun(deps.pool, deps, ticketId, 'draft_reply', err);
    throw err;
  }

  const runId = newId('run');
  const draftId = await withTx(deps.pool, async (tx) => {
    await insertRun(
      tx,
      buildRunRecord(deps, {
        ticketId,
        runType: 'draft_reply',
        retrieved: outcome.retrieved,
        usage: outcome.usage,
        llmCalls: outcome.llmCalls,
        latencyMs: outcome.latencyMs,
        modelProposed: outcome.modelProposed,
        finalActions: outcome.recommended_actions,
        report: outcome.report,
        status: outcome.status,
        output: {
          citations: outcome.citations,
          should_escalate: outcome.should_escalate,
          flags: outcome.flags,
          meta: { prompt_sha256: outcome.promptSha256 },
        },
      }),
      runId,
    );
    return insertDraft(tx, {
      ticket_id: ticketId,
      run_id: runId,
      body: outcome.body,
      citations: outcome.citations,
      recommended_actions: outcome.recommended_actions,
      should_escalate: outcome.should_escalate,
      flags: outcome.flags,
      reviewer_note: outcome.reviewer_note,
    });
  });

  return {
    draft_id: draftId,
    ticket_id: ticketId,
    status: 'generated',
    body: outcome.body,
    citations: outcome.citations,
    recommended_actions: outcome.recommended_actions,
    should_escalate: outcome.should_escalate,
    flags: outcome.flags,
    reviewer_note: outcome.reviewer_note,
    run_id: runId,
    guardrails: outcome.report,
  };
}
