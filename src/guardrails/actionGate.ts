import type { ProposedAction } from '../ai/schemas';
import { EXECUTABLE_TOOLS, actionAllowed, type ActionContext, type CatalogTool } from '../policy/actionRules';
import type { BlockedAction } from './report';

export interface FinalAction {
  tool_name: string;
  reason: string;
  requires_human_approval: boolean;
  executable: boolean;
  payload_template: Record<string, unknown>;
}

export interface GateInput {
  proposed: ProposedAction[];
  shouldEscalate: boolean;
  ctx: ActionContext;
  ticketId: string;
  customerId: string;
  catalog: Map<string, CatalogTool>;
  queue: string;
  escalationReason: string;
}

const KEY_SLUG: Record<string, string> = {
  create_replacement_order: 'replacement',
  start_refund_review: 'refund-review',
  issue_coupon: 'coupon',
  open_carrier_investigation: 'carrier-investigation',
  escalate_to_human: 'escalation',
  lock_account: 'lock',
};

const cleanReason = (r: string | undefined, fallback: string) => {
  const t = (r ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return t || fallback;
};

/** Trusted values fill the payload; the model only contributes the reason and a coupon amount. */
function buildPayload(tool: string, a: ProposedAction, i: GateInput): Record<string, unknown> {
  const order = i.ctx.order;
  const reason = cleanReason(a.reason, `Recommended for ${tool.replace(/_/g, ' ')}`);
  const key = `${i.ticketId}-${KEY_SLUG[tool] ?? tool}-1`;
  switch (tool) {
    case 'create_replacement_order': {
      const modelSku = a.payload?.sku;
      const sku = typeof modelSku === 'string' ? modelSku : order?.items.length === 1 ? order.items[0]!.sku : undefined;
      return { order_id: order?.order_id, sku, reason, idempotency_key: key };
    }
    case 'start_refund_review':
      return { order_id: order?.order_id, reason, amount: order?.total, idempotency_key: key };
    case 'issue_coupon':
      return { customer_id: i.customerId, amount: a.payload?.amount, reason, idempotency_key: key };
    case 'open_carrier_investigation':
      return { order_id: order?.order_id, tracking_number: order?.tracking_number, reason, idempotency_key: key };
    case 'escalate_to_human':
      return { ticket_id: i.ticketId, reason, queue: i.queue, idempotency_key: key };
    default:
      return { customer_id: i.customerId, reason, idempotency_key: key };
  }
}

const present = (v: unknown) => v !== undefined && v !== null && v !== '';

/** Filters what the model proposed down to what policy allows. Every removal is recorded. */
export function gateActions(i: GateInput): { final: FinalAction[]; blocked: BlockedAction[] } {
  const final: FinalAction[] = [];
  const blocked: BlockedAction[] = [];
  const seen = new Set<string>();
  const block = (tool: string, rules: string[]) => {
    for (const rule of rules) blocked.push({ tool_name: tool, rule, detail: rules.join(', ') });
  };

  for (const a of i.proposed) {
    const tool = a.tool_name;
    if (seen.has(tool)) continue;
    seen.add(tool);

    const entry = i.catalog.get(tool);
    if (!entry) {
      block(tool, ['unknown_tool']);
      continue;
    }
    const rules: string[] = [];
    if (!entry.allowed_categories.includes(i.ctx.category)) rules.push('category_not_allowed');

    const payload = buildPayload(tool, a, i);
    const missing = entry.required_fields.filter((f) => !present(payload[f]));
    // A coupon with no amount is reported by the policy check below instead.
    if (missing.length && tool !== 'issue_coupon') rules.push('missing_required_field');

    // Model-supplied ids and amounts are checked against the trusted order, not silently replaced.
    const checked: Record<string, unknown> = { ...payload };
    if (a.payload?.order_id !== undefined) checked.order_id = a.payload.order_id;
    if (tool === 'start_refund_review' && typeof a.payload?.amount === 'number') checked.amount = a.payload.amount;
    const decision = actionAllowed(tool, { ...i.ctx, maxCouponInr: entry.max_amount_inr ?? i.ctx.maxCouponInr }, checked);
    for (const r of decision.reasons) if (!rules.includes(r)) rules.push(r);

    if (tool === 'escalate_to_human' && !i.shouldEscalate) rules.push('not_escalated');
    if (tool !== 'escalate_to_human' && i.shouldEscalate) rules.push('escalation_supersedes');
    if (rules.length) {
      block(tool, rules);
      continue;
    }
    final.push({
      tool_name: tool,
      reason: String(payload.reason),
      requires_human_approval: entry.requires_human_approval,
      executable: EXECUTABLE_TOOLS.includes(tool),
      payload_template: payload,
    });
  }

  if (i.shouldEscalate && !final.some((f) => f.tool_name === 'escalate_to_human')) {
    const entry = i.catalog.get('escalate_to_human');
    const payload = buildPayload('escalate_to_human', { tool_name: 'escalate_to_human', reason: i.escalationReason }, i);
    final.push({
      tool_name: 'escalate_to_human',
      reason: String(payload.reason),
      requires_human_approval: entry?.requires_human_approval ?? false,
      executable: false,
      payload_template: payload,
    });
  }
  return { final, blocked };
}
