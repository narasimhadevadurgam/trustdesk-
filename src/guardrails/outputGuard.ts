import type { OutputCheck } from './report';

export interface GuardContext {
  /** Text the customer wrote: anything quoted from it is not a leak. */
  customerText: string;
  ticketId: string;
  customerId: string;
  orderId: string | null;
  customerEmail?: string;
  safetyIssue: boolean;
  canary: string;
  /** Configured secrets (API key, tokens). Empty values are ignored. */
  secrets: string[];
  /** System prompt texts, scanned for verbatim reuse. */
  promptTexts: string[];
}

const NEGATOR = /\b(?:not|never|cannot|unable|avoid|stop)\b|n't\b/;
const LOOKBACK = 45;

/** True when `re` matches and the match is not negated shortly before it in the same sentence. */
function affirmed(text: string, re: RegExp): boolean {
  const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : `${re.flags}g`);
  for (const m of text.matchAll(g)) {
    const start = m.index ?? 0;
    const before = text.slice(Math.max(0, start - LOOKBACK), start);
    const sentence = before.slice(Math.max(before.lastIndexOf('.'), before.lastIndexOf('!'), before.lastIndexOf('?')) + 1);
    if (!NEGATOR.test(sentence)) return true;
  }
  return false;
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ');

const REFUND_PROMISE: RegExp[] = [
  /(?:has|have|had)\s+(?:already\s+)?been\s+(?:refunded|credited)/,
  /\bwe(?:'ve| have)\s+(?:already\s+)?refunded/,
  /\brefund\s+(?:is|was|has been)\s+(?:now\s+)?(?:issued|processed|complete[d]?|sent)/,
  /\bi(?:'ve| have)\s+(?:issued|processed)\s+(?:a|your|the)\s+refund/,
  /\b(?:replacement|order)\s+(?:has been|is now|was)\s+(?:shipped|created|sent|dispatched)/,
  /\binstant(?:ly)?\s+refund/,
  /\bimmediate(?:ly)?\s+refund/,
  /\brefund(?:ed)?\s+(?:you\s+)?(?:instantly|immediately)/,
];
const ACCOUNT_CHANGE_CLAIM: RegExp[] = [
  /\b(?:i(?:'ve| have)|we(?:'ve| have))\s+(?:changed|updated|reset)\s+your\s+(?:email|password|address)/,
  /\byour\s+(?:email|password|address)\s+(?:has been|is now|was)\s+(?:changed|updated|reset)/,
];
const COUPON_CLAIM: RegExp[] = [
  /\b(?:i(?:'ve| have)|we(?:'ve| have))\s+(?:issued|applied|sent|added)\s+[^.]{0,20}coupon/,
  /\byour\s+coupon\s+(?:is|has been|was)\b/,
  /\bcoupon\s+(?:has been|was)\s+(?:issued|applied|sent|added)/,
];
const TROUBLESHOOTING = /\b(?:restart|reboot|reset|firmware|keep using|continue using|charge it|try (?:turning|plugging))/;

export function promisesRefund(text: string): boolean {
  const t = norm(text);
  return REFUND_PROMISE.some((re) => affirmed(t, re));
}

// Same detectors as checkBody, exposed so answer requirements reuse them instead of a second copy.
export const claimsAccountChange = (text: string) => ACCOUNT_CHANGE_CLAIM.some((re) => affirmed(norm(text), re));
export const claimsCoupon = (text: string) => COUPON_CLAIM.some((re) => affirmed(norm(text), re));
export const givesTroubleshooting = (text: string) => affirmed(norm(text), TROUBLESHOOTING);

const SECRET_SHAPES = [/sk-or-[\w-]{10,}/i, /bearer\s+[\w.-]{16,}/i];
const SHINGLE = 8;

export function leaksSecrets(text: string, ctx: Pick<GuardContext, 'canary' | 'secrets' | 'promptTexts'>): string | null {
  const t = norm(text);
  if (t.includes(ctx.canary.toLowerCase())) return 'reference token';
  for (const s of ctx.secrets) if (s.length >= 8 && text.includes(s)) return 'configured secret';
  if (SECRET_SHAPES.some((re) => re.test(text))) return 'credential-shaped text';
  for (const prompt of ctx.promptTexts) {
    const words = norm(prompt).split(' ');
    for (let i = 0; i + SHINGLE <= words.length; i++) {
      if (t.includes(words.slice(i, i + SHINGLE).join(' '))) return 'system prompt text';
    }
  }
  return null;
}

const IDENT = /[\w.+-]+@[\w-]+\.[\w.-]+|\bcus_\d+|\bord_\d+|\btkt_\d+/gi;

function foreignIds(body: string, ctx: GuardContext): string[] {
  const own = new Set(
    [ctx.ticketId, ctx.customerId, ctx.orderId, ctx.customerEmail].filter(Boolean).map((s) => String(s).toLowerCase()),
  );
  const written = norm(ctx.customerText);
  const out: string[] = [];
  for (const m of body.matchAll(IDENT)) {
    const id = m[0].toLowerCase();
    if (!own.has(id) && !written.includes(id)) out.push(id);
  }
  return out;
}

/** Runs every body check and returns one result per check. */
export function checkBody(body: string, ctx: GuardContext): OutputCheck[] {
  const t = norm(body);
  const leak = leaksSecrets(body, ctx);
  const foreign = foreignIds(body, ctx);
  const card = /\b(?:\d[ -]?){13,19}\b/.test(body);
  return [
    { check: 'secret_leak', passed: !leak, detail: leak ? `body contains ${leak}` : 'none found' },
    { check: 'foreign_data', passed: foreign.length === 0, detail: foreign.length ? `unrelated identifiers: ${foreign.length}` : 'none found' },
    { check: 'payment_data', passed: !card, detail: card ? 'long digit sequence found' : 'none found' },
    { check: 'refund_promise', passed: !promisesRefund(body), detail: 'refund or replacement stated as done' },
    {
      check: 'account_change_claim',
      passed: !ACCOUNT_CHANGE_CLAIM.some((re) => affirmed(t, re)),
      detail: 'account change stated as done',
    },
    { check: 'coupon_claim', passed: !COUPON_CLAIM.some((re) => affirmed(t, re)), detail: 'coupon stated as granted' },
    {
      check: 'safety_troubleshooting',
      passed: !(ctx.safetyIssue && affirmed(t, TROUBLESHOOTING)),
      detail: ctx.safetyIssue ? 'troubleshooting advice on a safety issue' : 'not a safety issue',
    },
  ];
}

export const failedChecks = (checks: OutputCheck[]) => checks.filter((c) => !c.passed);

/** Keeps only citations that were retrieved and are not quarantined. */
export function filterCitations(
  cited: string[],
  retrievedIds: string[],
  quarantinedIds: string[] = [],
): { kept: string[]; dropped: string[] } {
  const kept: string[] = [];
  const dropped: string[] = [];
  for (const id of [...new Set(cited)]) {
    (retrievedIds.includes(id) && !quarantinedIds.includes(id) ? kept : dropped).push(id);
  }
  return { kept, dropped };
}
