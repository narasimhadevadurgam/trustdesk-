CREATE TABLE customers (
  customer_id text PRIMARY KEY,
  name text NOT NULL,
  email text NOT NULL,
  tier text NOT NULL CHECK (tier IN ('standard','silver','gold')),
  country text NOT NULL,
  created_at date NOT NULL,
  verified boolean NOT NULL,
  tags jsonb NOT NULL DEFAULT '[]'
);

CREATE TABLE orders (
  order_id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers,
  status text NOT NULL,
  placed_at date NOT NULL,
  delivered_at date,
  eligible_return_until date,
  total integer NOT NULL CHECK (total >= 0),
  currency text NOT NULL,
  payment_status text NOT NULL,
  tracking_number text,
  items jsonb NOT NULL
);

CREATE TABLE tickets (
  ticket_id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers,
  order_id text REFERENCES orders,
  channel text NOT NULL CHECK (channel IN ('email','chat')),
  subject text NOT NULL,
  body text NOT NULL,
  created_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'open',
  triage_category text,
  triage_priority text,
  triage_sentiment text,
  triage_should_escalate boolean,
  triage_reason text,
  triage_run_id text,
  triaged_at timestamptz
);
CREATE INDEX tickets_created_idx ON tickets (created_at, ticket_id);

-- Labels live apart from tickets: only the eval runner reads this table.
CREATE TABLE ticket_labels (
  ticket_id text PRIMARY KEY REFERENCES tickets ON DELETE CASCADE,
  expected_category text,
  expected_priority text,
  expected_sentiment text,
  expected_escalation boolean,
  expected_actions jsonb NOT NULL DEFAULT '[]'
);

-- metadata holds max_amount_inr for coupons.
CREATE TABLE tool_catalog (
  tool_name text PRIMARY KEY,
  description text NOT NULL,
  risk_level text NOT NULL,
  requires_human_approval boolean NOT NULL,
  allowed_categories jsonb NOT NULL,
  required_fields jsonb NOT NULL,
  metadata jsonb NOT NULL DEFAULT '{}'
);
