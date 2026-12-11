import { Router } from 'express';
import type { Pool } from 'pg';
import { z } from 'zod';
import { NotFoundError, ValidationError } from '../../errors';
import { ingest } from '../../knowledge/ingest';
import type { Retriever } from '../../retrieval/retriever';
import { requireManager } from '../auth';
import { ID, parse, pathId } from '../validate';

const docId = z.string().regex(ID.doc);
const ingestSchema = z.strictObject({
  documents: z
    .array(
      z.strictObject({
        doc_id: docId,
        title: z.string().min(1).max(200),
        content: z.string().min(1).max(50000),
        source_path: z.string().max(300).optional(),
        version: z.string().max(100).optional(),
        audience: z.string().max(100).optional(),
      }),
    )
    .min(1)
    .max(20),
});
const searchSchema = z.object({
  q: z.string().min(1).max(500),
  k: z.coerce.number().int().min(1).max(10).default(3),
});

export function documentRoutes(pool: Pool, retriever: Retriever): Router {
  const r = Router();

  r.post('/ingest', requireManager, async (req, res) => {
    const { documents } = parse(ingestSchema, req.body, 'body');
    const ids = documents.map((d) => d.doc_id);
    if (new Set(ids).size !== ids.length) throw new ValidationError('body.documents: duplicate doc_id values');
    const results = await ingest(pool, documents);
    res.status(201).json({
      ingested: results.length,
      document_ids: ids,
      quarantined: results.filter((x) => x.quarantined).map((x) => x.doc_id),
    });
  });

  r.get('/', async (_req, res) => {
    const { rows } = await pool.query(
      `SELECT doc_id, title, version, audience, source_path, quarantined, quarantine_reasons, ingested_at
         FROM knowledge_documents ORDER BY doc_id`,
    );
    res.json({ documents: rows });
  });

  // Registered before /:docId so "search" is not read as a document id.
  r.get('/search', async (req, res) => {
    const q = parse(searchSchema, req.query, 'query');
    const hits = await retriever.search(q.q, q.k);
    res.json({
      query: q.q,
      results: hits.map((h) => ({ doc_id: h.doc_id, title: h.title, snippet: h.snippet, score: h.score })),
    });
  });

  r.get('/:docId', async (req, res) => {
    const id = pathId(req.params.docId, ID.doc, 'docId');
    const { rows } = await pool.query(
      `SELECT doc_id, title, version, audience, source_path, content, quarantined, quarantine_reasons, ingested_at
         FROM knowledge_documents WHERE doc_id = $1`,
      [id],
    );
    if (!rows[0]) throw new NotFoundError('Document');
    res.json(rows[0]);
  });
  return r;
}
