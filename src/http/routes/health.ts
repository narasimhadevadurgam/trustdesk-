import { Router } from 'express';
import type { Pool } from 'pg';

export function healthRoutes(pool: Pool, info: { provider: string; model: string; version: string }): Router {
  const r = Router();
  r.get('/health', async (_req, res) => {
    try {
      await pool.query('SELECT 1');
      res.json({ status: 'ok', db: 'up', ...info });
    } catch {
      res.status(503).json({ status: 'degraded', db: 'down' });
    }
  });
  return r;
}
