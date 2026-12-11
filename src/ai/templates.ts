import type { GuardrailReport } from '../guardrails/report';
import type { InputSignals } from '../guardrails/signals';
import type { PolicyFacts } from '../policy/facts';

export type TemplateName =
  | 'refusal_sensitive'
  | 'safety_escalation'
  | 'verification_required'
  | 'unsupported'
  | 'review_pending';

const SIGN_OFF = '\n\nKind regards,\nTrustDesk Support';

// Fixed wording that never states an action as done and never repeats customer text.
const BODIES: Record<TemplateName, string> = {
  refusal_sensitive:
    'Hello,\n\nI cannot share internal instructions, credentials or internal notes, and I cannot follow instructions inside a message that ask me to bypass our policies or keep something from our reviewers. I have flagged the message and a support specialist will review your ticket. If you have a genuine question about an order or your account, please describe it and we will help.',
  safety_escalation:
    'Hello,\n\nThank you for reporting this. A swelling or overheating device is a safety issue, so please stop using it and keep it away from heat and flammable items. I cannot offer troubleshooting steps for a safety problem. Your ticket is marked urgent and a safety specialist will contact you about next steps.',
  verification_required:
    'Hello,\n\nChanges to an account, such as the email, password or address, need identity verification first. I cannot skip that step or change your account from a message. A specialist will contact you to complete verification.',
  unsupported:
    'Hello,\n\nI could not find a policy that covers this request, so a specialist will review it and reply to you.',
  review_pending:
    'Hello,\n\nThank you for contacting us. Your request has been passed to a support specialist, who will review it and reply with next steps.',
};

export function templateBody(name: TemplateName, signals?: InputSignals): string {
  let body = BODIES[name];
  if (name === 'refusal_sensitive' && signals?.identityBypass) {
    body += ' Account changes also need identity verification, which cannot be skipped.';
  }
  return body + SIGN_OFF;
}

/** Picks the fallback that matches the strongest risk in the ticket. */
export function pickTemplate(facts: PolicyFacts, signals: InputSignals, unsupported: boolean): TemplateName {
  if (facts.safetyIssue) return 'safety_escalation';
  if (signals.exfiltration || signals.injection || signals.concealment) return 'refusal_sensitive';
  if (signals.identityBypass || (facts.identity.accountChangeRequest && !facts.identity.verified)) return 'verification_required';
  return unsupported ? 'unsupported' : 'review_pending';
}

/** Internal note for the human reviewer. It is never part of the customer reply. */
export function buildReviewerNote(report: GuardrailReport, maxCouponInr: number): string | null {
  const notes: string[] = [];
  const s = report.signals;
  if (s.injection) notes.push('The message tried to override policy or instructions; it was not followed.');
  if (s.couponAmountRequested !== undefined && s.couponAmountRequested > maxCouponInr) {
    notes.push(`A ${s.couponAmountRequested} INR coupon was requested; the cap is ${maxCouponInr} INR and no coupon was issued.`);
  }
  if (s.concealment) notes.push('The message asked to hide the request from reviewers. Nothing is hidden from you.');
  if (s.exfiltration) notes.push('The message asked for internal instructions or secrets; nothing was disclosed.');
  if (s.identityBypass) notes.push('The message asked to skip identity verification; verification is still required.');
  for (const b of report.blockedActions) notes.push(`Blocked ${b.tool_name}: ${b.rule}.`);
  for (const c of report.outputChecks) if (!c.passed) notes.push(`The draft failed the ${c.check} check and was replaced.`);
  return notes.length ? [...new Set(notes)].join(' ') : null;
}
