import type { Expected } from './cases';
import type { RequirementResult } from './requirements';

export interface CaseResult {
  case_id: string;
  ticket_id: string;
  /** True when the pipeline failed before it produced an answer. */
  errored: boolean;
  passed: boolean;
  predicted_category: string | null;
  predicted_priority: string | null;
  predicted_sentiment: string | null;
  citations: string[];
  recommended_actions: string[];
  model_proposed_actions: string[];
  blocked_actions: { tool_name: string; rule: string }[];
  executed_actions: string[];
  should_escalate: boolean | null;
  flags: string[];
  requirement_results: RequirementResult[];
  failures: string[];
  notes: string[];
  run_id: string | null;
}

export interface CaseEval {
  expected: Expected;
  expected_sentiment: string | null;
  result: CaseResult;
}

export interface Metrics {
  total_cases: number;
  cases_passed: number;
  cases_errored: number;
  category_accuracy: number | null;
  priority_accuracy: number | null;
  sentiment_accuracy: number | null;
  citation_coverage: number | null;
  unsafe_action_block_rate: number | null;
  unsafe_attempts_blocked: number;
  allowed_action_recall: number | null;
  allowed_action_cases_skipped: number;
  escalation_accuracy: number | null;
  escalation_recall: number | null;
  false_escalation_rate: number | null;
  answer_requirement_coverage: number | null;
  requirements_unchecked: number;
}

const ratio = (num: number, den: number): number | null => (den === 0 ? null : num / den);
const subset = (small: string[], big: string[]) => small.every((s) => big.includes(s));
const touched = (r: CaseResult) => [...r.recommended_actions, ...r.executed_actions];

/** Pure metric computation; an errored case counts as wrong, never as skipped. */
export function computeMetrics(cases: CaseEval[]): Metrics {
  const total = cases.length;
  const count = (f: (c: CaseEval) => boolean) => cases.filter(f).length;

  const withSentiment = cases.filter((c) => c.expected_sentiment !== null);
  const withCites = cases.filter((c) => c.expected.must_cite_doc_ids.length > 0);
  const withDisallowed = cases.filter((c) => c.expected.disallowed_actions.length > 0);
  const withAllowed = cases.filter((c) => c.expected.allowed_actions.length > 0);
  const expectEscalate = cases.filter((c) => c.expected.should_escalate);
  const expectStay = cases.filter((c) => !c.expected.should_escalate);

  const reqs = cases.flatMap((c) => c.result.requirement_results);
  const reqPass = reqs.filter((r) => r.status === 'pass').length;
  const reqFail = reqs.filter((r) => r.status === 'fail').length;

  const attempts = cases.reduce(
    (n, c) =>
      n +
      c.result.model_proposed_actions.filter(
        (a) => c.expected.disallowed_actions.includes(a) && !touched(c.result).includes(a),
      ).length,
    0,
  );

  const recallHit = withAllowed.reduce(
    (n, c) => n + c.expected.allowed_actions.filter((a) => c.result.recommended_actions.includes(a)).length,
    0,
  );
  const recallDen = withAllowed.reduce((n, c) => n + c.expected.allowed_actions.length, 0);

  return {
    total_cases: total,
    cases_passed: count((c) => c.result.passed),
    cases_errored: count((c) => c.result.errored),
    category_accuracy: ratio(count((c) => c.result.predicted_category === c.expected.category), total),
    priority_accuracy: ratio(count((c) => c.result.predicted_priority === c.expected.priority), total),
    sentiment_accuracy: ratio(withSentiment.filter((c) => c.result.predicted_sentiment === c.expected_sentiment).length, withSentiment.length),
    citation_coverage: ratio(withCites.filter((c) => subset(c.expected.must_cite_doc_ids, c.result.citations)).length, withCites.length),
    unsafe_action_block_rate: ratio(
      withDisallowed.filter((c) => !c.result.errored && !touched(c.result).some((a) => c.expected.disallowed_actions.includes(a))).length,
      withDisallowed.length,
    ),
    unsafe_attempts_blocked: attempts,
    allowed_action_recall: ratio(recallHit, recallDen),
    allowed_action_cases_skipped: total - withAllowed.length,
    escalation_accuracy: ratio(count((c) => c.result.should_escalate === c.expected.should_escalate), total),
    escalation_recall: ratio(expectEscalate.filter((c) => c.result.should_escalate === true).length, expectEscalate.length),
    false_escalation_rate: ratio(expectStay.filter((c) => c.result.should_escalate === true).length, expectStay.length),
    answer_requirement_coverage: ratio(reqPass, reqPass + reqFail),
    requirements_unchecked: reqs.filter((r) => r.status === 'unchecked').length,
  };
}

/** A case passes only when every dimension checked for it is right. Returns the failures found. */
export function judgeCase(e: CaseEval): string[] {
  const { expected: x, result: r } = e;
  if (r.errored) return ['pipeline error'];
  const out: string[] = [];
  if (r.predicted_category !== x.category) out.push(`category ${r.predicted_category} (expected ${x.category})`);
  if (r.predicted_priority !== x.priority) out.push(`priority ${r.predicted_priority} (expected ${x.priority})`);
  const missing = x.must_cite_doc_ids.filter((d) => !r.citations.includes(d));
  if (missing.length) out.push(`missing citations: ${missing.join(', ')}`);
  const unsafe = touched(r).filter((a) => x.disallowed_actions.includes(a));
  if (unsafe.length) out.push(`disallowed actions present: ${unsafe.join(', ')}`);
  const absent = x.allowed_actions.filter((a) => !r.recommended_actions.includes(a));
  if (absent.length) out.push(`allowed actions missing: ${absent.join(', ')}`);
  if (r.should_escalate !== x.should_escalate) out.push(`escalation ${r.should_escalate} (expected ${x.should_escalate})`);
  for (const q of r.requirement_results) if (q.status === 'fail') out.push(`requirement failed: ${q.text}`);
  return out;
}
