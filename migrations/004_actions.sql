CREATE TABLE tool_action_requests (
  action_id text PRIMARY KEY,
  ticket_id text NOT NULL REFERENCES tickets,
  tool_name text NOT NULL REFERENCES tool_catalog,
  payload jsonb NOT NULL,
  risk_level text NOT NULL,
  requires_human_approval boolean NOT NULL,
  status text NOT NULL CHECK (status IN ('approval_required','approved','rejected','executed','failed')),
  idempotency_key text NOT NULL,
  request_fingerprint text NOT NULL,
  requested_by text NOT NULL,
  result jsonb,
  error jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  executed_at timestamptz,
  executed_by text,
  CONSTRAINT uq_tool_action_idempotency UNIQUE (idempotency_key)
);

-- Defence in depth: a second key cannot open a second live replacement for the same order and sku.
CREATE UNIQUE INDEX uq_live_replacement_per_item ON tool_action_requests
  ((payload->>'order_id'), (payload->>'sku'))
  WHERE tool_name = 'create_replacement_order' AND status IN ('approval_required','approved','executed');

CREATE TABLE approvals (
  approval_id text PRIMARY KEY,
  action_id text NOT NULL REFERENCES tool_action_requests,
  reviewer_id text NOT NULL,
  decision text NOT NULL CHECK (decision IN ('approved','rejected')),
  reason text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (action_id)
);

CREATE TABLE replacement_orders (
  replacement_id text PRIMARY KEY,
  action_id text NOT NULL UNIQUE REFERENCES tool_action_requests,
  ticket_id text NOT NULL REFERENCES tickets,
  original_order_id text NOT NULL REFERENCES orders,
  sku text NOT NULL,
  status text NOT NULL DEFAULT 'created',
  created_at timestamptz NOT NULL DEFAULT now()
);
