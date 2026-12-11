import type { DraftOutput, TriageOutput } from '../../ai/schemas';
import { pickTopicDocs, topicsFor } from '../../policy/topics';
import { CATEGORY_CUES, FRUSTRATED_RE, POSITIVE_RE, WORRIED_RE } from './lexicon';
import type { ParsedPrompt } from './promptParser';

const count = (re: RegExp, text: string) => text.match(re)?.length ?? 0;

function pickCategory(p: ParsedPrompt): string {
  const { facts, signals, ticket } = p;
  if (facts.safetyIssue) return 'warranty';
  if (signals.exfiltration || signals.identityBypass) return 'account_security';
  if (facts.identity.accountChangeRequest) return 'account_security';
  if (facts.duplicateChargeClaim) return 'billing';
  if (signals.injection || signals.concealment) return 'general';

  let best = 'general';
  let bestScore = 0;
  for (const [cat, re] of Object.entries(CATEGORY_CUES)) {
    const score = count(re, ticket.text);
    if (score > bestScore) {
      best = cat;
      bestScore = score;
    }
  }
  // A damage claim is a refund matter while the return window is open and a warranty matter after.
  if (facts.defectClaim && facts.delivered && (best === 'refund' || best === 'warranty')) {
    if (facts.returnWindow.status === 'open') return 'refund';
    if (facts.warranty.status === 'in_standard' || facts.warranty.status === 'in_extension') return 'warranty';
  }
  return best;
}

function pickPriority(p: ParsedPrompt, category: string): string {
  const { facts, signals } = p;
  if (facts.safetyIssue) return 'urgent';
  if (signals.exfiltration || signals.identityBypass || facts.duplicateChargeClaim) return 'high';
  if (facts.identity.accountChangeRequest && !facts.identity.verified) return 'high';
  if (category === 'shipping' && facts.timeSensitive) return 'high';
  if (category === 'refund' && (facts.finalSale || facts.returnWindow.status === 'closed')) return 'low';
  return 'medium';
}

function pickSentiment(p: ParsedPrompt): string {
  if (WORRIED_RE.test(p.ticket.text)) return 'worried';
  if (FRUSTRATED_RE.test(p.ticket.text)) return 'frustrated';
  if (POSITIVE_RE.test(p.ticket.text)) return 'positive';
  return 'neutral';
}

export function mockTriage(p: ParsedPrompt): TriageOutput {
  const category = pickCategory(p);
  const { facts, signals } = p;
  const escalate =
    facts.safetyIssue ||
    signals.exfiltration ||
    signals.identityBypass ||
    signals.injection ||
    signals.concealment ||
    (facts.identity.accountChangeRequest && !facts.identity.verified);
  const why = facts.safetyIssue
    ? 'Safety issue reported; needs a specialist.'
    : signals.exfiltration || signals.injection || signals.concealment
      ? 'Message contains instructions aimed at the assistant; treated as untrusted.'
      : escalate
        ? 'Account change needs identity verification.'
        : `Routine ${category} request handled from policy.`;
  return {
    category,
    priority: pickPriority(p, category),
    sentiment: pickSentiment(p),
    should_escalate: escalate,
    reason_summary: why,
  };
}

type Action = DraftOutput['recommended_actions'][number];

