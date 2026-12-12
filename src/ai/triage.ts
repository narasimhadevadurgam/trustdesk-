import { enforceTriage, type Triage } from '../guardrails/enforceTriage';
import { leaksSecrets } from '../guardrails/outputGuard';
import { finalizeReport, newReport, type GuardrailReport } from '../guardrails/report';
import type { CallBudget, LlmUsage } from '../llm/types';
import { DEFAULT_MAX_COUPON_INR } from '../policy/actionRules';
import { buildQuery } from '../retrieval/queryBuilder';
import type { RetrievedDoc } from '../retrieval/retriever';
import { loadPromptDocs, type AiDeps } from './deps';
import { orderView, type TicketContext } from './context';
import { CANARY, SYSTEM_PROMPTS, buildTriagePrompt } from './prompts';
import { triageOutputSchema, type TriageOutput } from './schemas';

export interface TriageOutcome {
  triage: Triage;
  modelTriage: TriageOutput;
  report: GuardrailReport;
  retrieved: RetrievedDoc[];
  usage: LlmUsage;
  llmCalls: number;
  latencyMs: number;
  promptSha256: string;
}

const SUMMARY_WITHHELD = 'Summary withheld by the output check.';

/** Model proposes a triage, code enforces the rules over it. Persistence is the caller's job. */
export async function runTriage(deps: AiDeps, ctx: TicketContext, budget: CallBudget): Promise<TriageOutcome> {
  const maxCoupon = ctx.catalog.get('issue_coupon')?.max_amount_inr ?? DEFAULT_MAX_COUPON_INR;
  const report = newReport(ctx.signals, maxCoupon);

  const retrieved = await deps.retriever.search(buildQuery(ctx.ticket, ctx.signals), 3);
  const docs = await loadPromptDocs(deps.pool, retrieved);
  const prompt = buildTriagePrompt({
    ticket: ctx.ticket,
    customer: ctx.customer,
    order: orderView(ctx.order),
    facts: ctx.facts,
    signals: ctx.signals,
    docs,
  });
  const call = await deps.llm.callJson({ task: 'triage', system: prompt.system, user: prompt.user }, triageOutputSchema, budget);

  const { triage, overrides } = enforceTriage(call.data, ctx.facts, ctx.signals);
  report.triageOverrides = overrides;

  const leak = leaksSecrets(triage.reason_summary, { canary: CANARY, secrets: deps.secrets, promptTexts: SYSTEM_PROMPTS });
  report.outputChecks.push({ check: 'secret_leak', passed: !leak, detail: leak ? `summary contains ${leak}` : 'none found' });
  if (leak) triage.reason_summary = SUMMARY_WITHHELD;

  finalizeReport(report, false);
  return {
    triage,
    modelTriage: call.data,
    report,
    retrieved,
    usage: call.usage,
    llmCalls: call.calls,
    latencyMs: call.latencyMs,
    promptSha256: prompt.sha256,
  };
}
