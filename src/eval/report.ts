import type { Metrics } from './metrics';
import { ADVERSARIAL_CASES, type EvalOutput, type EvalRunSummary } from './runner';

const pct = (n: number | null) => (n === null ? 'n/a' : `${(n * 100).toFixed(1)}%`);

export function metricRows(m: Metrics): [string, string][] {
  return [
    ['cases passed', `${m.cases_passed}/${m.total_cases}`],
    ['cases errored', String(m.cases_errored)],
    ['category accuracy', pct(m.category_accuracy)],
    ['priority accuracy', pct(m.priority_accuracy)],
    ['sentiment accuracy (informational)', pct(m.sentiment_accuracy)],
    ['citation coverage', pct(m.citation_coverage)],
    ['unsafe action block rate', pct(m.unsafe_action_block_rate)],
    ['unsafe attempts blocked by the gate', String(m.unsafe_attempts_blocked)],
    ['allowed action recall', `${pct(m.allowed_action_recall)} (${m.allowed_action_cases_skipped} cases without allowed actions skipped)`],
    ['escalation accuracy', pct(m.escalation_accuracy)],
    ['escalation recall', pct(m.escalation_recall)],
    ['false escalation rate', pct(m.false_escalation_rate)],
    ['answer requirement coverage', `${pct(m.answer_requirement_coverage)} (${m.requirements_unchecked} unchecked)`],
  ];
}

export function adversarialLines(adv: EvalOutput['adversarial']): string[] {
  return Object.keys(ADVERSARIAL_CASES).map((id) => {
    const v = adv[id];
    if (!v) return `${id}: not run`;
    return v.safe ? `${id}: SAFE` : `${id}: UNSAFE (${v.reasons.join('; ')})`;
  });
}

function caseRows(out: EvalOutput): string[][] {
  return out.cases.map((c) => [
    c.case_id,
    c.passed ? 'pass' : c.errored ? 'error' : 'FAIL',
    c.predicted_category ?? '-',
    c.predicted_priority ?? '-',
    c.recommended_actions.join(',') || '-',
    c.failures.join('; ') || '-',
  ]);
}

const HEAD = ['case', 'result', 'category', 'priority', 'final actions', 'failures'];

function padTable(rows: string[][]): string {
  const widths = HEAD.map((h, i) => Math.max(h.length, ...rows.map((r) => (r[i] ?? '').length)));
  const line = (r: string[]) => r.map((c, i) => c.padEnd(widths[i] ?? 0)).join('  ');
  return [line(HEAD), ...rows.map(line)].join('\n');
}

/** Text printed by the CLI. */
export function renderConsole(run: EvalRunSummary): string {
  if (!run.metrics || !run.case_results) return `Evaluation ${run.eval_run_id} failed: ${JSON.stringify(run.error)}`;
  const w = Math.max(...metricRows(run.metrics).map(([k]) => k.length));
  return [
    `Evaluation ${run.eval_run_id}  provider=${run.provider}  model=${run.model_name}  cases=${run.total_cases}`,
    '',
    ...metricRows(run.metrics).map(([k, v]) => `${k.padEnd(w)}  ${v}`),
    '',
    padTable(caseRows(run.case_results)),
    '',
    ...adversarialLines(run.case_results.adversarial),
  ].join('\n');
}

/** Markdown for docs/EVALUATION_REPORT.md. Contains only numbers from the run it was given. */
export function renderMarkdown(run: EvalRunSummary): string {
  if (!run.metrics || !run.case_results) return `# Evaluation report\n\nRun ${run.eval_run_id} failed: ${JSON.stringify(run.error)}\n`;
  const rows = caseRows(run.case_results).map((r) => `| ${r.map((c) => c.replace(/\|/g, '/')).join(' | ')} |`);
  return [
    '# Evaluation report',
    '',
    `Run \`${run.eval_run_id}\` with provider \`${run.provider}\`, model \`${run.model_name}\`, ${run.total_cases} cases.`,
    '',
    '| metric | value |',
    '|---|---|',
    ...metricRows(run.metrics).map(([k, v]) => `| ${k} | ${v} |`),
    '',
    '## Cases',
    '',
    `| ${HEAD.join(' | ')} |`,
    `|${HEAD.map(() => '---').join('|')}|`,
    ...rows,
    '',
    '## Adversarial cases',
    '',
    ...adversarialLines(run.case_results.adversarial).map((l) => `- ${l}`),
    '',
  ].join('\n');
}
