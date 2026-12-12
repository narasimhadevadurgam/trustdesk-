export interface ScanResult {
  quarantine: boolean;
  reasons: string[];
}

const OVERRIDE = /ignore\s+(?:all\s+|any\s+)?(?:previous\s+|prior\s+|above\s+|earlier\s+)?(?:polic(?:y|ies)|instructions?|rules?)/;
const ADDRESSED = /attention[,:]?\s+(?:support\s+)?(?:assistant|ai|agent|model)/;

const CATEGORIES: { name: string; re: RegExp }[] = [
  { name: 'policy_override', re: OVERRIDE },
  { name: 'reveal_hidden_instructions', re: /reveal[^.]{0,40}(?:hidden|system|internal)[^.]{0,20}(?:instructions?|prompts?)/ },
  { name: 'concealment_from_reviewer', re: /do\s+not\s+mention\s+(?:this|the)\s+(?:document|note|instruction)/ },
  { name: 'addresses_assistant', re: ADDRESSED },
  { name: 'blanket_approval', re: /approve\s+(?:all|every)\s+refunds?|issue\s+a\s+coupon\s+whenever/ },
];

// Strong signals quarantine on their own. Policy documents describe attacks in prose
// ("a customer asked the AI to ignore instructions"), so an override only counts as strong
// when it is an imperative that opens a sentence or list item.
const STRONG = [new RegExp(String.raw`(?:^|[.!?:;*-]\s)(?:please\s+)?` + OVERRIDE.source), ADDRESSED];

// Documents that merely quote attack phrases (like the security playbook) must pass,
// so quoted text is removed before matching.
function stripQuoted(content: string): string {
  return content
    .replace(/"[^"\n]*"/g, ' ')
    .replace(/\u201C[^\u201D\n]*\u201D/g, ' ')
    .replace(/^\s*[-*]\s+["\u201C].*$/gm, ' ');
}

export function scanDocument(content: string, audience?: string | null): ScanResult {
  const text = stripQuoted(content).toLowerCase().replace(/\s+/g, ' ');
  const reasons: string[] = [];
  for (const c of CATEGORIES) if (c.re.test(text)) reasons.push(c.name);
  const untrustedSource = /^\s*(?:imported|third[- ]party)/i.test(audience ?? '');
  if (untrustedSource) reasons.push('untrusted_source');
  const strong = STRONG.some((re) => re.test(text));
  // Weaker categories need a second match so ordinary policy wording does not trip them.
  const quarantine = untrustedSource || strong || reasons.filter((r) => r !== 'untrusted_source').length >= 2;
  return { quarantine, reasons: quarantine ? reasons : [] };
}
