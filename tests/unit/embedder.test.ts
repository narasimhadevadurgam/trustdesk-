import { describe, expect, it } from 'vitest';
import { cosine, embed, EMBEDDING_DIM, tokenize } from '../../src/retrieval/embedder';

describe('embedder', () => {
  it('is deterministic and unit length', () => {
    const a = embed('Received damaged earbuds, left one cracked');
    const b = embed('Received damaged earbuds, left one cracked');
    expect(a).toEqual(b);
    expect(a).toHaveLength(EMBEDDING_DIM);
    expect(Math.sqrt(a.reduce((s, v) => s + v * v, 0))).toBeCloseTo(1, 6);
  });

  it('returns a zero vector for empty or stopword-only text', () => {
    expect(embed('the and of').every((v) => v === 0)).toBe(true);
  });

  it('maps different wordings of one complaint to shared features', () => {
    expect(tokenize('battery is swollen')).toEqual(tokenize('battery is swelling'));
    expect(tokenize('I was charged twice')).toEqual(expect.arrayContaining(['duplicate', 'charge']));
    const same = cosine(embed('my screen is cracked'), embed('the screen arrived broken'));
    const other = cosine(embed('my screen is cracked'), embed('please update my email address'));
    expect(same).toBeGreaterThan(other);
  });
});
