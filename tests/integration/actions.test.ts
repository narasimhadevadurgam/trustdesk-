import type { Express } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seededDb } from '../helpers/ai';
import { AGENT, MANAGER, bearer, makeApp } from '../helpers/app';
import { testPool } from '../helpers/db';

const payload = (over: Record<string, unknown> = {}) => ({
  order_id: 'ord_5001',
  sku: 'BG-AIRPODS-01',
  reason: 'Earbuds arrived damaged',
  idempotency_key: 'tkt_9001-replacement-1',
  ...over,
});
const body = (p: Record<string, unknown> = payload(), ticket = 'tkt_9001', tool = 'create_replacement_order') => ({ ticket_id: ticket, tool_name: tool, payload: p });

describe('create_replacement_order approval flow', () => {
  let pool: Pool;
  let app: Express;
  const asAgent = (m: 'get' | 'post', p: string) => request(app)[m](p).set(bearer(AGENT));
  const asManager = (m: 'get' | 'post', p: string) => request(app)[m](p).set(bearer(MANAGER));
  const rows = async (table: string) => Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);

  beforeAll(async () => {
    pool = testPool();
    await seededDb(pool);
    app = makeApp(pool);
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM approvals; DELETE FROM replacement_orders; DELETE FROM tool_action_requests;');
    await pool.query('UPDATE tickets SET triage_category = NULL, triage_priority = NULL, triage_sentiment = NULL, triage_should_escalate = NULL');
  });
  afterAll(async () => {
    await pool.end();
  });

  const triage = (id: string) => asAgent('post', `/api/tickets/${id}/triage`).expect(200);
  const request9001 = async (over: Record<string, unknown> = {}) => {
    await triage('tkt_9001');
    return asAgent('post', '/api/tool-actions').send(body(payload(over)));
  };

  it('requires triage first', async () => {
    const res = await asAgent('post', '/api/tool-actions').send(body());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('triage_required');
  });

  it('creates an action in approval_required and replays the same key without a second row', async () => {
    const first = await request9001();
    expect(first.status).toBe(201);
    expect(first.body).toMatchObject({ idempotent_replay: false, action: { status: 'approval_required', requested_by: 'agent', requires_human_approval: true } });
    expect(first.body.action).not.toHaveProperty('request_fingerprint');

    const again = await asAgent('post', '/api/tool-actions').send(body());
    expect(again.status).toBe(200);
    expect(again.body.idempotent_replay).toBe(true);
    expect(again.body.action.action_id).toBe(first.body.action.action_id);
    expect(await rows('tool_action_requests')).toBe(1);
  });

  it('rejects a reused key with different content and a second key for the same item', async () => {
    const first = await request9001();
    const reuse = await asAgent('post', '/api/tool-actions').send(body(payload({ reason: 'A different reason' })));
    expect(reuse.status).toBe(409);
    expect(reuse.body.error.code).toBe('idempotency_key_reuse');

    const second = await asAgent('post', '/api/tool-actions').send(body(payload({ idempotency_key: 'another-key-0002' })));
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('duplicate_open_action');
    expect(second.body.error.details[0].action_id).toBe(first.body.action.action_id);
    expect(await rows('tool_action_requests')).toBe(1);
  });

  it('validates the payload shape and the ticket reference', async () => {
    await triage('tkt_9001');
    const short = await asAgent('post', '/api/tool-actions').send(body(payload({ idempotency_key: 'short' })));
    expect(short.status).toBe(400);
    const extra = await asAgent('post', '/api/tool-actions').send(body(payload({ amount: 5 })));
    expect(extra.status).toBe(400);
    const badKey = await asAgent('post', '/api/tool-actions').send(body(payload({ idempotency_key: 'has spaces in it' })));
    expect(badKey.status).toBe(400);
    const missing = await asAgent('post', '/api/tool-actions').send(body(payload(), 'tkt_0000'));
    expect(missing.status).toBe(404);
    const mismatch = await asAgent('post', '/api/tool-actions').send(body(payload({ order_id: 'ord_5002' })));
    expect(mismatch.status).toBe(422);
    expect(mismatch.body.error.code).toBe('payload_mismatch');
    const sku = await asAgent('post', '/api/tool-actions').send(body(payload({ sku: 'NOT-A-SKU' })));
    expect(sku.body.error.code).toBe('payload_mismatch');
  });

  it('refuses tools that are recommend-only', async () => {
    await triage('tkt_9001');
    const res = await asAgent('post', '/api/tool-actions').send(body({ customer_id: 'cus_1001', amount: 100, reason: 'sorry' }, 'tkt_9001', 'issue_coupon'));
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('tool_not_enabled');
  });

  it('blocks a replacement the policy forbids (safety issue)', async () => {
    await triage('tkt_9004');
    const detail = await asAgent('get', '/api/tickets/tkt_9004');
    const sku = detail.body.order.items[0].sku;
    const res = await asAgent('post', '/api/tool-actions').send(
      body(payload({ order_id: 'ord_5005', sku, idempotency_key: 'tkt_9004-replacement-1' }), 'tkt_9004'),
    );
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('guardrail_blocked');
    expect(JSON.stringify(res.body.error.details)).toContain('safety_issue');
    expect(await rows('tool_action_requests')).toBe(0);
  });

  it('keeps approve, reject and execute from the agent role', async () => {
    const { body: b } = await request9001();
    for (const verb of ['approve', 'reject', 'execute']) {
      const res = await asAgent('post', `/api/tool-actions/${b.action.action_id}/${verb}`).send({});
      expect(res.status).toBe(403);
    }
  });

  it('does not execute before approval', async () => {
    const { body: b } = await request9001();
    const res = await asManager('post', `/api/tool-actions/${b.action.action_id}/execute`);
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('not_approved');
    expect(await rows('replacement_orders')).toBe(0);
  });

  it('approves once, records the reviewer from the token, then executes once', async () => {
    const { body: b } = await request9001();
    const id = b.action.action_id;
    const ok = await asManager('post', `/api/tool-actions/${id}/approve`).send({ reason: 'Photo verified' });
    expect(ok.status).toBe(200);
    expect(ok.body.action).toMatchObject({ status: 'approved', approval: { reviewer_id: 'manager', decision: 'approved', reason: 'Photo verified' } });

    const repeat = await asManager('post', `/api/tool-actions/${id}/approve`).send({});
    expect(repeat.status).toBe(200);
    expect(repeat.body.idempotent_replay).toBe(true);
    expect(await rows('approvals')).toBe(1);

    const exec = await asManager('post', `/api/tool-actions/${id}/execute`);
    expect(exec.status).toBe(200);
    expect(exec.body).toMatchObject({ idempotent_replay: false, action: { status: 'executed', executed_by: 'manager' } });
    expect(exec.body.action.result).toMatchObject({ original_order_id: 'ord_5001', sku: 'BG-AIRPODS-01' });

    const again = await asManager('post', `/api/tool-actions/${id}/execute`);
    expect(again.status).toBe(200);
    expect(again.body.idempotent_replay).toBe(true);
    expect(again.body.action.result).toEqual(exec.body.action.result);
    expect(await rows('replacement_orders')).toBe(1);

    const reject = await asManager('post', `/api/tool-actions/${id}/reject`).send({});
    expect(reject.status).toBe(409);
    expect(reject.body.error.code).toBe('invalid_state');
  });

  it('rejects an action and then blocks approve and execute', async () => {
    const { body: b } = await request9001();
    const id = b.action.action_id;
    const rej = await asManager('post', `/api/tool-actions/${id}/reject`).send({ reason: 'No evidence' });
    expect(rej.body.action).toMatchObject({ status: 'rejected', approval: { decision: 'rejected' } });
    expect((await asManager('post', `/api/tool-actions/${id}/approve`).send({})).body.error.code).toBe('invalid_state');
    expect((await asManager('post', `/api/tool-actions/${id}/execute`)).body.error.code).toBe('not_approved');
    // A rejected request no longer holds the item, so a fresh request with a new key is allowed.
    const next = await asAgent('post', '/api/tool-actions').send(body(payload({ idempotency_key: 'tkt_9001-replacement-2' })));
    expect(next.status).toBe(201);
  });

  it('records a failed execution, rolls back its side effect and makes the failure terminal', async () => {
    const failing = makeApp(pool, {
      executor: async (db, action) => {
        await db.query(
          `INSERT INTO replacement_orders (replacement_id, action_id, ticket_id, original_order_id, sku)
           VALUES ('rep_partial', $1, $2, 'ord_5001', 'BG-AIRPODS-01')`,
          [action.action_id, action.ticket_id],
        );
        throw new Error('warehouse unavailable: internal detail');
      },
    });
    const { body: b } = await request9001();
    const id = b.action.action_id;
    await asManager('post', `/api/tool-actions/${id}/approve`).send({});
    const res = await request(failing).post(`/api/tool-actions/${id}/execute`).set(bearer(MANAGER));
    expect(res.status).toBe(500);
    expect(res.body.error.code).toBe('tool_execution_failed');
    expect(JSON.stringify(res.body)).not.toContain('warehouse');
    expect(await rows('replacement_orders')).toBe(0);

    const stored = await asManager('get', `/api/tool-actions/${id}`);
    expect(stored.body.action).toMatchObject({ status: 'failed', error: { code: 'tool_execution_failed' } });
    const retry = await asManager('post', `/api/tool-actions/${id}/execute`);
    expect(retry.status).toBe(409);
  });

  it('lists actions and shows them on the ticket page', async () => {
    const { body: b } = await request9001();
    const list = await asAgent('get', '/api/tool-actions?ticket_id=tkt_9001');
    expect(list.body.actions.map((a: { action_id: string }) => a.action_id)).toEqual([b.action.action_id]);
    const detail = await asAgent('get', '/api/tickets/tkt_9001');
    expect(detail.body.actions).toHaveLength(1);
    expect((await asAgent('get', '/api/tool-actions/act_000000000000')).status).toBe(404);
  });
});
