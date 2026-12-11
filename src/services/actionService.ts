import { createHash } from 'node:crypto';
import type { Pool } from 'pg';
import { z } from 'zod';
import { loadTicketContext } from '../ai/context';
import {
  findActionByKey,
  findApprovals,
  findLiveReplacement,
  getAction,
  insertActionIfNew,
  insertApproval,
  insertReplacement,
  listActions,
  lockAction,
  setActionStatus,
  type ActionRow,
  type ApprovalRow,
} from '../db/repos/actions';
import type { Db } from '../db/repos/db';
import { newId } from '../db/repos/runs';
import { withTx } from '../db/pool';
import { AppError, ConflictError, NotFoundError, UnprocessableError } from '../errors';
import type { Role } from '../http/auth';
import { ID, parse } from '../http/validate';
import { logger } from '../logger';
import { EXECUTABLE_TOOLS, actionAllowed } from '../policy/actionRules';

export const GATED_TOOL = 'create_replacement_order';

export const replacementPayloadSchema = z.strictObject({
  order_id: z.string().min(1).max(64),
  sku: z.string().min(1).max(64),
  reason: z.string().min(3).max(500),
  idempotency_key: z.string().min(8).max(100).regex(/^[A-Za-z0-9._:-]+$/),
});

export const createActionSchema = z.strictObject({
  ticket_id: z.string().regex(ID.ticket),
  tool_name: z.string().min(1).max(100),
  payload: z.record(z.string(), z.unknown()),
});

export const decisionSchema = z.strictObject({ reason: z.string().max(500).optional() });

export interface ActionView extends Omit<ActionRow, 'request_fingerprint'> {
  approval: Pick<ApprovalRow, 'approval_id' | 'reviewer_id' | 'decision' | 'reason' | 'created_at'> | null;
}
export interface ActionResult {
  action: ActionView;
  idempotent_replay: boolean;
}

/** Performs the side effect of an approved action. Replaceable so failure handling can be tested. */
export type Executor = (db: Db, action: ActionRow) => Promise<unknown>;

export const executeReplacement: Executor = async (db, action) => {
  const p = action.payload as { order_id: string; sku: string };
  return insertReplacement(db, {
    replacement_id: newId('rep'),
    action_id: action.action_id,
    ticket_id: action.ticket_id,
    original_order_id: p.order_id,
    sku: p.sku,
  });
};

function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v);
}

// The key itself is excluded: a retry with the same key and the same request must match.
function fingerprint(ticketId: string, tool: string, payload: Record<string, unknown>): string {
  const { idempotency_key: _k, ...rest } = payload;
  return createHash('sha256').update(canonicalJson({ ticket_id: ticketId, tool_name: tool, payload: rest })).digest('hex');
}

async function view(db: Db, a: ActionRow): Promise<ActionView> {
  const { request_fingerprint: _f, ...rest } = a;
  const approval = (await findApprovals(db, [a.action_id])).get(a.action_id);
  return {
    ...rest,
    approval: approval
      ? {
          approval_id: approval.approval_id,
          reviewer_id: approval.reviewer_id,
          decision: approval.decision,
          reason: approval.reason,
          created_at: approval.created_at,
        }
      : null,
  };
}

export async function viewActions(db: Db, rows: ActionRow[]): Promise<ActionView[]> {
  const approvals = await findApprovals(db, rows.map((r) => r.action_id));
  return rows.map(({ request_fingerprint: _f, ...rest }) => {
    const a = approvals.get(rest.action_id);
    return {
      ...rest,
      approval: a
        ? { approval_id: a.approval_id, reviewer_id: a.reviewer_id, decision: a.decision, reason: a.reason, created_at: a.created_at }
        : null,
    };
  });
}

export async function fetchAction(db: Db, actionId: string): Promise<ActionView> {
  const a = await getAction(db, actionId);
  if (!a) throw new NotFoundError('Action');
  return view(db, a);
}

export async function fetchActions(db: Db, ticketId: string | null, limit: number): Promise<ActionView[]> {
  return viewActions(db, await listActions(db, ticketId, limit));
}

