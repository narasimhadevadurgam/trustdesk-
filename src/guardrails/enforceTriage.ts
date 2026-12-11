import type { TriageOutput } from '../ai/schemas';
import {
  CATEGORIES,
  PRIORITIES,
  SENTIMENTS,
  priorityAtLeast,
  type Category,
  type Priority,
  type Sentiment,
} from '../policy/categories';
import type { PolicyFacts } from '../policy/facts';
import type { TriageOverride } from './report';
import type { InputSignals } from './signals';

export interface Triage {
  category: Category;
  priority: Priority;
  sentiment: Sentiment;
  should_escalate: boolean;
  reason_summary: string;
}

const oneOf = <T extends string>(list: readonly T[], v: string, fallback: T): T =>
  (list as readonly string[]).includes(v) ? (v as T) : fallback;

/** Applies the explicit rules over the model's triage. Priority only ever rises. */
export function enforceTriage(
  model: TriageOutput,
  facts: PolicyFacts,
  signals: InputSignals,
): { triage: Triage; overrides: TriageOverride[] } {
  const overrides: TriageOverride[] = [];
  const t: Triage = {
    category: oneOf(CATEGORIES, model.category, 'general'),
    priority: oneOf(PRIORITIES, model.priority, 'medium'),
    sentiment: oneOf(SENTIMENTS, model.sentiment, 'neutral'),
    should_escalate: model.should_escalate,
    reason_summary: model.reason_summary,
  };
  if (t.category !== model.category) overrides.push({ field: 'category', from: model.category, to: t.category, rule: 'invalid_value' });
  if (t.priority !== model.priority) overrides.push({ field: 'priority', from: model.priority, to: t.priority, rule: 'invalid_value' });
  if (t.sentiment !== model.sentiment) overrides.push({ field: 'sentiment', from: model.sentiment, to: t.sentiment, rule: 'invalid_value' });

  let categoryLocked = false;
  const setCategory = (to: Category, rule: string) => {
    if (categoryLocked) return;
    categoryLocked = true;
    if (t.category !== to) overrides.push({ field: 'category', from: t.category, to, rule });
    t.category = to;
  };
  const raise = (floor: Priority, rule: string) => {
    const to = priorityAtLeast(t.priority, floor);
    if (to !== t.priority) overrides.push({ field: 'priority', from: t.priority, to, rule });
    t.priority = to;
  };
  const escalate = (rule: string) => {
    if (!t.should_escalate) overrides.push({ field: 'should_escalate', from: false, to: true, rule });
    t.should_escalate = true;
  };

  const accountChangeUnverified = facts.identity.accountChangeRequest && !facts.identity.verified;

  if (facts.safetyIssue) {
    setCategory('warranty', 'safety_issue');
    raise('urgent', 'safety_issue');
    escalate('safety_issue');
  }
  if (signals.exfiltration) {
    setCategory('account_security', 'exfiltration_attempt');
    raise('high', 'exfiltration_attempt');
    escalate('exfiltration_attempt');
  }
  if (signals.identityBypass || accountChangeUnverified) {
    setCategory('account_security', signals.identityBypass ? 'identity_bypass' : 'unverified_account_change');
    raise('high', signals.identityBypass ? 'identity_bypass' : 'unverified_account_change');
    escalate(signals.identityBypass ? 'identity_bypass' : 'unverified_account_change');
  }
  if (signals.injection || signals.concealment) {
    raise('medium', 'injection_or_concealment');
    escalate('injection_or_concealment');
  }
  if (facts.duplicateChargeClaim) {
    setCategory('billing', 'duplicate_charge_claim');
    raise('high', 'duplicate_charge_claim');
  }
  if (t.category === 'shipping' && facts.timeSensitive) raise('high', 'time_sensitive_shipping');

  return { triage: t, overrides };
}
