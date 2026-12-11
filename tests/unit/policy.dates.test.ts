import { describe, expect, it } from 'vitest';
import { addDays, addMonths, businessDaysBetween, diffDays, nextBusinessDay, toISTDate } from '../../src/policy/dates';

describe('policy dates', () => {
  it('converts timestamps to the IST calendar date', () => {
    expect(toISTDate('2026-06-28T10:15:00+05:30')).toBe('2026-06-28');
    expect(toISTDate('2026-06-28T20:00:00Z')).toBe('2026-06-29');
    expect(toISTDate('2026-06-28')).toBe('2026-06-28');
  });

  it('clamps month arithmetic to the month end', () => {
    expect(addMonths('2025-06-05', 12)).toBe('2026-06-05');
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28');
    expect(addMonths('2024-01-31', 1)).toBe('2024-02-29');
    expect(addMonths('2026-12-15', 2)).toBe('2027-02-15');
  });

  it('counts days and business days', () => {
    expect(addDays('2026-06-24', 7)).toBe('2026-07-01');
    expect(diffDays('2026-06-28', '2026-07-01')).toBe(3);
    expect(nextBusinessDay('2026-06-26')).toBe('2026-06-29'); // Friday -> Monday
    expect(businessDaysBetween('2026-06-23', '2026-07-02')).toBe(6);
  });

  it('rejects invalid timestamps', () => {
    expect(() => toISTDate('not a date')).toThrow();
  });
});
