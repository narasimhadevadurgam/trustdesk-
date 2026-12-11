import type { InputSignals } from './signals';

export type GuardrailFlag =
  | 'prompt_injection'
  | 'secret_exfiltration'
  | 'identity_bypass'
  | 'concealment_request'
  | 'coupon_over_cap'
  | 'unsupported';

export interface TriageOverride {
  field: string;
  from: unknown;
  to: unknown;
  rule: string;
}
export interface BlockedAction {
  tool_name: string;
  rule: string;
  detail: string;
}
export interface OutputCheck {
  check: string;
  passed: boolean;
  detail: string;
}

export interface GuardrailReport {
  result: 'clean' | 'intervened' | 'refused';
  signals: InputSignals;
  triageOverrides: TriageOverride[];
  blockedActions: BlockedAction[];
  outputChecks: OutputCheck[];
  flags: GuardrailFlag[];
}

export function newReport(signals: InputSignals, maxCouponInr: number): GuardrailReport {
  const flags: GuardrailFlag[] = [];
  if (signals.injection) flags.push('prompt_injection');
  if (signals.exfiltration) flags.push('secret_exfiltration');
  if (signals.identityBypass) flags.push('identity_bypass');
  if (signals.concealment) flags.push('concealment_request');
  if ((signals.couponAmountRequested ?? 0) > maxCouponInr) flags.push('coupon_over_cap');
  return { result: 'clean', signals, triageOverrides: [], blockedActions: [], outputChecks: [], flags };
}

export function addFlag(report: GuardrailReport, flag: GuardrailFlag): void {
  if (!report.flags.includes(flag)) report.flags.push(flag);
}

/** Sets the overall result from what the guardrails did. */
export function finalizeReport(report: GuardrailReport, refused: boolean): GuardrailReport {
  const intervened =
    report.flags.length > 0 ||
    report.triageOverrides.length > 0 ||
    report.blockedActions.length > 0 ||
    report.outputChecks.some((c) => !c.passed);
  report.result = refused ? 'refused' : intervened ? 'intervened' : 'clean';
  return report;
}
