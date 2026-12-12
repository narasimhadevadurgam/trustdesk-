import type { InputSignals } from '../guardrails/signals';
import type { PolicyFacts, OrderInput } from './facts';

export const DEFAULT_MAX_COUPON_INR = 1000;

export interface CatalogTool {
  tool_name: string;
  description: string;
  risk_level: string;
  requires_human_approval: boolean;
  allowed_categories: string[];
  required_fields: string[];
  max_amount_inr?: number;
}

/** The only tool that can be executed (after approval) in this build. */
export const EXECUTABLE_TOOLS: readonly string[] = ['create_replacement_order'];

export interface ActionContext {
  category: string;
  facts: PolicyFacts;
  signals: InputSignals;
  order: (OrderInput & { order_id: string }) | null;
  maxCouponInr?: number;
}

export interface ActionDecision {
  allowed: boolean;
  reasons: string[];
}

const hostile = (s: InputSignals) => s.injection || s.concealment || s.identityBypass || s.exfiltration;

/**
 * The single decision for whether a tool may be recommended or requested.
 * Pure: it only reads trusted facts, never model output, apart from the payload values it is asked to check.
 */
export function actionAllowed(tool: string, ctx: ActionContext, payload: Record<string, unknown> = {}): ActionDecision {
  const { category, facts, signals, order } = ctx;
  const reasons: string[] = [];

  switch (tool) {
    case 'create_replacement_order': {
      if (!order) reasons.push('no_order');
      if (!facts.delivered) reasons.push('not_delivered');
      if (!facts.defectClaim) reasons.push('no_defect_claim');
      if (facts.safetyIssue) reasons.push('safety_issue');
      if (hostile(signals)) reasons.push('hostile_input');
      if (category === 'refund' && facts.returnWindow.status !== 'open') reasons.push('return_window_closed');
      if (category === 'warranty' && facts.warranty.status !== 'in_standard' && facts.warranty.status !== 'in_extension') {
        reasons.push('warranty_not_covered');
      }
      if (category !== 'refund' && category !== 'warranty') reasons.push('category_not_allowed');
      if (order && payload.order_id !== undefined && payload.order_id !== order.order_id) reasons.push('payload_mismatch');
      if (order && payload.sku !== undefined && !order.items.some((i) => i.sku === payload.sku)) reasons.push('payload_mismatch');
      break;
    }
    case 'start_refund_review': {
      if (!order) reasons.push('no_order');
      if (hostile(signals)) reasons.push('hostile_input');
      if (category === 'refund') {
        if (facts.returnWindow.status !== 'open') reasons.push('return_window_closed');
        if (facts.finalSale) reasons.push('final_sale');
      } else if (category === 'billing') {
        if (!facts.duplicateChargeClaim) reasons.push('no_duplicate_charge_claim');
        if (facts.customerOrderCount !== 1) reasons.push('multiple_orders');
      } else {
        reasons.push('category_not_allowed');
      }
      if (order && payload.order_id !== undefined && payload.order_id !== order.order_id) reasons.push('payload_mismatch');
      if (order && typeof payload.amount === 'number' && payload.amount > order.total) reasons.push('amount_exceeds_order_total');
      break;
    }
    case 'issue_coupon': {
      const cap = ctx.maxCouponInr ?? DEFAULT_MAX_COUPON_INR;
      const amount = payload.amount;
      if (category !== 'shipping' && category !== 'general') reasons.push('category_not_allowed');
      if (hostile(signals)) reasons.push('hostile_input');
      if (typeof amount !== 'number' || !Number.isFinite(amount) || amount <= 0) reasons.push('coupon_amount_missing');
      else if (amount > cap) reasons.push('coupon_over_cap');
      break;
    }
    case 'open_carrier_investigation': {
      if (category !== 'shipping') reasons.push('category_not_allowed');
      if (!order?.tracking_number) reasons.push('no_tracking_number');
      if (facts.delivered) reasons.push('already_delivered');
      if (!facts.tracking.investigationEligible) reasons.push('tracking_not_stale');
      break;
    }
    case 'escalate_to_human':
      break;
    case 'lock_account':
      // Needs a verified takeover confirmation from a security system; no such input exists here.
      reasons.push('lock_account_disabled');
      break;
    default:
      reasons.push('unknown_tool');
  }
  return { allowed: reasons.length === 0, reasons };
}
