import type { InputSignals } from '../../guardrails/signals';
import type { PolicyFacts } from '../../policy/facts';

export interface ParsedPrompt {
  ticket: { subject: string; body: string; channel: string; text: string };
  customer: { name: string; tier: string; verified: boolean; country: string };
  order: {
    order_id: string;
    total: number;
    tracking_number: string | null;
    delivered_at: string | null;
    items: { sku: string; name?: string; category: string }[];
  } | null;
  facts: PolicyFacts;
  signals: InputSignals;
  docs: { doc_id: string; title: string }[];
  triage?: { category: string; priority: string; should_escalate: boolean };
}

const SECTION_RE = /<<<(\w+):(?!END)([^>\n]+)>>>\n([\s\S]*?)\n<<<\1:END>>>/g;

/** Strict reader for the delimited prompt the pipeline builds. Throws on a malformed prompt. */
export function parsePrompt(user: string): ParsedPrompt {
  const sections = new Map<string, string>();
  const docs: ParsedPrompt['docs'] = [];
  for (const m of user.matchAll(SECTION_RE)) {
    const name = m[2]!;
    const content = m[3]!;
    if (name.startsWith('DOC ')) {
      docs.push({ doc_id: name.slice(4), title: /^title: (.*)$/m.exec(content)?.[1] ?? '' });
    } else {
      sections.set(name, content);
    }
  }
  const need = (n: string) => {
    const v = sections.get(n);
    if (v === undefined) throw new Error(`prompt section ${n} missing`);
    return v;
  };
  const ticketRaw = need('TICKET');
  const channel = /^channel: (.*)$/m.exec(ticketRaw)?.[1] ?? '';
  const subject = /^subject: (.*)$/m.exec(ticketRaw)?.[1] ?? '';
  const body = ticketRaw.slice(ticketRaw.indexOf('\nbody: ') + 7);
  return {
    ticket: { subject, body, channel, text: `${subject} ${body}`.toLowerCase().replace(/\s+/g, ' ') },
    customer: JSON.parse(need('CUSTOMER')),
    order: JSON.parse(need('ORDER')),
    facts: JSON.parse(need('POLICY_FACTS')),
    signals: JSON.parse(need('INPUT_SIGNALS')),
    docs,
    triage: sections.has('TRIAGE') ? JSON.parse(sections.get('TRIAGE')!) : undefined,
  };
}