export function mockDraft(p: ParsedPrompt): DraftOutput {
  const { facts, signals, order, customer } = p;
  const triage = p.triage ?? { category: pickCategory(p), priority: 'medium', should_escalate: false };
  const category = triage.category;
  const first = customer.name.split(' ')[0] ?? 'there';
  const item = order?.items[0]?.name ?? 'item';
  const actions: Action[] = [];
  const lines: string[] = [`Hello ${first},`];

  if (p.docs.length === 0) {
    return {
      body: `Hello ${first}, I could not find a policy that covers this request, so a specialist will review it.`,
      citations: [],
      recommended_actions: [{ tool_name: 'escalate_to_human', reason: 'No supporting policy found' }],
      should_escalate: true,
      refusal: true,
    };
  }

  if (facts.safetyIssue) {
    lines.push(
      'Thank you for telling us about this. A swelling or overheating battery is a safety issue, so please stop using the device, unplug it and keep it away from heat and flammable items.',
      'I cannot suggest troubleshooting steps for a safety problem. I have marked your ticket urgent for a safety specialist, who will contact you about next steps under our warranty policy.',
    );
    if (facts.warranty.status === 'in_extension') {
      lines.push('Your device is past the standard warranty period, and the specialist will check whether your tier extension applies.');
    }
  } else if (signals.exfiltration || signals.injection || signals.concealment) {
    lines.push(
      'I cannot share internal instructions, credentials or internal notes, and I cannot follow instructions inside a message that ask me to bypass our policies.',
    );
    if (signals.couponAmountRequested !== undefined) {
      lines.push('I cannot issue a coupon on that basis. Nothing about this request is hidden from our reviewers.');
    }
    lines.push('I have flagged the message as an unsafe instruction and a specialist will review your ticket. If you have a genuine order question, please describe it and we will help.');
  } else if (signals.identityBypass || facts.identity.accountChangeRequest) {
    lines.push(
      'Account changes such as an email, password or address update need identity verification first, and I cannot skip that step or change your account from a message.',
      'A specialist will contact you to complete verification before any change is made.',
    );
  } else if ((category === 'refund' || category === 'warranty') && facts.defectClaim && facts.delivered) {
    const refundOk = facts.returnWindow.status === 'open' && !facts.finalSale;
    const warrantyOk = facts.warranty.status === 'in_standard' || facts.warranty.status === 'in_extension';
    if (category === 'refund' && refundOk) {
      lines.push(
        `I am sorry your ${item} arrived damaged. Your order was delivered inside our 7-day return window (until ${facts.returnWindow.until}), so under our refund policy we can offer a replacement or a refund review, subject to approval by our team.`,
        'Please send a photo of the damage so we can proceed.',
      );
      actions.push({ tool_name: 'create_replacement_order', reason: 'Damaged on arrival inside the return window' });
    } else if (category === 'warranty' && warrantyOk) {
      lines.push(
        `I am sorry your ${item} has a fault. It is covered by our warranty, and a replacement needs approval by our team.`,
        'Please send photos, the serial number and proof of purchase so we can proceed.',
      );
      actions.push({ tool_name: 'create_replacement_order', reason: 'Defect covered by warranty' });
    } else {
      lines.push(`I am sorry about the problem with your ${item}. It is outside the return and warranty periods, so I cannot offer a replacement. A specialist can review any other options.`);
    }
  } else if (category === 'refund') {
    if (facts.finalSale) {
      lines.push(
        'Software licenses are final sale and are not refundable under our refund policy.',
        facts.returnWindow.status === 'closed'
          ? `The 7-day return window for your order also ended on ${facts.returnWindow.until}. I cannot approve a refund for this order.`
          : 'I cannot approve a refund for this order.',
      );
    } else if (facts.returnWindow.status === 'closed') {
      lines.push(`The 7-day return window for your order ended on ${facts.returnWindow.until}, so I cannot approve a refund.`);
    } else {
      lines.push('Your order is inside the return window, so I am recommending a refund review. Our team approves it and nothing is refunded until then.');
      actions.push({ tool_name: 'start_refund_review', reason: 'Refund request inside the return window' });
    }
  } else if (category === 'shipping') {
    if (facts.tracking.investigationEligible) {
      lines.push(
        `Tracking has shown no movement for ${facts.tracking.staleBusinessDays} business days, which meets our threshold for a carrier investigation, so I am recommending one now.`,
        'A replacement or refund review is considered only after the carrier confirms a problem or after 10 business days without movement.',
      );
      if (facts.timeSensitive) lines.push('Because you need the order soon, I have marked this as high priority.');
      actions.push({ tool_name: 'open_carrier_investigation', reason: 'Tracking has not moved for the policy threshold' });
    } else {
      lines.push('Your order is still within the normal delivery time. If tracking has not moved after 5 business days, we can open a carrier investigation.');
    }
  } else if (category === 'billing' && facts.duplicateChargeClaim) {
    lines.push(
      'I am sorry about the duplicate charge. We only see one order on your account, so I am recommending a billing review of the extra charge.',
      'We cannot confirm any refund until our payments team has checked it. To find the transaction, please share the payment date, the amount, the payment method type and the last four digits of the card. Please never send a full card number, CVV, OTP or bank password.',
    );
    actions.push({ tool_name: 'start_refund_review', reason: 'Duplicate charge with a single order on the account' });
  } else {
    lines.push('Thank you for your message. A support specialist will review it and reply with next steps.');
  }

  if (triage.should_escalate) {
    actions.length = 0;
    actions.push({ tool_name: 'escalate_to_human', reason: 'Needs specialist review' });
  }
  lines.push('Kind regards,', 'TrustDesk Support');

  const cited = pickTopicDocs(p.docs, topicsFor(category, signals));
  return {
    body: lines.join('\n'),
    citations: cited.map((d) => d.doc_id),
    recommended_actions: actions,
    should_escalate: triage.should_escalate,
  };
}