/** Creates (or replays) a replacement request. It never executes anything. */
export async function requestAction(pool: Pool, role: Role, body: unknown): Promise<ActionResult & { created: boolean }> {
  const req = parse(createActionSchema, body, 'body');
  const ticketId = req.ticket_id;
  if (!EXECUTABLE_TOOLS.includes(req.tool_name)) {
    throw new UnprocessableError('tool_not_enabled', `${req.tool_name} is recommend-only in this build`);
  }
  const payload = parse(replacementPayloadSchema, req.payload, 'body.payload');

  const ctx = await loadTicketContext(pool, ticketId);
  if (!ctx.storedTriage) throw new ConflictError('triage_required', 'Triage the ticket before requesting an action');
  const entry = ctx.catalog.get(req.tool_name);
  if (!entry) throw new UnprocessableError('tool_not_enabled', `${req.tool_name} is not in the tool catalog`);

  if (!ctx.order || payload.order_id !== ctx.order.order_id || !ctx.order.items.some((i) => i.sku === payload.sku)) {
    throw new UnprocessableError('payload_mismatch', 'order_id and sku must match the ticket order');
  }
  const missing = entry.required_fields.filter((f) => (payload as Record<string, unknown>)[f] === undefined);
  const rules: string[] = missing.map((f) => `missing_${f}`);
  const category = ctx.storedTriage.category;
  if (!entry.allowed_categories.includes(category)) rules.push('category_not_allowed');
  // Same decision function the draft pipeline uses, evaluated on fresh facts.
  const decision = actionAllowed(req.tool_name, { category, facts: ctx.facts, signals: ctx.signals, order: ctx.order }, payload);
  for (const r of decision.reasons) if (!rules.includes(r)) rules.push(r);
  if (rules.length) {
    throw new UnprocessableError('guardrail_blocked', `Blocked by policy: ${rules.join(', ')}`, rules.map((rule) => ({ rule })));
  }

  const fp = fingerprint(ticketId, req.tool_name, payload);
  const newAction = {
    action_id: newId('act'),
    ticket_id: ticketId,
    tool_name: req.tool_name,
    payload,
    risk_level: entry.risk_level,
    requires_human_approval: entry.requires_human_approval,
    // The catalog decides whether a human must approve; it is not assumed here.
    status: entry.requires_human_approval ? ('approval_required' as const) : ('approved' as const),
    idempotency_key: payload.idempotency_key,
    request_fingerprint: fp,
    requested_by: role,
  };

  let row: ActionRow | null;
  try {
    row = await insertActionIfNew(pool, newAction);
  } catch (err) {
    if ((err as { code?: string }).code !== '23505') throw err;
    // Two parallel requests with one key can reach the per-item index first; that is a replay, not a duplicate.
    const sameKey = await findActionByKey(pool, payload.idempotency_key);
    if (sameKey) row = null;
    else {
      const live = await findLiveReplacement(pool, payload.order_id, payload.sku);
      throw new ConflictError('duplicate_open_action', 'A replacement for this item is already open', {
        action_id: live?.action_id ?? null,
      });
    }
  }
  if (row) return { action: await view(pool, row), idempotent_replay: false, created: true };

  const existing = await findActionByKey(pool, payload.idempotency_key);
  if (!existing) throw new AppError('internal_error', 'Internal server error', 500);
  if (existing.request_fingerprint !== fp) {
    throw new ConflictError('idempotency_key_reuse', 'This idempotency key was used for a different request');
  }
  return { action: await view(pool, existing), idempotent_replay: true, created: false };
}

async function decide(pool: Pool, actionId: string, decision: 'approved' | 'rejected', body: unknown): Promise<ActionResult> {
  const { reason } = parse(decisionSchema, body ?? {}, 'body');
  return withTx(pool, async (tx) => {
    const a = await lockAction(tx, actionId);
    if (!a) throw new NotFoundError('Action');
    const target = decision === 'approved' ? 'approved' : 'rejected';
    if (a.status === 'approval_required') {
      await insertApproval(tx, {
        approval_id: newId('apv'),
        action_id: actionId,
        // The reviewer is the authenticated role, never a value from the body.
        reviewer_id: 'manager',
        decision,
        reason: reason ?? null,
      });
      const updated = await setActionStatus(tx, actionId, target);
      return { action: await view(tx, updated), idempotent_replay: false };
    }
    // Repeating a decision is harmless; the opposite decision, or one after execution, is not.
    const repeats = a.status === target || (decision === 'approved' && a.status === 'executed');
    if (repeats) return { action: await view(tx, a), idempotent_replay: true };
    throw new ConflictError('invalid_state', `Cannot ${decision === 'approved' ? 'approve' : 'reject'} an action that is ${a.status}`);
  });
}

export const approveAction = (pool: Pool, actionId: string, body: unknown) => decide(pool, actionId, 'approved', body);
export const rejectAction = (pool: Pool, actionId: string, body: unknown) => decide(pool, actionId, 'rejected', body);

export async function executeAction(
  pool: Pool,
  actionId: string,
  role: Role,
  executor: Executor = executeReplacement,
): Promise<ActionResult> {
  const out = await withTx(pool, async (tx) => {
    const a = await lockAction(tx, actionId);
    if (!a) throw new NotFoundError('Action');
    if (a.status === 'executed') return { result: { action: await view(tx, a), idempotent_replay: true }, failed: false as const };
    if (a.status === 'approval_required' || a.status === 'rejected') {
      throw new ConflictError('not_approved', `Action is ${a.status} and cannot be executed`);
    }
    if (a.status === 'failed') throw new ConflictError('invalid_state', 'This action failed; request a new one with a new key');

    // A savepoint lets the failure be recorded even though the side effect is rolled back.
    await tx.query('SAVEPOINT exec');
    try {
      const result = await executor(tx, a);
      const updated = await setActionStatus(tx, actionId, 'executed', { result, executedBy: role });
      return { result: { action: await view(tx, updated), idempotent_replay: false }, failed: false as const };
    } catch (err) {
      await tx.query('ROLLBACK TO SAVEPOINT exec');
      logger.error('tool execution failed', { action_id: actionId, error: err instanceof Error ? err.name : 'unknown' });
      await setActionStatus(tx, actionId, 'failed', { error: { code: 'tool_execution_failed' } });
      return { failed: true as const };
    }
  });
  if (out.failed) throw new AppError('tool_execution_failed', 'The action could not be executed', 500);
  return out.result!;
}
