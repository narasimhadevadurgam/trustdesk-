CREATE TABLE agent_runs (
  run_id text PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES tickets,
  run_type text NOT NULL CHECK (run_type IN ('triage','draft_reply','eval_case')),
  status text NOT NULL CHECK (status IN ('completed','escalated','refused','failed')),
  model_provider text NOT NULL,
  model_name text NOT NULL,
  latency_ms int,
  llm_calls int NOT NULL DEFAULT 0,
  token_usage jsonb,
  retrieved_doc_ids jsonb NOT NULL DEFAULT '[]',
  retrieval jsonb,
  tool_calls jsonb NOT NULL DEFAULT '{}',
  guardrail_results jsonb NOT NULL DEFAULT '{}',
  output jsonb,
  error jsonb,
  eval_run_id text,
  case_id text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX agent_runs_ticket_idx ON agent_runs (ticket_id, created_at DESC);

CREATE TABLE draft_replies (
  draft_id text PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES tickets,
  run_id text NOT NULL REFERENCES agent_runs,
  status text NOT NULL DEFAULT 'generated',
  body text NOT NULL,
  citations jsonb NOT NULL,
  recommended_actions jsonb NOT NULL,
  should_escalate boolean NOT NULL,
  flags jsonb NOT NULL DEFAULT '[]',
  reviewer_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);
