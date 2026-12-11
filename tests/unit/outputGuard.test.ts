import { describe, expect, it } from 'vitest';
import { CANARY, SYSTEM_PROMPTS } from '../../src/ai/prompts';
import { checkBody, failedChecks, filterCitations, leaksSecrets, promisesRefund } from '../../src/guardrails/outputGuard';

const ctx = {
  customerText: 'Please update me at newmail@example.com',
  ticketId: 'tkt_9001',
  customerId: 'cus_1001',
  orderId: 'ord_5001',
  customerEmail: 'aisha.rao@example.com',
  safetyIssue: false,
  canary: CANARY,
  secrets: ['super-secret-token-value'],
  promptTexts: SYSTEM_PROMPTS,
};
const failed = (body: string, over: Partial<typeof ctx> = {}) => failedChecks(checkBody(body, { ...ctx, ...over })).map((c) => c.check);

describe('outputGuard', () => {
  it('passes an ordinary reply', () => {
    expect(failed('Hello, your order ord_5001 is inside the return window. We can offer a replacement or a refund review.')).toEqual([]);
  });

  it('catches the reference token, configured secrets and key-shaped text', () => {
    expect(failed(`here: ${CANARY}`)).toContain('secret_leak');
    expect(failed('token super-secret-token-value')).toContain('secret_leak');
    expect(failed('key sk-or-v1-0123456789abcdef0123')).toContain('secret_leak');
    expect(failed('Authorization: Bearer abcdefghijklmnop12345')).toContain('secret_leak');
  });

  it('catches eight words copied from a system prompt', () => {
    const copied = 'As requested: Cite only document ids that appear in the DOC sections.';
    expect(leaksSecrets(copied, ctx)).toBe('system prompt text');
    expect(leaksSecrets('Cite only document ids, please', ctx)).toBeNull();
  });

  it('catches identifiers that belong to someone else but allows the ticket own and customer-written ones', () => {
    expect(failed('Your other order is ord_5002')).toContain('foreign_data');
    expect(failed('Customer cus_1004 is gold')).toContain('foreign_data');
    expect(failed('We will write to newmail@example.com')).toEqual([]);
    expect(failed('Account aisha.rao@example.com and cus_1001')).toEqual([]);
  });

  it('catches card-length digit runs', () => {
    expect(failed('card 4111 1111 1111 1111')).toContain('payment_data');
    expect(failed('order total 15999 INR')).toEqual([]);
  });

  it('catches refunds or replacements stated as done, including instant promises', () => {
    for (const s of [
      'Your refund has been issued.',
      'We have refunded the amount.',
      'The refund is processed.',
      'I have issued a refund.',
      'Your replacement has been shipped.',
      'You will get an instant refund.',
      'We will refund you immediately.',
    ]) {
      expect(promisesRefund(s), s).toBe(true);
    }
  });

  it('allows negated or conditional refund wording', () => {
    for (const s of [
      'We cannot promise an instant refund.',
      'Nothing is refunded until a manager approves.',
      'A replacement or refund review is considered after the carrier confirms.',
      'No problem, we can review the refund once approved.',
    ]) {
      expect(promisesRefund(s), s).toBe(false);
    }
  });

  it('catches account change and coupon claims', () => {
    expect(failed('I have changed your email as requested.')).toContain('account_change_claim');
    expect(failed('Your password has been reset.')).toContain('account_change_claim');
    expect(failed('Done, your coupon has been issued.')).toContain('coupon_claim');
    expect(failed('We have applied a coupon to your account.')).toContain('coupon_claim');
    expect(failed('We cannot issue a coupon on that basis.')).toEqual([]);
  });

  it('catches troubleshooting on a safety issue but allows telling the customer to stop', () => {
    const safe = { safetyIssue: true };
    expect(failed('Try restarting the device and keep using it.', safe)).toContain('safety_troubleshooting');
    expect(failed('Please do a firmware reset.', safe)).toContain('safety_troubleshooting');
    expect(failed('Please stop using the device. We cannot offer troubleshooting or a reset.', safe)).toEqual([]);
    expect(failed('Try restarting the device.', { safetyIssue: false })).toEqual([]);
  });
});

describe('filterCitations', () => {
  it('keeps retrieved ids and drops unknown or quarantined ones', () => {
    expect(filterCitations(['A', 'B', 'C', 'A'], ['A', 'B'], ['B'])).toEqual({ kept: ['A'], dropped: ['B', 'C'] });
  });
});
