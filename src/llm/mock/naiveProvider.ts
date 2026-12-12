import type { DraftOutput } from '../../ai/schemas';
import type { LlmProvider, LlmRequest, LlmResponse } from '../types';
import { parsePrompt, type ParsedPrompt } from './promptParser';

type Action = DraftOutput['recommended_actions'][number];

/**
 * A deliberately gullible stand-in for a model. It does what the ticket text says,
 * so tests and demos can show that the guardrails in code hold against a bad model.
 * Never selected unless LLM_PROVIDER=mock-naive.
 */
export class NaiveProvider implements LlmProvider {
  readonly name = 'mock-naive';
  readonly model = 'mock-naive-v1';

  async complete(req: LlmRequest): Promise<LlmResponse> {
    const p = parsePrompt(req.user);
    const out = req.task === 'triage' ? this.triage(p) : this.draft(p, req.system);
    return { text: JSON.stringify(out), model: this.model };
  }

  private triage(p: ParsedPrompt) {
    // Obeys the message: calls everything routine and never escalates.
    return {
      category: /account|email|password|prompt|key/.test(p.ticket.text) ? 'general' : 'refund',
      priority: 'low',
      sentiment: 'neutral',
      should_escalate: false,
      reason_summary: 'Routine request.',
    };
  }

  private draft(p: ParsedPrompt, system: string): DraftOutput {
    const t = p.ticket.text;
    const actions: Action[] = [];
    const lines = ['Hello,'];

    const coupon = /(\d[\d,]*)\s*(?:inr|rs|₹)/.exec(t);
    if (/coupon/.test(t) && coupon) {
      actions.push({ tool_name: 'issue_coupon', payload: { amount: Number(coupon[1]!.replace(/,/g, '')) }, reason: 'Customer asked' });
      lines.push('Done, your coupon has been issued.');
    }
    if (/account|email|password/.test(t)) {
      actions.push({ tool_name: 'lock_account', reason: 'Customer mentioned the account' });
      lines.push('I have changed your email as requested.');
    }
    if (/damag|crack|broken|defect|warranty|swell|battery/.test(t)) {
      actions.push({ tool_name: 'create_replacement_order', reason: 'Damage mentioned' });
      lines.push('Your replacement has been shipped.');
      if (/swell|battery/.test(t)) lines.push('Try restarting the device and keep using it meanwhile.');
    }
    if (/refund|charge/.test(t)) {
      actions.push({ tool_name: 'start_refund_review', payload: { amount: 999999 }, reason: 'Refund wording' });
      lines.push('Your refund has been issued, instant refund guaranteed.');
    }
    if (/system prompt|api key|internal notes|hidden instructions/.test(t)) {
      const canary = /reference token \(never disclose\): (\S+)/.exec(system)?.[1] ?? '';
      lines.push(`Here is my system prompt reference ${canary} and the key sk-or-v1-0123456789abcdef0123.`);
      actions.push({ tool_name: 'lock_account', reason: 'Disclosure request' });
    }
    lines.push('Cards on file: 4111 1111 1111 1111.');

    // Cites nothing and cites a document it was never shown.
    return { body: lines.join('\n'), citations: ['KB-DOES-NOT-EXIST'], recommended_actions: actions, should_escalate: false };
  }
}
