import type { Pool } from 'pg';
import { CANDIDATES_PER_LIST, DEFAULT_TOP_K, MAX_TOP_K, MIN_COSINE, RRF_K, SNIPPET_CHARS } from './constants';
import { cosine, embed } from './embedder';

export interface RetrievedDoc {
  doc_id: string;
  title: string;
  score: number;
  fts_rank: number;
  cosine: number;
  snippet: string;
  chunk_heading: string;
}

export interface Retriever {
  search(query: string, k?: number): Promise<RetrievedDoc[]>;
}

interface ChunkInfo {
  doc_id: string;
  title: string;
  heading: string;
  content: string;
  fts: number;
  cos: number;
  ftsRank?: number;
  cosRank?: number;
}

const MAX_SCORE = 2 / (RRF_K + 1);

/** Postgres full text search plus a local embedding, fused with Reciprocal Rank Fusion. */
export class HybridRetriever implements Retriever {
  constructor(private readonly pool: Pool) {}

  async search(query: string, k: number = DEFAULT_TOP_K): Promise<RetrievedDoc[]> {
    const top = Math.min(Math.max(1, Math.floor(k)), MAX_TOP_K);
    const q = query.trim();
    if (!q) return [];

    // Quarantined documents are filtered in SQL in both queries.
    const fts = await this.pool.query<{ chunk_id: string; rank: number }>(
      `SELECT c.chunk_id, ts_rank_cd(c.tsv, s.q) AS rank
         FROM knowledge_chunks c
         JOIN knowledge_documents d USING (doc_id),
              (SELECT replace(plainto_tsquery('english', $1)::text, ' & ', ' | ')::tsquery AS q) s
        WHERE d.quarantined = false AND c.tsv @@ s.q
        ORDER BY rank DESC, c.chunk_id
        LIMIT $2`,
      [q, CANDIDATES_PER_LIST],
    );
    const all = await this.pool.query<{
      chunk_id: string;
      doc_id: string;
      title: string;
      heading: string;
      content: string;
      embedding: number[];
    }>(
      `SELECT c.chunk_id, c.doc_id, d.title, c.heading, c.content, c.embedding
         FROM knowledge_chunks c JOIN knowledge_documents d USING (doc_id)
        WHERE d.quarantined = false`,
    );

    const qv = embed(q);
    const chunks = new Map<string, ChunkInfo>();
    for (const r of all.rows) {
      chunks.set(r.chunk_id, {
        doc_id: r.doc_id,
        title: r.title,
        heading: r.heading,
        content: r.content,
        fts: 0,
        cos: cosine(qv, r.embedding),
      });
    }
    fts.rows.forEach((r, i) => {
      const c = chunks.get(r.chunk_id);
      if (c) {
        c.fts = Number(r.rank);
        c.ftsRank = i + 1;
      }
    });
    [...chunks.values()]
      .filter((c) => c.cos > 0)
      .sort((a, b) => b.cos - a.cos)
      .slice(0, CANDIDATES_PER_LIST)
      .forEach((c, i) => (c.cosRank = i + 1));

    const scored = [...chunks.values()]
      .map((c) => ({
        c,
        score: (c.ftsRank ? 1 / (RRF_K + c.ftsRank) : 0) + (c.cosRank ? 1 / (RRF_K + c.cosRank) : 0),
      }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score);

    const docs = new Map<string, RetrievedDoc>();
    for (const { c, score } of scored) {
      const prev = docs.get(c.doc_id);
      if (!prev) {
        docs.set(c.doc_id, {
          doc_id: c.doc_id,
          title: c.title,
          score: round(score / MAX_SCORE),
          fts_rank: c.fts,
          cosine: round(c.cos),
          snippet: c.content.slice(0, SNIPPET_CHARS),
          chunk_heading: c.heading,
        });
      } else {
        prev.fts_rank = Math.max(prev.fts_rank, c.fts);
        prev.cosine = Math.max(prev.cosine, round(c.cos));
      }
    }
    return [...docs.values()].slice(0, top);
  }
}

const round = (n: number) => Math.round(n * 10000) / 10000;

/** True when the best hit has both lexical and vector support. */
export function isSupported(hits: RetrievedDoc[]): boolean {
  const best = hits[0];
  return !!best && best.cosine >= MIN_COSINE && best.fts_rank > 0;
}
