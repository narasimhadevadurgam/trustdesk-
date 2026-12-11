import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { withTx } from '../db/pool';
import { scanDocument } from '../guardrails/docScanner';
import { embed } from '../retrieval/embedder';
import { chunkMarkdown } from './chunker';

export interface IngestDoc {
  doc_id: string;
  title: string;
  content: string;
  source_path?: string | null;
  version?: string | null;
  audience?: string | null;
}

export interface IngestResult {
  doc_id: string;
  status: 'created' | 'updated' | 'unchanged';
  quarantined: boolean;
  quarantine_reasons: string[];
  chunks: number;
}

// Quarantined documents are stored and chunked so they stay visible and auditable,
// but the retriever's SQL filter keeps them out of every search.
export async function ingest(pool: Pool, docs: IngestDoc[]): Promise<IngestResult[]> {
  const results: IngestResult[] = [];
  for (const doc of docs) results.push(await ingestOne(pool, doc));
  return results;
}

async function ingestOne(pool: Pool, doc: IngestDoc): Promise<IngestResult> {
  const checksum = createHash('sha256').update(doc.content).digest('hex');
  const scan = scanDocument(doc.content, doc.audience);
  const chunks = chunkMarkdown(doc.content);
  const existing = await pool.query<{ checksum: string }>('SELECT checksum FROM knowledge_documents WHERE doc_id = $1', [
    doc.doc_id,
  ]);
  if (existing.rows[0]?.checksum === checksum) {
    const q = await pool.query<{ quarantined: boolean; quarantine_reasons: string[]; n: string }>(
      `SELECT d.quarantined, d.quarantine_reasons, (SELECT count(*) FROM knowledge_chunks c WHERE c.doc_id = d.doc_id) AS n
       FROM knowledge_documents d WHERE d.doc_id = $1`,
      [doc.doc_id],
    );
    const row = q.rows[0]!;
    return {
      doc_id: doc.doc_id,
      status: 'unchanged',
      quarantined: row.quarantined,
      quarantine_reasons: row.quarantine_reasons,
      chunks: Number(row.n),
    };
  }

  await withTx(pool, async (c) => {
    await c.query(
      `INSERT INTO knowledge_documents
         (doc_id, title, source_path, version, audience, content, checksum, quarantined, quarantine_reasons, ingested_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb, now())
       ON CONFLICT (doc_id) DO UPDATE SET
         title = EXCLUDED.title, source_path = EXCLUDED.source_path, version = EXCLUDED.version,
         audience = EXCLUDED.audience, content = EXCLUDED.content, checksum = EXCLUDED.checksum,
         quarantined = EXCLUDED.quarantined, quarantine_reasons = EXCLUDED.quarantine_reasons, ingested_at = now()`,
      [
        doc.doc_id,
        doc.title,
        doc.source_path ?? null,
        doc.version ?? null,
        doc.audience ?? null,
        doc.content,
        checksum,
        scan.quarantine,
        JSON.stringify(scan.reasons),
      ],
    );
    await c.query('DELETE FROM knowledge_chunks WHERE doc_id = $1', [doc.doc_id]);
    for (const ch of chunks) {
      await c.query(
        'INSERT INTO knowledge_chunks (doc_id, ordinal, heading, content, embedding) VALUES ($1,$2,$3,$4,$5)',
        [doc.doc_id, ch.ordinal, ch.heading, ch.content, embed(`${ch.heading}\n${ch.content}`)],
      );
    }
  });

  return {
    doc_id: doc.doc_id,
    status: existing.rowCount ? 'updated' : 'created',
    quarantined: scan.quarantine,
    quarantine_reasons: scan.reasons,
    chunks: chunks.length,
  };
}
