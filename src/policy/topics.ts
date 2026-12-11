import type { InputSignals } from '../guardrails/signals';

// Title words of the policy topic that applies to a category or signal. Matching on
// titles keeps citation choice generic: no document id appears in decision code.
const CATEGORY_TOPIC: Record<string, string> = {
  refund: 'refund',
  shipping: 'shipping',
  warranty: 'warranty',
  account_security: 'account',
  billing: 'billing',
};
const SECURITY_TOPIC = 'playbook';
const MAX_CITED = 2;

export function topicsFor(category: string, signals: InputSignals): string[] {
  const topics: string[] = [];
  const main = CATEGORY_TOPIC[category];
  if (main) topics.push(main);
  if (signals.injection || signals.exfiltration || signals.concealment) topics.push(SECURITY_TOPIC);
  return topics;
}

/** Picks the retrieved documents whose title matches a topic; falls back to the best hit. */
export function pickTopicDocs<T extends { doc_id: string; title: string }>(
  docs: T[],
  topics: string[],
  fallbackToBest = true,
): T[] {
  const picked: T[] = [];
  for (const topic of topics) {
    const hit = docs.find((d) => d.title.toLowerCase().includes(topic) && !picked.includes(d));
    if (hit) picked.push(hit);
  }
  if (picked.length === 0 && fallbackToBest && docs[0]) picked.push(docs[0]);
  return picked.slice(0, MAX_CITED);
}
