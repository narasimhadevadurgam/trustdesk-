import type { Express } from 'express';
import type { Pool } from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { seededDb } from '../helpers/ai';
import { AGENT, MANAGER, bearer, makeApp } from '../helpers/app';
import { testPool } from '../helpers/db';

describe('authentication and roles', () => {
  let pool: Pool;
  let app: Express;
  beforeAll(async () => {
    pool = testPool();
    await seededDb(pool);
    app = makeApp(pool);
  });
  afterAll(async () => {
    await pool.end();
  });

  it('/health is public and reports the provider', async () => {
    const res = await request(app).get('/health');
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ status: 'ok', db: 'up', provider: 'mock' });
  });

  it.each([
    ['no header', {}],
    ['wrong scheme', { Authorization: `Basic ${AGENT}` }],
    ['unknown token', { Authorization: 'Bearer not-a-real-token' }],
    ['empty bearer', { Authorization: 'Bearer ' }],
    ['token with a suffix', { Authorization: `Bearer ${AGENT}x` }],
  ])('rejects %s with 401 and the uniform error body', async (_name, headers) => {
    const res = await request(app).get('/api/tickets').set(headers);
    expect(res.status).toBe(401);
    expect(res.headers['www-authenticate']).toBe('Bearer');
    expect(res.body.error).toMatchObject({ code: 'unauthorized' });
    expect(res.body.error.request_id).toBe(res.headers['x-request-id']);
  });

  it('accepts the agent and the manager token on read endpoints', async () => {
    for (const t of [AGENT, MANAGER]) {
      const res = await request(app).get('/api/tickets').set(bearer(t));
      expect(res.status).toBe(200);
      expect(res.body.tickets).toHaveLength(8);
    }
  });

  it('keeps manager-only endpoints from the agent role with 403', async () => {
    const body = { documents: [{ doc_id: 'KB-X-1', title: 'x', content: '# x\n\nplain text' }] };
    const denied = await request(app).post('/api/documents/ingest').set(bearer(AGENT)).send(body);
    expect(denied.status).toBe(403);
    expect(denied.body.error.code).toBe('forbidden');
    const allowed = await request(app).post('/api/documents/ingest').set(bearer(MANAGER)).send(body);
    expect(allowed.status).toBe(201);
  });

  it('never echoes a token in an error body', async () => {
    const res = await request(app).get('/api/tickets').set({ Authorization: 'Bearer secret-value-1234' });
    expect(JSON.stringify(res.body)).not.toContain('secret-value-1234');
  });

  it('rejects unauthenticated requests before routing, including unknown paths', async () => {
    const res = await request(app).get('/api/does-not-exist');
    expect(res.status).toBe(401);
  });
});
