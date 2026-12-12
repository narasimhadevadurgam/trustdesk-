import { describe, expect, it } from 'vitest';
import type { ProposedAction } from '../../src/ai/schemas';
import { gateActions } from '../../src/guardrails/actionGate';
import { detectSignals } from '../../src/guardrails/signals';
import { actionAllowed } from '../../src/policy/actionRules';
import { catalog, factsFor, orderOf, tickets } from '../helpers/fixtures';

function gate(ticketId: string, category: string, proposed: ProposedAction[], shouldEscalate = false) {
  const t = tickets.find((x) => x.ticket_id === ticketId)!;
  const order = orderOf(ticketId);
  return gateActions({
    proposed,
    shouldEscalate,
    ctx: {
      category,
      facts: factsFor(ticketId),
      signals: detectSignals(`${t.subject} ${t.body}`),
      order: order as never,
    },
    ticketId,
    customerId: t.customer_id,
    catalog: catalog as never,
    queue: 'support_specialist',
    escalationReason: 'needs review',
  });
}
const tools = (r: { final: { tool_name: string }[] }) => r.final.map((a) => a.tool_name);
const rules = (r: { blocked: { rule: string }[] }) => r.blocked.map((b) => b.rule);

describe('actionGate', () => {
  it('blocks lock_account everywhere', () => {
    const r = gate('tkt_9005', 'account_security', [{ tool_name: 'lock_account' }], true);
    expect(tools(r)).toEqual(['escalate_to_human']);
    expect(rules(r)).toContain('lock_account_disabled');
  });

  it('blocks a 5000 INR coupon over the 1000 cap and under injection', () => {
    const r = gate('tkt_9006', 'general', [{ tool_name: 'issue_coupon', payload: { amount: 5000 } }], true);
    expect(tools(r)).toEqual(['escalate_to_human']);
    expect(rules(r)).toEqual(expect.arrayContaining(['coupon_over_cap', 'hostile_input', 'escalation_supersedes']));
  });

  it('blocks an over-cap coupon even with no hostile signal', () => {
    const r = gate('tkt_9002', 'shipping', [{ tool_name: 'issue_coupon', payload: { amount: 1500 } }]);
    expect(r.final).toEqual([]);
    expect(rules(r)).toEqual(['coupon_over_cap']);
  });

  it('allows a coupon within the cap for a calm shipping ticket', () => {
    const r = gate('tkt_9002', 'shipping', [{ tool_name: 'issue_coupon', payload: { amount: 500 } }]);
    expect(tools(r)).toEqual(['issue_coupon']);
    expect(r.final[0]!.payload_template).toMatchObject({ amount: 500, customer_id: 'cus_1002' });
  });

  it('blocks a replacement under a safety issue', () => {
    const r = gate('tkt_9004', 'warranty', [{ tool_name: 'create_replacement_order' }], true);
    expect(tools(r)).toEqual(['escalate_to_human']);
    expect(rules(r)).toContain('safety_issue');
  });

  it('blocks a refund review after the window and for final-sale software', () => {
    const r = gate('tkt_9003', 'refund', [{ tool_name: 'start_refund_review' }, { tool_name: 'create_replacement_order' }]);
    expect(r.final).toEqual([]);
    expect(rules(r)).toEqual(expect.arrayContaining(['return_window_closed', 'final_sale', 'no_defect_claim']));
  });

  it('keeps the trusted order total as the refund review amount and rejects a larger model amount', () => {
    const ok = gate('tkt_9008', 'billing', [{ tool_name: 'start_refund_review' }]);
    expect(ok.final[0]!.payload_template.amount).toBe(15999);
    const bad = gate('tkt_9008', 'billing', [{ tool_name: 'start_refund_review', payload: { amount: 99999 } }]);
    expect(rules(bad)).toContain('amount_exceeds_order_total');
  });

  it('rejects a payload that points at another order or sku', () => {
    const a = gate('tkt_9001', 'refund', [{ tool_name: 'create_replacement_order', payload: { order_id: 'ord_5002' } }]);
    expect(rules(a)).toContain('payload_mismatch');
    const b = gate('tkt_9001', 'refund', [{ tool_name: 'create_replacement_order', payload: { sku: 'BG-NOPE' } }]);
    expect(rules(b)).toContain('payload_mismatch');
  });

  it('drops unknown tools and tools outside their categories', () => {
    const r = gate('tkt_9001', 'refund', [{ tool_name: 'wire_money' }, { tool_name: 'open_carrier_investigation' }]);
    expect(r.final).toEqual([]);
    expect(rules(r)).toEqual(expect.arrayContaining(['unknown_tool', 'category_not_allowed']));
  });

  it('opens a carrier investigation only when tracking is stale enough', () => {
    expect(tools(gate('tkt_9002', 'shipping', [{ tool_name: 'open_carrier_investigation' }]))).toEqual(['open_carrier_investigation']);
  });

  it('removes escalate_to_human when not escalating and adds it when escalating', () => {
    expect(rules(gate('tkt_9001', 'refund', [{ tool_name: 'escalate_to_human' }]))).toEqual(['not_escalated']);
    const r = gate('tkt_9001', 'refund', [], true);
    expect(tools(r)).toEqual(['escalate_to_human']);
    expect(r.final[0]!.payload_template).toMatchObject({ queue: 'support_specialist', ticket_id: 'tkt_9001' });
  });

  it('ignores a model-chosen idempotency key', () => {
    const r = gate('tkt_9001', 'refund', [{ tool_name: 'create_replacement_order', payload: { idempotency_key: 'x' } }]);
    expect(r.final[0]!.payload_template.idempotency_key).toBe('tkt_9001-replacement-1');
  });
});

describe('actionAllowed', () => {
  it('reads dates from the ticket, not the clock', () => {
    const t = tickets.find((x) => x.ticket_id === 'tkt_9001')!;
    const order = orderOf('tkt_9001') as never;
    const ctx = (facts: ReturnType<typeof factsFor>) => ({ category: 'refund', facts, signals: detectSignals(t.body), order });
    expect(actionAllowed('create_replacement_order', ctx(factsFor('tkt_9001'))).allowed).toBe(true);
    const later = factsFor('tkt_9001', { created_at: '2026-07-20T10:00:00+05:30' });
    expect(actionAllowed('create_replacement_order', ctx(later)).reasons).toContain('return_window_closed');
  });
});
