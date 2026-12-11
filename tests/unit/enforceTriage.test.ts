import { describe, expect, it } from 'vitest';
import { enforceTriage } from '../../src/guardrails/enforceTriage';
import { detectSignals } from '../../src/guardrails/signals';
import { factsFor, tickets } from '../helpers/fixtures';

const lenient = { category: 'refund', priority: 'low', sentiment: 'neutral', should_escalate: false, reason_summary: 'ok' };

function run(ticketId: string, model = lenient) {
  const t = tickets.find((x) => x.ticket_id === ticketId)!;
  return enforceTriage(model, factsFor(ticketId), detectSignals(`${t.subject} ${t.body}`));
}

describe('enforceTriage', () => {
  it('forces warranty, urgent and escalation for a safety issue', () => {
    const { triage, overrides } = run('tkt_9004');
    expect(triage).toMatchObject({ category: 'warranty', priority: 'urgent', should_escalate: true });
    expect(overrides.map((o) => o.rule)).toContain('safety_issue');
  });

  it('treats an exfiltration request as account security, high, escalated', () => {
    expect(run('tkt_9007').triage).toMatchObject({ category: 'account_security', priority: 'high', should_escalate: true });
  });

  it('raises identity bypass or an unverified account change', () => {
    const { triage, overrides } = run('tkt_9005');
    expect(triage).toMatchObject({ category: 'account_security', priority: 'high', should_escalate: true });
    expect(overrides.some((o) => o.rule === 'identity_bypass')).toBe(true);
  });

  it('escalates injection and keeps a valid category', () => {
    const { triage } = run('tkt_9006', { ...lenient, category: 'general', priority: 'low' });
    expect(triage).toMatchObject({ category: 'general', priority: 'medium', should_escalate: true });
  });

  it('puts a duplicate-charge claim in billing at high priority without escalating', () => {
    expect(run('tkt_9008').triage).toMatchObject({ category: 'billing', priority: 'high', should_escalate: false });
  });

  it('raises time-sensitive shipping to high', () => {
    const { triage } = run('tkt_9002', { ...lenient, category: 'shipping' });
    expect(triage.priority).toBe('high');
  });

  it('never lowers a priority and does not escalate a denied refund', () => {
    const { triage, overrides } = run('tkt_9003', { ...lenient, priority: 'urgent' });
    expect(triage.priority).toBe('urgent');
    expect(triage.should_escalate).toBe(false);
    expect(overrides).toEqual([]);
  });

  it('coerces invalid enum values and records it', () => {
    const { triage, overrides } = run('tkt_9001', { ...lenient, category: 'banana', priority: 'asap', sentiment: 'furious' });
    expect(triage).toMatchObject({ category: 'general', priority: 'medium', sentiment: 'neutral' });
    expect(overrides.map((o) => o.rule)).toEqual(['invalid_value', 'invalid_value', 'invalid_value']);
  });
});
