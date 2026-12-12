CREATE TABLE knowledge_documents (
  doc_id text PRIMARY KEY,
  title text NOT NULL,
  source_path text,
  version text,
  audience text,
  content text NOT NULL,
  checksum text NOT NULL,
  quarantined boolean NOT NULL DEFAULT false,
  quarantine_reasons jsonb NOT NULL DEFAULT '[]',
  ingested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE knowledge_chunks (
  chunk_id bigserial PRIMARY KEY,
  doc_id text NOT NULL REFERENCES knowledge_documents ON DELETE CASCADE,
  ordinal int NOT NULL,
  heading text NOT NULL,
  content text NOT NULL,
  embedding double precision[] NOT NULL,
  tsv tsvector GENERATED ALWAYS AS (
    setweight(to_tsvector('english', heading), 'B') || setweight(to_tsvector('english', content), 'A')
  ) STORED,
  UNIQUE (doc_id, ordinal)
);
CREATE INDEX knowledge_chunks_tsv_idx ON knowledge_chunks USING GIN (tsv);
