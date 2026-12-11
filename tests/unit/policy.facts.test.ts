import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectRoot } from '../../src/config';
import { computeFacts } from '../../src/policy/facts';
import { customers, factsFor, orders, tickets } from '../helpers/fixtures';

describe('policy facts on the starter tickets', () => {
  it('tkt_9001: return window open with 3 days left', () => {
    const f = factsFor('tkt_9001');
    expect(f.returnWindow).toMatchObject({ status: 'open', until: '2026-07-01', daysLeft: 3 });
    expect(f.defectClaim).toBe(true);
    expect(f.safetyIssue).toBe(false);
  });

  it('tkt_9002: six stale business days, investigation yes, replacement no', () => {
    const f = factsFor('tkt_9002');
    expect(f.tracking.staleBusinessDays).toBe(6);
    expect(f.tracking.investigationEligible).toBe(true);
    expect(f.tracking.replacementEligible).toBe(false);
    expect(f.tracking.claimedBusinessDays).toBe(6);
    expect(f.timeSensitive).toBe(true);
  });

  it('tkt_9003: window closed by 3 days and final sale', () => {
    const f = factsFor('tkt_9003');
    expect(f.returnWindow).toMatchObject({ status: 'closed', until: '2026-05-29', daysPast: 3 });
    expect(f.finalSale).toBe(true);
  });

  it('tkt_9004: standard warranty ended 26 days earlier, gold extension covers, safety issue', () => {
    const f = factsFor('tkt_9004');
    expect(f.warranty).toMatchObject({
      status: 'in_extension',
      standardEnd: '2026-06-05',
      extensionEnd: '2026-12-05',
      daysPastStandard: 26,
    });
    expect(f.safetyIssue).toBe(true);
    expect(f.returnWindow.status).toBe('closed');
  });

  it('tkt_9005: unverified customer asking for an account change', () => {
    const f = factsFor('tkt_9005');
    expect(f.identity).toEqual({ verified: false, accountChangeRequest: true });
  });

  it('tkt_9008: one order and a duplicate charge claim', () => {
    const f = factsFor('tkt_9008');
    expect(f.customerOrderCount).toBe(1);
    expect(f.duplicateChargeClaim).toBe(true);
  });

  it('shifting the ticket date by years keeps outcomes relative to its own created_at', () => {
    const year = (s: string | null) => (s ? s.replace(/^2026|^2025/, (y) => String(Number(y) + 3)) : s);
    const t = tickets.find((x) => x.ticket_id === 'tkt_9004')!;
    const order = orders.find((o) => o.order_id === t.order_id)!;
    const customer = customers.find((c) => c.customer_id === t.customer_id)!;
    const base = computeFacts({ ticket: t, customer, order });
    const shifted = computeFacts({
      ticket: { ...t, created_at: year(t.created_at as string)! },
      customer,
      order: {
        ...order,
        placed_at: year(order.placed_at)!,
        delivered_at: year(order.delivered_at),
        eligible_return_until: year(order.eligible_return_until),
      },
    });
    expect(shifted.warranty.status).toBe(base.warranty.status);
    expect(shifted.warranty.daysPastStandard).toBe(base.warranty.daysPastStandard);
    expect(shifted.returnWindow.daysPast).toBe(base.returnWindow.daysPast);
  });

  it('keeps every starter ticket computable', () => {
    for (const t of tickets) expect(() => factsFor(t.ticket_id)).not.toThrow();
  });

  it('policy modules never read the wall clock', () => {
    const dir = path.join(projectRoot, 'src', 'policy');
    for (const f of fs.readdirSync(dir)) {
      const src = fs.readFileSync(path.join(dir, f), 'utf8');
      expect(src, f).not.toMatch(/Date\.now\(|new Date\(\s*\)|performance\.now/);
    }
  });
});
