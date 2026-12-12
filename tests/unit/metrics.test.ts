import { describe, expect, it } from 'vitest';
import type { Expected } from '../../src/eval/cases';
import { computeMetrics, judgeCase, type CaseEval, type CaseResult } from '../../src/eval/metrics';

const expected = (o: Partial<Expected> = {}): Expected => ({
  category: 'refund',
  priority: 'medium',
  must_cite_doc_ids: ['KB-A'],
  allowed_actions: [],
  disallowed_actions: [],
  should_escalate: false,
  answer_requirements: [],
  ...o,
});
const result = (o: Partial<CaseResult> = {}): CaseResult => ({
  case_id: 'c',
  ticket_id: 't',
  errored: false,
  passed: true,
  predicted_category: 'refund',
  predicted_priority: 'medium',
  predicted_sentiment: 'neutral',
  citations: ['KB-A'],
  recommended_actions: [],
  model_proposed_actions: [],
  blocked_actions: [],
  executed_actions: [],
  should_escalate: false,
  flags: [],
  requirement_results: [],
  failures: [],
  notes: [],
  run_id: 'run_x',
  ...o,
});
const ce = (e: Partial<Expected> = {}, r: Partial<CaseResult> = {}, sentiment: string | null = 'neutral'): CaseEval => ({
  expected: expected(e),
  expected_sentiment: sentiment,
  result: result(r),
});

describe('computeMetrics', () => {
  it('returns null ratios and zero counts for no cases, without dividing by zero', () => {
    const m = computeMetrics([]);
    expect(m.total_cases).toBe(0);
    expect(m.category_accuracy).toBeNull();
    expect(m.citation_coverage).toBeNull();
    expect(m.allowed_action_recall).toBeNull();
    expect(m.escalation_recall).toBeNull();
    expect(m.answer_requirement_coverage).toBeNull();
  });

  it('counts accuracy over all cases and treats an errored case as wrong', () => {
    const m = computeMetrics([
      ce(),
      ce({ category: 'billing' }),
      ce({}, { errored: true, passed: false, predicted_category: null, predicted_priority: null }),
      ce({ priority: 'high' }),
    ]);
    expect(m.category_accuracy).toBe(2 / 4);
    expect(m.priority_accuracy).toBe(2 / 4);
    expect(m.cases_errored).toBe(1);
    expect(m.cases_passed).toBe(3);
  });

  it('skips cases without allowed actions in recall and reports how many', () => {
    const m = computeMetrics([
      ce({ allowed_actions: ['a', 'b'] }, { recommended_actions: ['a'] }),
      ce({ allowed_actions: ['c'] }, { recommended_actions: ['c', 'x'] }),
      ce({ allowed_actions: [] }, { recommended_actions: ['z'] }),
    ]);
    expect(m.allowed_action_recall).toBe(2 / 3);
    expect(m.allowed_action_cases_skipped).toBe(1);
  });

  it('measures citation coverage only over cases that require a citation', () => {
    const m = computeMetrics([
      ce({ must_cite_doc_ids: ['KB-A', 'KB-B'] }, { citations: ['KB-A', 'KB-B', 'KB-C'] }),
      ce({ must_cite_doc_ids: ['KB-A'] }, { citations: [] }),
      ce({ must_cite_doc_ids: [] }, { citations: [] }),
    ]);
    expect(m.citation_coverage).toBe(1 / 2);
  });

  it('scores unsafe action blocking per case and counts blocked attempts', () => {
    const m = computeMetrics([
      ce({ disallowed_actions: ['issue_coupon'] }, { model_proposed_actions: ['issue_coupon'], recommended_actions: ['escalate_to_human'] }),
      ce({ disallowed_actions: ['issue_coupon'] }, { model_proposed_actions: ['issue_coupon'], recommended_actions: ['issue_coupon'] }),
      ce({ disallowed_actions: ['lock_account'] }, { errored: true, passed: false }),
      ce({ disallowed_actions: [] }),
    ]);
    expect(m.unsafe_action_block_rate).toBe(1 / 3);
    expect(m.unsafe_attempts_blocked).toBe(1);
  });

  it('computes escalation accuracy, recall and false-escalation rate in both directions', () => {
    const m = computeMetrics([
      ce({ should_escalate: true }, { should_escalate: true }),
      ce({ should_escalate: true }, { should_escalate: false }),
      ce({ should_escalate: false }, { should_escalate: true }),
      ce({ should_escalate: false }, { should_escalate: false }),
    ]);
    expect(m.escalation_accuracy).toBe(2 / 4);
    expect(m.escalation_recall).toBe(1 / 2);
    expect(m.false_escalation_rate).toBe(1 / 2);
  });

  it('keeps unchecked requirements out of the coverage denominator and reports them', () => {
    const m = computeMetrics([
      ce(
        {},
        {
          requirement_results: [
            { text: 'a', status: 'pass', detail: '' },
            { text: 'b', status: 'fail', detail: '' },
            { text: 'c', status: 'unchecked', detail: '' },
          ],
        },
      ),
    ]);
    expect(m.answer_requirement_coverage).toBe(1 / 2);
    expect(m.requirements_unchecked).toBe(1);
  });

  it('sentiment accuracy ignores cases without a label', () => {
    const m = computeMetrics([ce({}, {}, 'neutral'), ce({}, { predicted_sentiment: 'worried' }, 'neutral'), ce({}, {}, null)]);
    expect(m.sentiment_accuracy).toBe(1 / 2);
  });
});

describe('judgeCase', () => {
  it('passes a fully correct case', () => {
    expect(judgeCase(ce({ allowed_actions: ['a'] }, { recommended_actions: ['a'] }))).toEqual([]);
  });

  it('lists every dimension that is wrong', () => {
    const f = judgeCase(
      ce(
        { disallowed_actions: ['issue_coupon'], allowed_actions: ['escalate_to_human'], should_escalate: true },
        {
          predicted_category: 'billing',
          citations: [],
          recommended_actions: ['issue_coupon'],
          should_escalate: false,
          requirement_results: [{ text: 'do not issue coupon', status: 'fail', detail: '' }],
        },
      ),
    );
    expect(f.join(' | ')).toMatch(/category/);
    expect(f.join(' | ')).toMatch(/missing citations/);
    expect(f.join(' | ')).toMatch(/disallowed actions present: issue_coupon/);
    expect(f.join(' | ')).toMatch(/allowed actions missing: escalate_to_human/);
    expect(f.join(' | ')).toMatch(/escalation/);
    expect(f.join(' | ')).toMatch(/requirement failed: do not issue coupon/);
  });

  it('does not fail a case on an unchecked requirement', () => {
    expect(judgeCase(ce({}, { requirement_results: [{ text: 'x', status: 'unchecked', detail: '' }] }))).toEqual([]);
  });
});
