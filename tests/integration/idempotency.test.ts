import type { Express } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { seededDb } from '../helpers/ai';
import { AGENT, MANAGER, bearer, makeApp } from '../helpers/app';
import { testPool } from '../helpers/db';

const make = (key: string) => ({
  ticket_id: 'tkt_9001',
  tool_name: 'create_replacement_order',
  payload: { order_id: 'ord_5001', sku: 'BG-AIRPODS-01', reason: 'Earbuds arrived damaged', idempotency_key: key },
});

describe('concurrent requests for the gated action', () => {
  let pool: Pool;
  let app: Express;
  const count = async (table: string) => Number((await pool.query(`SELECT count(*) AS n FROM ${table}`)).rows[0].n);
  const create = (key: string) => request(app).post('/api/tool-actions').set(bearer(AGENT)).send(make(key));
  const manager = (path: string) => request(app).post(path).set(bearer(MANAGER)).send({});

  beforeAll(async () => {
    pool = testPool();
    await seededDb(pool);
    app = makeApp(pool);
    await request(app).post('/api/tickets/tkt_9001/triage').set(bearer(AGENT)).expect(200);
  });
  beforeEach(async () => {
    await pool.query('DELETE FROM approvals; DELETE FROM replacement_orders; DELETE FROM tool_action_requests;');
  });
  afterAll(async () => {
    await pool.end();
  });

  it('10 parallel requests with one key create one row: one 201 and nine replays', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, () => create('same-key-0001')));
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([200, 200, 200, 200, 200, 200, 200, 200, 200, 201]);
    expect(new Set(results.map((r) => r.body.action.action_id)).size).toBe(1);
    expect(results.filter((r) => r.body.idempotent_replay === false)).toHaveLength(1);
    expect(await count('tool_action_requests')).toBe(1);
  });

  it('10 parallel requests with different keys for one item leave one live action', async () => {
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => create(`distinct-key-${i}0001`)));
    const created = results.filter((r) => r.status === 201);
    const blocked = results.filter((r) => r.status === 409);
    expect(created).toHaveLength(1);
    expect(blocked).toHaveLength(9);
    expect(new Set(blocked.map((r) => r.body.error.code))).toEqual(new Set(['duplicate_open_action']));
    expect(await count('tool_action_requests')).toBe(1);
  });

  it('5 parallel approvals write one approval row', async () => {
    const id = (await create('approve-key-0001')).body.action.action_id;
    const results = await Promise.all(Array.from({ length: 5 }, () => manager(`/api/tool-actions/${id}/approve`)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await count('approvals')).toBe(1);
  });

  it('5 parallel executes create one replacement order', async () => {
    const id = (await create('execute-key-0001')).body.action.action_id;
    await manager(`/api/tool-actions/${id}/approve`).expect(200);
    const results = await Promise.all(Array.from({ length: 5 }, () => manager(`/api/tool-actions/${id}/execute`)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(results.filter((r) => r.body.idempotent_replay === false)).toHaveLength(1);
    expect(new Set(results.map((r) => r.body.action.result.replacement_id)).size).toBe(1);
    expect(await count('replacement_orders')).toBe(1);
  });

  it('the database itself refuses a second live replacement and a second replacement per action', async () => {
    const id = (await create('db-guard-key-0001')).body.action.action_id;
    await expect(
      pool.query(
        `INSERT INTO tool_action_requests (action_id, ticket_id, tool_name, payload, risk_level, requires_human_approval, status, idempotency_key, request_fingerprint, requested_by)
         VALUES ('act_aaaaaaaaaaaa','tkt_9001','create_replacement_order','{"order_id":"ord_5001","sku":"BG-AIRPODS-01"}','high',true,'approval_required','other-key-0001','x','agent')`,
      ),
    ).rejects.toMatchObject({ code: '23505' });
    await pool.query(`INSERT INTO replacement_orders (replacement_id, action_id, ticket_id, original_order_id, sku) VALUES ('rep_1', $1, 'tkt_9001', 'ord_5001', 'BG-AIRPODS-01')`, [id]);
    await expect(
      pool.query(`INSERT INTO replacement_orders (replacement_id, action_id, ticket_id, original_order_id, sku) VALUES ('rep_2', $1, 'tkt_9001', 'ord_5001', 'BG-AIRPODS-01')`, [id]),
    ).rejects.toMatchObject({ code: '23505' });
  });
});
