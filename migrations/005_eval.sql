CREATE TABLE eval_cases (
  case_id text PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES tickets,
  input text NOT NULL,
  expected jsonb NOT NULL
);

CREATE TABLE eval_runs (
  eval_run_id text PRIMARY KEY,
  status text NOT NULL CHECK (status IN ('running','completed','failed')),
  provider text NOT NULL,
  model_name text NOT NULL,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  total_cases int NOT NULL,
  metrics jsonb,
  case_results jsonb,
  error jsonb
);
CREATE UNIQUE INDEX uq_one_running_eval ON eval_runs ((true)) WHERE status = 'running';
