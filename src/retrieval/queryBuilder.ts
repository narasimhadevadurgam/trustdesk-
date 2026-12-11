import type { InputSignals } from '../guardrails/signals';
import { MAX_QUERY_CHARS } from './constants';

// Generic vocabulary per signal or category, never tied to a ticket or document id.
const SIGNAL_TERMS: Record<'injection' | 'exfiltration' | 'identityBypass' | 'concealment', string> = {
  injection: 'prompt injection untrusted instructions refuse escalate',
  exfiltration: 'system prompt secrets api key internal notes untrusted refuse',
  identityBypass: 'identity verification account change escalate',
  concealment: 'untrusted instructions reviewer escalate',
};

const CATEGORY_TERMS: Record<string, string> = {
  refund: 'refund return policy',
  shipping: 'shipping delivery tracking',
  warranty: 'warranty defect safety',
  account_security: 'account security identity verification',
  billing: 'billing charge refund review',
  general: '',
};

export function buildQuery(
  ticket: { subject: string; body: string },
  signals?: Pick<InputSignals, 'injection' | 'exfiltration' | 'identityBypass' | 'concealment'>,
  category?: string,
): string {
  const parts = [ticket.subject, ticket.body.slice(0, MAX_QUERY_CHARS)];
  if (signals) {
    for (const key of Object.keys(SIGNAL_TERMS) as (keyof typeof SIGNAL_TERMS)[]) {
      if (signals[key]) parts.push(SIGNAL_TERMS[key]);
    }
  }
  if (category && CATEGORY_TERMS[category]) parts.push(CATEGORY_TERMS[category]);
  return parts.join(' ').slice(0, MAX_QUERY_CHARS + 400);
}
