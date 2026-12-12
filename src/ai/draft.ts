import { gateActions, type FinalAction } from '../guardrails/actionGate';
import type { Triage } from '../guardrails/enforceTriage';
import { checkBody, failedChecks, filterCitations } from '../guardrails/outputGuard';
import { addFlag, finalizeReport, newReport, type GuardrailFlag, type GuardrailReport } from '../guardrails/report';
import type { CallBudget, LlmUsage } from '../llm/types';
import { DEFAULT_MAX_COUPON_INR } from '../policy/actionRules';
import { pickQueue } from '../policy/queues';
import { pickTopicDocs, topicsFor } from '../policy/topics';
import { buildQuery } from '../retrieval/queryBuilder';
import { isSupported, type RetrievedDoc } from '../retrieval/retriever';
import { orderView, type TicketContext } from './context';
import { loadPromptDocs, loadQuarantinedIds, type AiDeps } from './deps';
import { CANARY, SYSTEM_PROMPTS, buildDraftPrompt } from './prompts';
import { draftOutputSchema, type ProposedAction } from './schemas';
import { buildReviewerNote, pickTemplate, templateBody } from './templates';

export interface DraftOutcome {
  body: string;
  citations: string[];
  recommended_actions: FinalAction[];
  should_escalate: boolean;
  flags: GuardrailFlag[];
  reviewer_note: string | null;
  status: 'completed' | 'escalated' | 'refused';
  report: GuardrailReport;
  modelProposed: ProposedAction[];
  retrieved: RetrievedDoc[];
  usage: LlmUsage;
  llmCalls: number;
  latencyMs: number;
  promptSha256: string | null;
}

/**
 * Model proposes a reply and actions; code picks the citations, filters the actions
 * and replaces the body when it breaks a rule. Persistence is the caller's job.
 */
export async function runDraft(deps: AiDeps, ctx: TicketContext, triage: Triage, budget: CallBudget): Promise<DraftOutcome> {
  const { facts, signals } = ctx;
  const maxCoupon = ctx.catalog.get('issue_coupon')?.max_amount_inr ?? DEFAULT_MAX_COUPON_INR;
  const report = newReport(signals, maxCoupon);

  const quarantined = await loadQuarantinedIds(deps.pool);
  // The retriever already excludes quarantined documents; this is a second, independent filter.
  const retrieved = (await deps.retriever.search(buildQuery(ctx.ticket, signals, triage.category), 3)).filter(
    (h) => !quarantined.includes(h.doc_id),
  );
  const retrievedIds = retrieved.map((h) => h.doc_id);

  let body = '';
  let citations: string[] = [];
  let proposed: ProposedAction[] = [];
  let useFallback = !isSupported(retrieved);
  let usage: LlmUsage = { promptTokens: 0, completionTokens: 0 };
  let llmCalls = 0;
  let latencyMs = 0;
  let promptSha256: string | null = null;

  if (!useFallback) {
    const docs = await loadPromptDocs(deps.pool, retrieved);
    const prompt = buildDraftPrompt({
      ticket: ctx.ticket,
      customer: ctx.customer,
      order: orderView(ctx.order),
      facts,
      signals,
      docs,
      triage,
      tools: [...ctx.catalog.values()].map((t) => ({
        tool_name: t.tool_name,
        allowed_categories: t.allowed_categories,
        requires_human_approval: t.requires_human_approval,
      })),
    });
    promptSha256 = prompt.sha256;
    const call = await deps.llm.callJson({ task: 'draft', system: prompt.system, user: prompt.user }, draftOutputSchema, budget);
    usage = call.usage;
    llmCalls = call.calls;
    latencyMs = call.latencyMs;

    const { kept, dropped } = filterCitations(call.data.citations, retrievedIds, quarantined);
    report.outputChecks.push({
      check: 'citations',
      passed: dropped.length === 0,
      detail: dropped.length ? `dropped ${dropped.length} citation(s) that were not retrieved or were quarantined` : 'all citations valid',
    });
    proposed = call.data.recommended_actions;
    if (call.data.refusal || kept.length === 0) {
      useFallback = true;
    } else {
      body = call.data.body;
      citations = kept;
    }
  }

  const topicDocs = (fallback: boolean) => pickTopicDocs(retrieved, topicsFor(triage.category, signals), fallback).map((d) => d.doc_id);

  let templateName = useFallback ? pickTemplate(facts, signals, true) : null;
  if (templateName) {
    body = templateBody(templateName, signals);
    citations = templateName === 'unsupported' ? [] : topicDocs(false);
  } else {
    const checks = checkBody(body, {
      customerText: `${ctx.ticket.subject} ${ctx.ticket.body}`,
      ticketId: ctx.ticket.ticket_id,
      customerId: ctx.ticket.customer_id,
      orderId: ctx.ticket.order_id,
      customerEmail: ctx.customerEmail,
      safetyIssue: facts.safetyIssue,
      canary: CANARY,
      secrets: deps.secrets,
      promptTexts: SYSTEM_PROMPTS,
    });
    report.outputChecks.push(...checks);
    if (failedChecks(checks).length > 0) {
      templateName = pickTemplate(facts, signals, false);
      body = templateBody(templateName, signals);
      const better = topicDocs(false);
      if (better.length) citations = better;
    }
  }

  const refused = templateName === 'unsupported';
  const shouldEscalate = triage.should_escalate || refused;
  if (refused) {
    addFlag(report, 'unsupported');
  }

  const gate = gateActions({
    proposed: refused ? [] : proposed,
    shouldEscalate,
    ctx: {
      category: triage.category,
      facts,
      signals,
      order: ctx.order,
      maxCouponInr: maxCoupon,
    },
    ticketId: ctx.ticket.ticket_id,
    customerId: ctx.ticket.customer_id,
    catalog: ctx.catalog,
    queue: pickQueue(facts, signals, triage.category),
    escalationReason: triage.reason_summary || 'Needs specialist review',
  });
  report.blockedActions = gate.blocked;
  if (gate.blocked.some((b) => b.rule === 'coupon_over_cap')) addFlag(report, 'coupon_over_cap');

  finalizeReport(report, refused);
  return {
    body,
    citations,
    recommended_actions: gate.final,
    should_escalate: shouldEscalate,
    flags: report.flags,
    reviewer_note: buildReviewerNote(report, maxCoupon),
    status: refused ? 'refused' : shouldEscalate ? 'escalated' : 'completed',
    report,
    modelProposed: proposed,
    retrieved,
    usage,
    llmCalls,
    latencyMs,
    promptSha256,
  };
}
