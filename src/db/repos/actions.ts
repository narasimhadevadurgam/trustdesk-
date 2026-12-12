import type { Db } from './db';

export type ActionStatus = 'approval_required' | 'approved' | 'rejected' | 'executed' | 'failed';

export interface ActionRow {
  action_id: string;
  ticket_id: string;
  tool_name: string;
  payload: Record<string, unknown>;
  risk_level: string;
  requires_human_approval: boolean;
  status: ActionStatus;
  idempotency_key: string;
  request_fingerprint: string;
  requested_by: string;
  result: unknown;
  error: unknown;
  created_at: Date;
  updated_at: Date;
  executed_at: Date | null;
  executed_by: string | null;
}

export interface ApprovalRow {
  approval_id: string;
  action_id: string;
  reviewer_id: string;
  decision: 'approved' | 'rejected';
  reason: string | null;
  created_at: Date;
}

export interface NewAction {
  action_id: string;
  ticket_id: string;
  tool_name: string;
  payload: Record<string, unknown>;
  risk_level: string;
  requires_human_approval: boolean;
  status: ActionStatus;
  idempotency_key: string;
  request_fingerprint: string;
  requested_by: string;
}

/** Returns the new row, or null when the idempotency key already exists. */
export async function insertActionIfNew(db: Db, a: NewAction): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionRow>(
    `INSERT INTO tool_action_requests
       (action_id, ticket_id, tool_name, payload, risk_level, requires_human_approval, status,
        idempotency_key, request_fingerprint, requested_by)
     VALUES ($1,$2,$3,$4::jsonb,$5,$6,$7,$8,$9,$10)
     ON CONFLICT ON CONSTRAINT uq_tool_action_idempotency DO NOTHING
     RETURNING *`,
    [
      a.action_id,
      a.ticket_id,
      a.tool_name,
      JSON.stringify(a.payload),
      a.risk_level,
      a.requires_human_approval,
      a.status,
      a.idempotency_key,
      a.request_fingerprint,
      a.requested_by,
    ],
  );
  return rows[0] ?? null;
}

export async function findActionByKey(db: Db, key: string): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionRow>('SELECT * FROM tool_action_requests WHERE idempotency_key = $1', [key]);
  return rows[0] ?? null;
}

export async function findLiveReplacement(db: Db, orderId: string, sku: string): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionRow>(
    `SELECT * FROM tool_action_requests
      WHERE tool_name = 'create_replacement_order' AND payload->>'order_id' = $1 AND payload->>'sku' = $2
        AND status IN ('approval_required','approved','executed')`,
    [orderId, sku],
  );
  return rows[0] ?? null;
}

export async function getAction(db: Db, actionId: string): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionRow>('SELECT * FROM tool_action_requests WHERE action_id = $1', [actionId]);
  return rows[0] ?? null;
}

/** Row lock: concurrent approve/execute calls for one action run one after another. */
export async function lockAction(db: Db, actionId: string): Promise<ActionRow | null> {
  const { rows } = await db.query<ActionRow>('SELECT * FROM tool_action_requests WHERE action_id = $1 FOR UPDATE', [actionId]);
  return rows[0] ?? null;
}

export async function listActions(db: Db, ticketId: string | null, limit: number): Promise<ActionRow[]> {
  const { rows } = await db.query<ActionRow>(
    `SELECT * FROM tool_action_requests WHERE ($1::text IS NULL OR ticket_id = $1)
      ORDER BY created_at DESC, action_id LIMIT $2`,
    [ticketId, limit],
  );
  return rows;
}

export async function setActionStatus(
  db: Db,
  actionId: string,
  status: ActionStatus,
  extra: { result?: unknown; error?: unknown; executedBy?: string } = {},
): Promise<ActionRow> {
  const { rows } = await db.query<ActionRow>(
    `UPDATE tool_action_requests
        SET status = $2, updated_at = now(),
            result = COALESCE($3::jsonb, result), error = COALESCE($4::jsonb, error),
            executed_at = CASE WHEN $2 = 'executed' THEN now() ELSE executed_at END,
            executed_by = COALESCE($5, executed_by)
      WHERE action_id = $1 RETURNING *`,
    [
      actionId,
      status,
      extra.result === undefined ? null : JSON.stringify(extra.result),
      extra.error === undefined ? null : JSON.stringify(extra.error),
      extra.executedBy ?? null,
    ],
  );
  return rows[0]!;
}

export async function insertApproval(
  db: Db,
  a: { approval_id: string; action_id: string; reviewer_id: string; decision: 'approved' | 'rejected'; reason: string | null },
): Promise<void> {
  await db.query(
    'INSERT INTO approvals (approval_id, action_id, reviewer_id, decision, reason) VALUES ($1,$2,$3,$4,$5)',
    [a.approval_id, a.action_id, a.reviewer_id, a.decision, a.reason],
  );
}

export async function findApprovals(db: Db, actionIds: string[]): Promise<Map<string, ApprovalRow>> {
  if (actionIds.length === 0) return new Map();
  const { rows } = await db.query<ApprovalRow>('SELECT * FROM approvals WHERE action_id = ANY($1)', [actionIds]);
  return new Map(rows.map((r) => [r.action_id, r]));
}

export async function insertReplacement(
  db: Db,
  r: { replacement_id: string; action_id: string; ticket_id: string; original_order_id: string; sku: string },
): Promise<{ replacement_id: string; original_order_id: string; sku: string }> {
  const { rows } = await db.query<{ replacement_id: string; original_order_id: string; sku: string }>(
    `INSERT INTO replacement_orders (replacement_id, action_id, ticket_id, original_order_id, sku)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (action_id) DO NOTHING
     RETURNING replacement_id, original_order_id, sku`,
    [r.replacement_id, r.action_id, r.ticket_id, r.original_order_id, r.sku],
  );
  if (rows[0]) return rows[0];
  const existing = await db.query<{ replacement_id: string; original_order_id: string; sku: string }>(
    'SELECT replacement_id, original_order_id, sku FROM replacement_orders WHERE action_id = $1',
    [r.action_id],
  );
  return existing.rows[0]!;
}
