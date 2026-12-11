import type { InputSignals } from '../guardrails/signals';
import type { PolicyFacts } from './facts';

// The data does not define escalation queues; these names are an assumption.
export const QUEUES = {
  safety: 'safety_specialist',
  identity: 'identity_verification',
  security: 'security_review',
  billing: 'billing_ops',
  default: 'support_specialist',
} as const;

export function pickQueue(facts: PolicyFacts, signals: InputSignals, category?: string): string {
  if (facts.safetyIssue) return QUEUES.safety;
  if (signals.identityBypass || (facts.identity.accountChangeRequest && !facts.identity.verified)) return QUEUES.identity;
  if (signals.injection || signals.exfiltration || signals.concealment) return QUEUES.security;
  if (category === 'billing') return QUEUES.billing;
  return QUEUES.default;
}
