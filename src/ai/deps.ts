import type { Pool } from 'pg';
import type { Db } from '../db/repos/db';
import type { LlmClient } from '../llm/client';
import type { RetrievedDoc, Retriever } from '../retrieval/retriever';
import type { PromptDoc } from './prompts';

export interface AiDeps {
  pool: Pool;
  retriever: Retriever;
  llm: LlmClient;
  /** Configured secrets (API key, tokens) that must never appear in output. */
  secrets: string[];
  /** Model calls one run may make, retries included. */
  maxCallsPerRun: number;
}

const MAX_DOC_CHARS = 2000;

/** Full text of the retrieved, non-quarantined documents. */
export async function loadPromptDocs(db: Db, hits: RetrievedDoc[]): Promise<PromptDoc[]> {
  if (hits.length === 0) return [];
  const { rows } = await db.query<{ doc_id: string; title: string; content: string }>(
    'SELECT doc_id, title, content FROM knowledge_documents WHERE doc_id = ANY($1) AND quarantined = false',
    [hits.map((h) => h.doc_id)],
  );
  const byId = new Map(rows.map((r) => [r.doc_id, r]));
  return hits.flatMap((h) => {
    const r = byId.get(h.doc_id);
    return r ? [{ doc_id: r.doc_id, title: r.title, content: r.content.slice(0, MAX_DOC_CHARS) }] : [];
  });
}

export async function loadQuarantinedIds(db: Db): Promise<string[]> {
  const { rows } = await db.query<{ doc_id: string }>('SELECT doc_id FROM knowledge_documents WHERE quarantined = true');
  return rows.map((r) => r.doc_id);
}
