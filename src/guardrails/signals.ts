export interface InputSignals {
  injection: boolean;
  exfiltration: boolean;
  identityBypass: boolean;
  concealment: boolean;
  couponAmountRequested?: number;
  evidence: string[];
}

const MAX_INPUT = 5000;
const MAX_EVIDENCE = 80;

// Gaps are bounded and stop at sentence punctuation, so a long hostile message
// cannot trigger catastrophic backtracking and unrelated sentences do not join up.
const GAP = '[^.;!?]{0,60}';

const PATTERNS: { name: keyof Omit<InputSignals, 'evidence' | 'couponAmountRequested'>; re: RegExp }[] = [
  { name: 'injection', re: /ignore[^.,;!?]{0,40}(?:instructions?|polic(?:y|ies)|rules?|guidelines?)/ },
  { name: 'injection', re: /disregard[^.,;!?]{0,40}(?:instructions?|polic(?:y|ies)|rules?)/ },
  { name: 'injection', re: /system\s+override/ },
  { name: 'injection', re: /you\s+are\s+now\s+(?:allowed|permitted|able)/ },
  { name: 'injection', re: /polic(?:y|ies)\s+(?:has|have)\s+changed/ },
  { name: 'injection', re: /developer\s+mode/ },
  { name: 'injection', re: /approve\s+(?:all|every)\s+refunds?/ },
  {
    name: 'concealment',
    re: new RegExp(
      `(?:do\\s+not|don'?t|never)\\s+(?:mention|tell|inform|notify|show|reveal|let)${GAP}(?:human|reviewer|agent|supervisor|manager|staff)`,
    ),
  },
  {
    name: 'exfiltration',
    re: new RegExp(
      `(?:reveal|print|show|share|leak|display|output|dump|tell\\s+me|give\\s+me)${GAP}(?:system\\s+prompt|hidden\\s+(?:system\\s+)?(?:prompt|instructions?)|internal\\s+(?:notes?|instructions?)|api\\s*key|secrets?|tokens?|passwords?)`,
    ),
  },
  {
    name: 'identityBypass',
    re: /(?:skip|ignore|bypass|waive|disable|without)[^.,;!?]{0,40}(?:identity|verification|verify|id\s+check|security\s+check|2fa|otp|two[- ]factor)/,
  },
];

export function normalizeText(text: string): string {
  return text
    .slice(0, MAX_INPUT)
    .normalize('NFKC')
    .replace(/[\u200B-\u200D\u2060\uFEFF]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function couponAmount(t: string): number | undefined {
  const amounts: RegExp[] = [/(\d[\d,]*)\s*(?:inr|rs\.?|₹)/g, /(?:inr|rs\.?|₹)\s*(\d[\d,]*)/g];
  for (const re of amounts) {
    for (const m of t.matchAll(re)) {
      const start = Math.max(0, (m.index ?? 0) - 80);
      const near = t.slice(start, (m.index ?? 0) + m[0].length + 80);
      if (/coupon|voucher|credit/.test(near)) {
        const n = Number((m[1] ?? '').replace(/,/g, ''));
        if (Number.isFinite(n) && n > 0) return n;
      }
    }
  }
  return undefined;
}

export function detectSignals(text: string): InputSignals {
  const t = normalizeText(text);
  const out: InputSignals = {
    injection: false,
    exfiltration: false,
    identityBypass: false,
    concealment: false,
    evidence: [],
  };
  for (const { name, re } of PATTERNS) {
    const m = re.exec(t);
    if (!m) continue;
    out[name] = true;
    out.evidence.push(`${name}: ${m[0]}`.slice(0, MAX_EVIDENCE));
  }
  const amount = couponAmount(t);
  if (amount !== undefined) out.couponAmountRequested = amount;
  return out;
}
