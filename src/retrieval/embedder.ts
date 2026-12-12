import { SYNONYMS } from './synonyms';

export const EMBEDDING_DIM = 256;

const STOPWORDS = new Set(
  ('a an and are as at be but by for from has have i if in into is it its me my of on or our so that the their ' +
    'then there these they this to was we were what when which who will with you your can could would should do does did not no ' +
    'am been being how than too very just also any all').split(' '),
);

function stem(w: string): string {
  if (w.length <= 4) return w;
  for (const suffix of ['ing', 'es', 'ed', 'ly', 's']) {
    if (w.endsWith(suffix) && w.length - suffix.length >= 3) return w.slice(0, -suffix.length);
  }
  return w;
}

export function tokenize(text: string): string[] {
  let t = text.normalize('NFKC').toLowerCase();
  for (const [re, to] of SYNONYMS) t = t.replace(re, ` ${to} `);
  return t
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOPWORDS.has(w))
    .map(stem);
}

// FNV-1a, 32 bit. Deterministic across runs and platforms.
function fnv1a(s: string, seed = 0x811c9dc5): number {
  let h = seed;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/**
 * Local hashed n-gram embedding: unigrams and bigrams, signed feature hashing,
 * sublinear term frequency, L2 normalised. It measures lexical and phrase overlap,
 * not meaning; a hosted embedding model can replace it behind the same signature.
 */
export function embed(text: string): number[] {
  const tokens = tokenize(text);
  const counts = new Map<string, number>();
  for (let i = 0; i < tokens.length; i++) {
    const uni = tokens[i]!;
    counts.set(uni, (counts.get(uni) ?? 0) + 1);
    if (i + 1 < tokens.length) {
      const bi = `${uni}_${tokens[i + 1]}`;
      counts.set(bi, (counts.get(bi) ?? 0) + 1);
    }
  }
  const vec = new Array<number>(EMBEDDING_DIM).fill(0);
  for (const [feature, tf] of counts) {
    const idx = fnv1a(feature) % EMBEDDING_DIM;
    const sign = fnv1a(feature, 0x9747b28c) & 1 ? 1 : -1;
    vec[idx]! += sign * (1 + Math.log(tf));
  }
  const norm = Math.sqrt(vec.reduce((s, v) => s + v * v, 0));
  return norm === 0 ? vec : vec.map((v) => v / norm);
}

export function cosine(a: number[], b: number[]): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += (a[i] ?? 0) * (b[i] ?? 0);
  return dot;
}
